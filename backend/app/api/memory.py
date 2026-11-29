"""User-controlled, tenant-scoped long-term memory API."""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.conversations import _ensure_profile
from app.db.models import MemoryItem
from app.db.session import get_db_session
from app.security.auth import require_user

router = APIRouter(prefix="/memory", tags=["memory"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
CurrentUser = Annotated[dict, Depends(require_user)]


class MemoryCreate(BaseModel):
    kind: Literal["preference", "fact", "goal", "project", "instruction"] = "fact"
    content: str = Field(min_length=1, max_length=8_000)
    source_ref: str | None = Field(default=None, max_length=512)


@router.get("")
async def list_memory(user: CurrentUser, db: Database,
                      kind: str | None = Query(default=None, max_length=32),
                      limit: int = Query(default=50, ge=1, le=100)) -> dict:
    query = select(MemoryItem).where(MemoryItem.user_id == user["uid"])
    if kind:
        query = query.where(MemoryItem.kind == kind)
    rows = (await db.execute(query.order_by(desc(MemoryItem.updated_at)).limit(limit))).scalars()
    return {"items": [
        {"id": str(row.id), "kind": row.kind, "content": row.content,
         "source_ref": row.source_ref, "created_at": row.created_at,
         "updated_at": row.updated_at}
        for row in rows
    ]}


@router.post("", status_code=201)
async def create_memory(payload: MemoryCreate, user: CurrentUser, db: Database) -> dict:
    await _ensure_profile(db, user)
    row = MemoryItem(user_id=user["uid"], kind=payload.kind,
                      content=payload.content.strip(), source_ref=payload.source_ref)
    if not row.content:
        raise HTTPException(status_code=422, detail="Memory content cannot be blank")
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return {"id": str(row.id), "kind": row.kind, "content": row.content,
            "source_ref": row.source_ref, "created_at": row.created_at,
            "updated_at": row.updated_at}


@router.delete("/{memory_id}", status_code=204)
async def delete_memory(memory_id: UUID, user: CurrentUser, db: Database) -> None:
    row = (await db.execute(select(MemoryItem).where(
        MemoryItem.id == memory_id, MemoryItem.user_id == user["uid"]
    ))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Memory not found")
    await db.delete(row)
    await db.commit()


class MemoryUpdate(BaseModel):
    kind: Literal["preference", "fact", "goal", "project", "instruction"] | None = None
    content: str | None = Field(default=None, min_length=1, max_length=8_000)


@router.patch("/{memory_id}")
async def update_memory(memory_id: UUID, payload: MemoryUpdate,
                        user: CurrentUser, db: Database) -> dict:
    row = (await db.execute(select(MemoryItem).where(
        MemoryItem.id == memory_id, MemoryItem.user_id == user["uid"]
    ))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Memory not found")
    changes = payload.model_dump(exclude_unset=True)
    if "content" in changes:
        changes["content"] = changes["content"].strip()
        if not changes["content"]:
            raise HTTPException(status_code=422, detail="Memory content cannot be blank")
    for key, value in changes.items():
        setattr(row, key, value)
    await db.commit()
    await db.refresh(row)
    return {"id": str(row.id), "kind": row.kind, "content": row.content,
            "source_ref": row.source_ref, "created_at": row.created_at,
            "updated_at": row.updated_at}
