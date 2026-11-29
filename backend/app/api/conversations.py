from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import desc, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Conversation, Message, UserProfile
from app.db.session import get_db_session
from app.security.auth import require_user

router = APIRouter(prefix="/conversations", tags=["conversations"])
CurrentUser = Annotated[dict, Depends(require_user)]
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
                             before: datetime | None = None) -> dict:
    query = select(Conversation).where(Conversation.user_id == user["uid"])
    if before is not None:
        query = query.where(Conversation.updated_at < before)
    result = await db.execute(query.order_by(desc(Conversation.updated_at)).limit(limit))
    return {"items": [_conversation(item) for item in result.scalars().all()]}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_conversation(payload: ConversationCreate, user: CurrentUser, db: Database):
    await _ensure_profile(db, user)
    item = Conversation(user_id=user["uid"], title=payload.title)
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _conversation(item)


@router.get("/{conversation_id}")
async def get_conversation(conversation_id: UUID, user: CurrentUser, db: Database):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    result = await db.execute(select(Message).where(
        Message.conversation_id == item.id, Message.user_id == user["uid"]
    ).order_by(Message.created_at.asc()).limit(500))
    return {**_conversation(item), "messages": [_message(m) for m in result.scalars()]}


@router.post("/{conversation_id}/messages", status_code=status.HTTP_201_CREATED)
async def append_message(conversation_id: UUID, payload: MessageCreate,
                         user: CurrentUser, db: Database):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    message = Message(conversation_id=item.id, user_id=user["uid"], role=payload.role,
                      content=payload.content, model_provider=payload.model_provider,
                      model_name=payload.model_name)
    # Keep conversation ordering and cursor pagination aligned with latest activity.
    item.updated_at = func.now()
    db.add(message)
    await db.commit()
    await db.refresh(message)
    return _message(message)


@router.patch("/{conversation_id}")
async def update_conversation(conversation_id: UUID, payload: ConversationUpdate,
                              user: CurrentUser, db: Database):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    item.title = payload.title
    item.updated_at = func.now()
    await db.commit()
    await db.refresh(item)
    return _conversation(item)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conversation_id: UUID, user: CurrentUser, db: Database):
    item = await _owned_conversation(db, conversation_id, user["uid"])
    await db.delete(item)
    await db.commit()
