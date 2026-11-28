from unittest.mock import patch

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.db import models  # noqa: F401
from app.db.base import Base
from app.main import app
from app.security.auth import require_user

client = TestClient(app)


def test_health_is_live_without_external_services():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "jp-ai-api"}
    assert response.headers.get("X-Request-ID")


def test_readiness_fails_closed_when_database_is_unavailable():
    with patch("app.main.database_is_ready", return_value=False):
        response = client.get("/ready")
    assert response.status_code == 503
    assert response.json()["detail"]["checks"]["database"] == "unavailable"


def test_identity_requires_token():
    assert client.get("/api/v1/me").status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("header", [None, "", "Basic abc", "Bearer", "Bearer   "])
async def test_auth_rejects_malformed_bearer_header(header):
    with pytest.raises(HTTPException) as error:
        await require_user(header)
    assert error.value.status_code == 401


@pytest.mark.asyncio
async def test_auth_returns_minimal_verified_identity():
    claims = {"uid": "firebase-user-1", "email": "user@example.com", "email_verified": True}
    with (
        patch("app.security.auth.auth.verify_id_token", return_value=claims),
        patch("app.security.auth._firebase_app", return_value=object()),
    ):
        assert await require_user("Bearer signed-token") == {
            "uid": "firebase-user-1",
            "email": "user@example.com",
            "email_verified": True,
        }


def test_initial_schema_contains_user_scoped_platform_tables():
    expected = {
        "user_profiles",
        "conversations",
        "messages",
        "attachments",
        "memory_items",
        "agent_executions",
        "tool_permissions",
        "audit_events",
        "idempotency_keys",
    }
    assert expected.issubset(Base.metadata.tables)
    for name in expected - {"user_profiles", "audit_events"}:
        table = Base.metadata.tables[name]
        assert "user_id" in table.c
        assert table.c.user_id.foreign_keys
