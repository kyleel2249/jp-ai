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


def test_user_memory_crud_and_tenant_isolation():
    owner, other = f"memory-owner-{uuid4()}", f"memory-other-{uuid4()}"
    try:
        with TestClient(app) as client:
            _as(owner)
            created = client.post("/api/v1/memory", json={
                "kind": "preference", "content": "Prefers concise answers",
            })
            assert created.status_code == 201
            memory_id = created.json()["id"]
            assert client.get("/api/v1/memory").json()["items"][0]["id"] == memory_id
            updated = client.patch(f"/api/v1/memory/{memory_id}", json={
                "content": "Prefers concise, structured answers",
            })
            assert updated.status_code == 200
            assert updated.json()["content"] == "Prefers concise, structured answers"

            _as(other)
            assert client.get("/api/v1/memory").json()["items"] == []
            assert client.patch(f"/api/v1/memory/{memory_id}", json={
                "content": "attempted cross-user edit",
            }).status_code == 404
            assert client.delete(f"/api/v1/memory/{memory_id}").status_code == 404

            _as(owner)
            assert client.delete(f"/api/v1/memory/{memory_id}").status_code == 204
            assert client.get("/api/v1/memory").json()["items"] == []
    finally:
        app.dependency_overrides.clear()


def test_agent_catalog_is_authenticated():
    try:
        with TestClient(app) as client:
            _as(f"agent-user-{uuid4()}")
            response = client.get("/api/v1/agents")
            assert response.status_code == 200
            ids = {agent["id"] for agent in response.json()["agents"]}
            assert {"general", "research", "writing", "coding", "analysis", "planning", "orchestrator"} <= ids
            history = client.get("/api/v1/agents/executions")
            assert history.status_code == 200
            assert isinstance(history.json()["items"], list)
    finally:
        app.dependency_overrides.clear()
