from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.conversations import ConversationCreate, ConversationUpdate, MessageCreate
from app.db.session import get_db_session
from app.main import app
from app.security.auth import require_user

client = TestClient(app)


def test_conversation_routes_require_authentication():
    assert client.get("/api/v1/conversations").status_code == 401
    assert client.post("/api/v1/conversations", json={}).status_code == 401


def test_conversation_create_validates_title():
    app.dependency_overrides[require_user] = lambda: {
        "uid": "test-user", "email": "test@example.com", "email_verified": True
    }

    # Dependencies resolve before body validation; stub the session so the 422 path is reached
    # without a configured database (the real session dependency answers 503 when unset).
    async def _stub_session():
        yield None

    app.dependency_overrides[get_db_session] = _stub_session
    try:
        response = client.post("/api/v1/conversations", json={"title": ""})
        assert response.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_conversation_detail_requires_authentication():
    response = client.get(f"/api/v1/conversations/{uuid4()}")
    assert response.status_code == 401


@pytest.mark.parametrize("role", ["assistant", "system", "tool", "admin"])
def test_message_payload_rejects_non_user_roles(role):
    with pytest.raises(ValidationError):
        MessageCreate(role=role, content="attempt")


def test_message_payload_rejects_empty_and_oversized_content():
    with pytest.raises(ValidationError):
        MessageCreate(content="")
    with pytest.raises(ValidationError):
        MessageCreate(content="x" * 100_001)


def test_conversation_title_is_trimmed_and_blank_titles_are_rejected():
    assert ConversationCreate(title="  Research plan  ").title == "Research plan"
    with pytest.raises(ValidationError):
        ConversationCreate(title="   ")


def test_message_payload_defaults_to_user_role():
    assert MessageCreate(content="Hello").role == "user"


def test_conversation_update_trims_title_and_rejects_blank():
    assert ConversationUpdate(title="  Updated title  ").title == "Updated title"
    with pytest.raises(ValidationError):
        ConversationUpdate(title="   ")
