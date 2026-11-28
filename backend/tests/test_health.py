from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "jp-ai-api"}


def test_identity_requires_token():
    assert client.get("/api/v1/me").status_code == 401
