"""Server-side model gateway and conversation orchestration.

Provider credentials are read only from the backend environment. The gateway is disabled
unless explicitly configured; it never fabricates an assistant response.
"""
from __future__ import annotations

import logging
import time
from collections import defaultdict, deque
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import Message
from app.db.session import get_db_session
from app.security.auth import require_user
from app.api.conversations import _owned_conversation

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/ai", tags=["intelligence"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
CurrentUser = Annotated[dict, Depends(require_user)]


class GenerateRequest(BaseModel):
    conversation_id: UUID
    message: str = Field(min_length=1, max_length=30_000)
    model: str | None = Field(default=None, max_length=120)


class _UserWindow:
    """Bounded per-process request limiter; deployment should add a shared Redis limiter."""
    def __init__(self) -> None:
        self.hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, uid: str, limit: int) -> bool:
        now = time.monotonic()
        queue = self.hits[uid]
        while queue and queue[0] <= now - 60:
            queue.popleft()
        if len(queue) >= limit:
            return False
        queue.append(now)
        if len(self.hits) > 10_000:
            for key in list(self.hits)[:2_000]:
                if not self.hits[key]:
                    self.hits.pop(key, None)
        return True


_window = _UserWindow()


def provider_status() -> dict:
    settings = get_settings()
    ready = bool(settings.ai_enabled and settings.ai_api_key and settings.ai_model)
    return {
        "enabled": ready,
        "provider": settings.ai_provider if ready else None,
        "model": settings.ai_model if ready else None,
        "streaming": False,
        "reason": None if ready else "No model provider is configured. Local conversations remain available.",
        "max_input_characters": 30_000,
    }


async def _complete(messages: list[dict[str, str]], model: str | None) -> tuple[str, str, dict]:
    settings = get_settings()
    if not provider_status()["enabled"]:
        raise HTTPException(status_code=503, detail={
            "code": "AI_PROVIDER_UNAVAILABLE",
            "message": "AI responses are not configured on this server. Your message is still saved locally.",
        })
    endpoint = settings.ai_base_url.rstrip("/") + "/chat/completions"
    headers = {"Authorization": f"Bearer {settings.ai_api_key}", "Content-Type": "application/json"}
    payload = {
        "model": model or settings.ai_model,
        "messages": messages,
        "temperature": 0.4,
        "max_tokens": settings.ai_max_output_tokens,
        "stream": False,
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=8.0)) as client:
            response = await client.post(endpoint, headers=headers, json=payload)
            response.raise_for_status()
            data = response.json()
        content = data["choices"][0]["message"]["content"]
        if not isinstance(content, str) or not content.strip():
            raise ValueError("Provider returned an empty response")
        usage = data.get("usage") or {}
        return content.strip(), payload["model"], {
            "prompt_tokens": int(usage.get("prompt_tokens") or 0),
            "completion_tokens": int(usage.get("completion_tokens") or 0),
            "total_tokens": int(usage.get("total_tokens") or 0),
        }
    except httpx.TimeoutException as exc:
        logger.warning("AI provider timeout")
        raise HTTPException(status_code=504, detail={"code": "AI_PROVIDER_TIMEOUT",
                            "message": "The AI provider took too long. Please retry."}) from exc
    except httpx.HTTPStatusError as exc:
        logger.warning("AI provider rejected request status=%s", exc.response.status_code)
        status = 429 if exc.response.status_code == 429 else 502
        raise HTTPException(status_code=status, detail={"code": "AI_PROVIDER_ERROR",
                            "message": "The AI provider could not complete this request."}) from exc
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
        logger.warning("AI provider response was invalid (%s)", type(exc).__name__)
        raise HTTPException(status_code=502, detail={"code": "AI_PROVIDER_INVALID_RESPONSE",
                            "message": "The AI provider returned an invalid response."}) from exc


@router.get("/status")
async def status(_: CurrentUser) -> dict:
    return provider_status()


@router.post("/generate")
async def generate(payload: GenerateRequest, request: Request,
                   user: CurrentUser, db: Database) -> dict:
    settings = get_settings()
    if not _window.allow(user["uid"], settings.ai_requests_per_minute):
        raise HTTPException(status_code=429, detail="AI request limit reached",
                            headers={"Retry-After": "60"})
    conversation = await _owned_conversation(db, payload.conversation_id, user["uid"])
    # Trust the server's persisted history, not arbitrary role messages supplied by a client.
    result = await db.execute(
        select(Message).where(
            Message.conversation_id == conversation.id,
            Message.user_id == user["uid"],
        ).order_by(Message.created_at.desc(), Message.id.desc()).limit(20)
    )
    history = list(result.scalars().all())[::-1]
    if not history or history[-1].role != "user" or history[-1].content != payload.message:
        raise HTTPException(status_code=409, detail="Save the user message before requesting a response")
    messages = [{"role": "system", "content": settings.ai_system_prompt}]
    messages.extend({"role": item.role, "content": item.content}
                    for item in history if item.role in {"user", "assistant"})
    content, model_name, usage = await _complete(messages, payload.model)
    assistant = Message(
        conversation_id=conversation.id,
        user_id=user["uid"],
        role="assistant",
        content=content,
        model_provider=settings.ai_provider,
        model_name=model_name,
        token_usage=usage,
    )
    db.add(assistant)
    await db.commit()
    await db.refresh(assistant)
    return {
        "id": str(assistant.id),
        "conversation_id": str(conversation.id),
        "role": "assistant",
        "content": assistant.content,
        "model_provider": assistant.model_provider,
        "model_name": assistant.model_name,
        "usage": usage,
        "created_at": assistant.created_at,
        "request_id": getattr(request.state, "request_id", None),
    }
