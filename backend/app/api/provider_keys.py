"""Encrypted, per-user API-key vault and provider catalog."""
from __future__ import annotations

import base64
import os
import uuid
from typing import Annotated, Literal

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.conversations import _ensure_profile
from app.core.config import get_settings
from app.db.models import ProviderCredential
from app.db.session import get_db_session
from app.security.auth import require_user

router = APIRouter(prefix="/ai", tags=["provider-credentials"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
CurrentUser = Annotated[dict, Depends(require_user)]

PROVIDERS = {
    "anthropic": {"name": "Anthropic Claude", "base_url": "https://api.anthropic.com/v1", "model": "claude-sonnet-5"},
    "openai": {"name": "OpenAI", "base_url": "https://api.openai.com/v1", "model": "gpt-4.1-mini"},
    "xai": {"name": "xAI / Grok", "base_url": "https://api.x.ai/v1", "model": "grok-4.7"},
    "gemini": {"name": "Google Gemini", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "model": "gemini-2.5-flash"},
    "groq": {"name": "Groq", "base_url": "https://api.groq.com/openai/v1", "model": "openai/gpt-oss-20b"},
    "deepseek": {"name": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat"},
    "mistral": {"name": "Mistral", "base_url": "https://api.mistral.ai/v1", "model": "mistral-small-latest"},
    "openrouter": {"name": "OpenRouter", "base_url": "https://openrouter.ai/api/v1", "model": "openai/gpt-4.1-mini"},
}

def _cipher() -> AESGCM:
    raw = get_settings().ai_credential_encryption_key
    try:
        key = base64.b64decode(raw.encode("ascii"), altchars=b"-_", validate=True)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Provider-key vault encryption is not configured") from exc
    if len(key) != 32:
        raise HTTPException(status_code=503, detail="Provider-key vault encryption key must decode to 32 bytes")
    return AESGCM(key)

def _encrypt(secret: str) -> str:
    nonce = os.urandom(12)
    encrypted = _cipher().encrypt(nonce, secret.encode("utf-8"), b"jopearl-ai-provider-key:v1")
    return base64.urlsafe_b64encode(nonce + encrypted).decode("ascii")

def decrypt_provider_key(encrypted: str) -> str:
    raw = base64.b64decode(encrypted.encode("ascii"), altchars=b"-_", validate=True)
    if len(raw) < 29:
        raise ValueError("Encrypted provider key is malformed")
    return _cipher().decrypt(raw[:12], raw[12:], b"jopearl-ai-provider-key:v1").decode("utf-8")

def _view(row: ProviderCredential) -> dict:
    # Never return encrypted or plaintext credential material to a client.
    return {"id": str(row.id), "provider": row.provider, "provider_name": PROVIDERS[row.provider]["name"],
            "label": row.label, "model": row.model, "enabled": row.enabled,
            "is_default": row.is_default, "masked_key": "Stored securely · never displayed",
            "last_used_at": row.last_used_at, "created_at": row.created_at}

class CredentialUpdate(BaseModel):
    enabled: bool | None = None
    make_default: bool | None = None

class CredentialCreate(BaseModel):
    provider: Literal["anthropic", "openai", "xai", "gemini", "groq", "deepseek", "mistral", "openrouter"]
    label: str = Field(default="My API key", min_length=1, max_length=100)
    api_key: SecretStr = Field(min_length=8, max_length=4096)
    model: str | None = Field(default=None, min_length=1, max_length=160)
    make_default: bool = False



@router.get("/providers")
async def providers(_: CurrentUser) -> dict:
    return {"providers": [{"id": key, **value} for key, value in PROVIDERS.items()],
            "credential_storage": "encrypted_at_rest", "multiple_keys_per_provider": True}

@router.get("/credentials")
async def list_credentials(user: CurrentUser, db: Database) -> dict:
    rows = (await db.execute(select(ProviderCredential).where(
        ProviderCredential.user_id == user["uid"]).order_by(
        ProviderCredential.provider, ProviderCredential.created_at))).scalars().all()
    return {"items": [_view(row) for row in rows]}

@router.post("/credentials", status_code=201)
async def add_credential(payload: CredentialCreate, user: CurrentUser, db: Database) -> dict:
    secret = payload.api_key.get_secret_value().strip()
    if not secret:
        raise HTTPException(status_code=422, detail="API key cannot be empty")
    await _ensure_profile(db, user)
    preset = PROVIDERS[payload.provider]
    existing_default = (await db.execute(select(ProviderCredential.id).where(
        ProviderCredential.user_id == user["uid"], ProviderCredential.is_default.is_(True)
    ).limit(1))).scalar_one_or_none()
    make_default = payload.make_default or existing_default is None
    if make_default:
        await db.execute(update(ProviderCredential).where(
            ProviderCredential.user_id == user["uid"]).values(is_default=False))
    row = ProviderCredential(user_id=user["uid"], provider=payload.provider,
        label=payload.label.strip(), encrypted_key=_encrypt(secret),
        model=payload.model or preset["model"], base_url=preset["base_url"],
        enabled=True, is_default=make_default)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _view(row)

@router.patch("/credentials/{credential_id}")
async def update_credential(credential_id: uuid.UUID, payload: CredentialUpdate,
                            user: CurrentUser, db: Database) -> dict:
    row = (await db.execute(select(ProviderCredential).where(
        ProviderCredential.id == credential_id, ProviderCredential.user_id == user["uid"]
    ))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Provider credential not found")
    if payload.make_default:
        await db.execute(update(ProviderCredential).where(
            ProviderCredential.user_id == user["uid"]).values(is_default=False))
        row.is_default = True
    if payload.enabled is not None:
        row.enabled = payload.enabled
    await db.commit()
    await db.refresh(row)
    return _view(row)

@router.delete("/credentials/{credential_id}", status_code=204)
async def delete_credential(credential_id: uuid.UUID, user: CurrentUser, db: Database) -> None:
    row = (await db.execute(select(ProviderCredential).where(
        ProviderCredential.id == credential_id, ProviderCredential.user_id == user["uid"]
    ))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Provider credential not found")
    await db.delete(row)
    await db.commit()
