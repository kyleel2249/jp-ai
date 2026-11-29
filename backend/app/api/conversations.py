from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, desc, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.support import audit, idempotent, limited_writer
from app.core.http import like_pattern, payload_hash
from app.db.models import Conversation, Message, UserProfile
from app.db.session import get_db_session
from app.security.auth import require_user

router = APIRouter(prefix="/conversations", tags=["conversations"])
CurrentUser = Annotated[dict, Depends(require_user)]
Writer = Annotated[dict, Depends(limited_writer)]
IdempotencyHeader = Annotated[str | None, Header(min_length=8, max_length=128)]
MESSAGE_PAGE = 500
Database = Annotated[AsyncSession, Depends(get_db_session)]


class ConversationCreate(BaseModel):
    title: str = Field(default="New conversation", min_length=1, max_length=240)

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Conversation title cannot be blank")
        return value


class ConversationUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=240)

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Conversation title cannot be blank")
        return value


class MessageCreate(BaseModel):
    # Assistant messages must be created by trusted server-side orchestration.
    role: Literal["user"] = "user"
    content: str = Field(min_length=1, max_length=100_000)
    model_provider: str | None = Field(default=None, max_length=80)
    model_name: str | None = Field(default=None, max_length=120)


def _conversation(item: Conversation) -> dict:
    return {"id": str(item.id), "title": item.title, "status": item.status,
            "created_at": item.created_at, "updated_at": item.updated_at}


def _message(item: Message) -> dict:
    return {"id": str(item.id), "conversation_id": str(item.conversation_id),
            "role": item.role, "content": item.content, "model_provider": item.model_provider,
            "model_name": item.model_name, "created_at": item.created_at}


async def _ensure_profile(db: AsyncSession, user: dict) -> None:
    # A database upsert avoids duplicate-profile races on simultaneous first requests.
    statement = pg_insert(UserProfile).values(
        id=user["uid"], email=user.get("email")
    ).on_conflict_do_update(
        index_elements=[UserProfile.id],
        set_={"email": user.get("email")},
    )
    await db.execute(statement)

async def _owned_conversation(db: AsyncSession, conversation_id: UUID, user_id: str):
    result = await db.execute(select(Conversation).where(
        Conversation.id == conversation_id, Conversation.user_id == user_id))
    item = result.scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return item


@router.get("")
async def list_conversations(user: CurrentUser, db: Database,
                             limit: int = Query(default=30, ge=1, le=100),
                             before: datetime | None = None,
                             before_id: UUID | None = None,
                             q: str | None = Query(default=None, min_length=1, max_length=200)
                             ) -> dict:
    query = select(Conversation).where(Conversation.user_id == user["uid"])
    if before is not None:
        older = Conversation.updated_at < before
        if before_id is not None:
            # The ID breaks ties, so records sharing a timestamp are not skipped.
            older = or_(older, and_(Conversation.updated_at == before,
                                    Conversation.id < before_id))
        query = query.where(older)
    if q is not None:
        pattern = like_pattern(q)
        query = query.where(or_(
            Conversation.title.ilike(pattern, escape="\\"),
            exists().where(Message.conversation_id == Conversation.id,
                           Message.user_id == user["uid"],
                           Message.content.ilike(pattern, escape="\\"))))
    result = await db.execute(query.order_by(
        desc(Conversation.updated_at), desc(Conversation.id)).limit(limit + 1))
    rows = list(result.scalars().all())
    items = rows[:limit]
    next_cursor = None
    if len(rows) > limit:
        next_cursor = {"before": items[-1].updated_at, "before_id": str(items[-1].id)}
    return {"items": [_conversation(item) for item in items], "next_cursor": next_cursor}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_conversation(payload: ConversationCreate, user: Writer, db: Database,
                              request: Request, idempotency_key: IdempotencyHeader = None):
    await _ensure_profile(db, user)

    async def operation() -> dict:
        item = Conversation(user_id=user["uid"], title=payload.title)
        db.add(item)
        await db.flush()
        await db.refresh(item)
        audit(db, request, user["uid"], "conversation.create", str(item.id))
        return _conversation(item)

    # The title is excluded from the hash: a retry returns the original record even if the
    # client renamed it in between, and the client then sends the rename separately.
    return await idempotent(db, user["uid"], idempotency_key,
                            payload_hash("conversation.create", {}), operation)


@router.get("/{conversation_id}")
async def get_conversation(conversation_id: UUID, user: CurrentUser, db: Database,
                           limit: int = Query(default=MESSAGE_PAGE, ge=1, le=MESSAGE_PAGE),
                           before: datetime | None = None,
                           before_id: UUID | None = None):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    query = select(Message).where(
        Message.conversation_id == item.id, Message.user_id == user["uid"])
    if before is not None:
        older = Message.created_at < before
        if before_id is not None:
            older = or_(older, and_(Message.created_at == before, Message.id < before_id))
        query = query.where(older)
    # Select the newest page, then present it oldest first.
    result = await db.execute(query.order_by(
        desc(Message.created_at), desc(Message.id)).limit(limit + 1))
    rows = list(result.scalars().all())
    page = rows[:limit][::-1]
    return {**_conversation(item), "messages": [_message(m) for m in page],
            "has_more": len(rows) > limit}


@router.post("/{conversation_id}/messages", status_code=status.HTTP_201_CREATED)
async def append_message(conversation_id: UUID, payload: MessageCreate,
                         user: Writer, db: Database, request: Request,
                         idempotency_key: IdempotencyHeader = None):
    item = await _owned_conversation(db, conversation_id, user["uid"])

    async def operation() -> dict:
        message = Message(conversation_id=item.id, user_id=user["uid"], role=payload.role,
                          content=payload.content, model_provider=payload.model_provider,
                          model_name=payload.model_name)
        # Keep conversation ordering and cursor pagination aligned with latest activity.
        item.updated_at = func.now()
        db.add(message)
        await db.flush()
        await db.refresh(message)
        audit(db, request, user["uid"], "message.create", str(item.id))
        return _message(message)

    request_hash = payload_hash(f"message.create:{conversation_id}", payload.model_dump())
    return await idempotent(db, user["uid"], idempotency_key, request_hash, operation)


@router.patch("/{conversation_id}")
async def update_conversation(conversation_id: UUID, payload: ConversationUpdate,
                              user: Writer, db: Database, request: Request):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    item.title = payload.title
    item.updated_at = func.now()
    audit(db, request, user["uid"], "conversation.rename", str(item.id))
    await db.commit()
    await db.refresh(item)
    return _conversation(item)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conversation_id: UUID, user: Writer, db: Database,
                              request: Request):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    audit(db, request, user["uid"], "conversation.delete", str(item.id))
    await db.delete(item)
    await db.commit()
