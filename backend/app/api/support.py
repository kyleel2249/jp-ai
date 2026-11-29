"""Idempotency, audit and write-limit support for the conversation API."""

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.ratelimit import SlidingWindowLimiter
from app.db.models import AuditEvent, IdempotencyKey
from app.security.auth import require_user

IDEMPOTENCY_TTL = timedelta(hours=24)
_writes = SlidingWindowLimiter()


async def limited_writer(user: Annotated[dict, Depends(require_user)]) -> dict:
    wait = _writes.retry_after(user["uid"], get_settings().write_rate_limit_per_minute)
    if wait:
        raise HTTPException(status_code=429, detail="Too many requests",
                            headers={"Retry-After": str(wait)})
    return user


def audit(db: AsyncSession, request: Request, user_id: str, action: str, resource_id: str,
          resource_type: str = "conversation") -> None:
    """Add an audit record to the current transaction. Message content is never recorded."""
    db.add(AuditEvent(user_id=user_id, action=action, resource_type=resource_type,
                      resource_id=resource_id,
                      request_id=getattr(request.state, "request_id", None)))


async def _stored_response(db: AsyncSession, user_id: str, key: str, request_hash: str):
    row = (await db.execute(select(IdempotencyKey).where(
        IdempotencyKey.user_id == user_id, IdempotencyKey.key == key,
        IdempotencyKey.expires_at > datetime.now(UTC)))).scalar_one_or_none()
    if row is None:
        return None
    if row.request_hash != request_hash:
        raise HTTPException(status_code=409,
                            detail="Idempotency-Key was already used for a different request")
    return row.response_json


async def idempotent(db: AsyncSession, user_id: str, key: str | None, request_hash: str,
                     operation: Callable[[], Awaitable[dict]]) -> dict:
    """Run a write once per (user, key) and commit it together with the stored response."""
    if key is None:
        response = await operation()
        await db.commit()
        return response
    stored = await _stored_response(db, user_id, key, request_hash)
    if stored is not None:
        return stored
    await db.execute(delete(IdempotencyKey).where(
        IdempotencyKey.user_id == user_id, IdempotencyKey.expires_at <= datetime.now(UTC)))
    response = jsonable_encoder(await operation())
    db.add(IdempotencyKey(user_id=user_id, key=key, request_hash=request_hash,
                          response_json=response,
                          expires_at=datetime.now(UTC) + IDEMPOTENCY_TTL))
    try:
        await db.commit()
    except IntegrityError:
        # A simultaneous request with the same key won; return its result.
        await db.rollback()
        stored = await _stored_response(db, user_id, key, request_hash)
        if stored is None:
            raise
        return stored
    return response
