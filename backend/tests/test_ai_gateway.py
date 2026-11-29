from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.api.ai import _complete, _parse_provider_response, _UserWindow, provider_status


def test_ai_gateway_is_disabled_without_provider_secret():
    settings = SimpleNamespace(
        ai_enabled=True, ai_api_key="", ai_model="model-x",
        ai_provider="openai-compatible",
    )
    with patch("app.api.ai.get_settings", return_value=settings):
        status = provider_status()
    assert status["enabled"] is False
    assert status["provider"] is None
    assert "configured" in status["reason"]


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
    with patch("app.api.ai.get_settings", return_value=settings), pytest.raises(HTTPException) as error:
        await _complete([{"role": "user", "content": "Hello"}])
    assert error.value.status_code == 503
    assert error.value.detail["code"] == "AI_PROVIDER_UNAVAILABLE"


def test_xai_responses_api_payload_is_normalized():
    content, usage = _parse_provider_response("xai", {
        "output": [
            {"type": "reasoning", "summary": []},
            {"type": "message", "content": [
                {"type": "output_text", "text": "Grok response"},
            ]},
        ],
        "usage": {"input_tokens": 12, "output_tokens": 8, "total_tokens": 20},
    })
    assert content == "Grok response"
    assert usage == {"prompt_tokens": 12, "completion_tokens": 8, "total_tokens": 20}


def test_chat_completions_payload_is_normalized():
    content, usage = _parse_provider_response("openai", {
        "choices": [{"message": {"content": "OpenAI response"}}],
        "usage": {"prompt_tokens": 4, "completion_tokens": 3, "total_tokens": 7},
    })
    assert content == "OpenAI response"
    assert usage["total_tokens"] == 7


def test_anthropic_messages_payload_is_normalized():
    content, usage = _parse_provider_response("anthropic", {
        "content": [
            {"type": "thinking", "thinking": "private"},
            {"type": "text", "text": "Claude response"},
        ],
        "usage": {"input_tokens": 9, "output_tokens": 6},
    })
    assert content == "Claude response"
    assert usage == {"prompt_tokens": 9, "completion_tokens": 6, "total_tokens": 15}



@pytest.mark.asyncio
async def test_gateway_does_not_silently_switch_models_when_jp_alpha_selects_an_engine():
    settings = SimpleNamespace(
        ai_enabled=True, ai_api_key="", ai_model="", ai_provider="openai",
        ai_base_url="https://api.openai.com/v1", ai_max_output_tokens=1200,
    )
    pool = [{
        "provider": "openai", "key": "test-key", "model": "gpt-4.1-mini",
        "base_url": "https://api.openai.com/v1", "row": None,
    }]
    with patch("app.api.ai.get_settings", return_value=settings), pytest.raises(HTTPException) as error:
        await _complete(
            [{"role": "user", "content": "Hello"}],
            preferred_provider="openai", preferred_model="gpt-4.1",
            candidate_pool=pool,
        )
    assert error.value.status_code == 503
    assert error.value.detail["code"] == "AI_PROVIDER_UNAVAILABLE"
