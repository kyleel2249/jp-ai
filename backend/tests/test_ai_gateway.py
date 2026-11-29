from collections import deque
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.api.ai import _UserWindow, _complete, provider_status


def test_ai_gateway_is_disabled_without_provider_secret():
    settings = SimpleNamespace(
        ai_enabled=True, ai_api_key="", ai_model="model-x",
        ai_provider="openai-compatible",
    )
    with patch("app.api.ai.get_settings", return_value=settings):
        status = provider_status()
    assert status["enabled"] is False
    assert status["provider"] is None
    assert "not configured" in status["reason"]


def test_ai_gateway_requires_explicit_enablement_and_model():
    settings = SimpleNamespace(
        ai_enabled=False, ai_api_key="secret", ai_model="model-x",
        ai_provider="openai-compatible",
    )
    with patch("app.api.ai.get_settings", return_value=settings):
        assert provider_status()["enabled"] is False
    settings.ai_enabled = True
    settings.ai_model = ""
    with patch("app.api.ai.get_settings", return_value=settings):
        assert provider_status()["enabled"] is False


def test_per_user_rate_limit_isolated_and_expires():
    now = [100.0]
    limiter = _UserWindow()
    with patch("app.api.ai.time.monotonic", side_effect=lambda: now[0]):
        assert limiter.allow("a", 2)
        assert limiter.allow("a", 2)
        assert not limiter.allow("a", 2)
        assert limiter.allow("b", 2)
        now[0] += 61
        assert limiter.allow("a", 2)


@pytest.mark.asyncio
async def test_gateway_fails_closed_when_provider_is_not_configured():
    settings = SimpleNamespace(
        ai_enabled=False, ai_api_key="", ai_model="", ai_provider="openai-compatible",
        ai_base_url="https://api.example.com/v1",
    )
    with patch("app.api.ai.get_settings", return_value=settings):
        with pytest.raises(HTTPException) as error:
            await _complete([{"role": "user", "content": "Hello"}])
    assert error.value.status_code == 503
    assert error.value.detail["code"] == "AI_PROVIDER_UNAVAILABLE"
