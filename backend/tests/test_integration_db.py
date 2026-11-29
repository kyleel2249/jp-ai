"""Runs against a migrated PostgreSQL database; skipped when DATABASE_URL is not set."""

import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.security.auth import require_user

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="DATABASE_URL not set")
BASE = "/api/v1/conversations"


def _as(uid: str) -> None:
    app.dependency_overrides[require_user] = lambda: {"uid": uid, "email": None}


def test_conversation_lifecycle_isolation_and_idempotency():
    owner, other = f"owner-{uuid4()}", f"other-{uuid4()}"
    key = {"Idempotency-Key": f"create-{uuid4()}"}
    try:
        with TestClient(app) as client:
            _as(owner)
            first = client.post(BASE, json={"title": "Alpha"}, headers=key)
            replay = client.post(BASE, json={"title": "Renamed"}, headers=key)
            assert first.status_code == replay.status_code == 201
            assert replay.json() == first.json()
            url = f"{BASE}/{first.json()['id']}"

            message_key = {"Idempotency-Key": f"message-{uuid4()}"}
            sent = [client.post(f"{url}/messages", json={"content": "100% sure"},
                                headers=message_key) for _ in range(2)]
            assert sent[0].json()["id"] == sent[1].json()["id"]
            conflict = client.post(f"{url}/messages", json={"content": "different"},
                                   headers=message_key)
            assert conflict.status_code == 409
            client.post(f"{url}/messages", json={"content": "newest"})

            page = client.get(url, params={"limit": 1}).json()
            assert [m["content"] for m in page["messages"]] == ["newest"]
            assert page["has_more"] is True

            client.post(BASE, json={"title": "Beta"})
            listing = client.get(BASE, params={"limit": 1}).json()
            following = client.get(BASE, params={"limit": 1, **listing["next_cursor"]}).json()
            assert listing["items"][0]["id"] != following["items"][0]["id"]
            found = client.get(BASE, params={"q": "100%"}).json()["items"]
            assert [c["title"] for c in found] == ["Alpha"]

            _as(other)
            assert client.get(url).status_code == 404
            assert client.delete(url).status_code == 404
            assert client.get(BASE).json()["items"] == []

            _as(owner)
            assert client.patch(url, json={"title": "Gamma"}).json()["title"] == "Gamma"
            assert client.delete(url).status_code == 204
            assert client.get(url).status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_oversized_body_is_rejected():
    with TestClient(app) as client:
        response = client.post(BASE, content=b"x" * 1_500_001,
                               headers={"Content-Type": "application/json"})
        assert response.status_code == 413
