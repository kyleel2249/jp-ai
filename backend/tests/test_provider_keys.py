from types import SimpleNamespace
from unittest.mock import patch

from app.api.provider_keys import PROVIDERS, _encrypt, decrypt_provider_key


def test_provider_catalog_includes_openai_grok_and_gemini():
    assert {"openai", "xai", "gemini"}.issubset(PROVIDERS)
    assert PROVIDERS["xai"]["name"] == "xAI / Grok"
    assert "openai" in PROVIDERS["gemini"]["base_url"]


def test_provider_key_encryption_is_authenticated_and_randomized():
    settings = SimpleNamespace(ai_credential_encryption_key="MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=")
    with patch("app.api.provider_keys.get_settings", return_value=settings):
        first = _encrypt("provider-secret-key-123")
        second = _encrypt("provider-secret-key-123")
        assert first != second
        assert "provider-secret-key-123" not in first
        assert decrypt_provider_key(first) == "provider-secret-key-123"
