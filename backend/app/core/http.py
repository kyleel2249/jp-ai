"""Small request and configuration helpers. Standard library only."""

import hashlib
import json
import re
from uuid import uuid4

_REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{1,64}")


def clean_request_id(value: str | None) -> str:
    """Accept a client correlation ID only if it is safe to log and store."""
    if value and _REQUEST_ID.fullmatch(value):
        return value
    return str(uuid4())


def async_database_url(url: str) -> str:
    """Rewrite common hosted-provider URL schemes to the asyncpg driver."""
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+asyncpg://" + url[len(prefix):]
    return url


def payload_hash(scope: str, payload: dict) -> str:
    body = json.dumps({"scope": scope, "payload": payload}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(body.encode("utf-8")).hexdigest()


def like_pattern(term: str) -> str:
    """Build a contains-pattern in which user input has no wildcard meaning."""
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
