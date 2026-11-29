from datetime import UTC, datetime
from types import SimpleNamespace

from app.api.provider_keys import _view


def test_provider_credential_view_never_returns_ciphertext_or_plaintext():
    row = SimpleNamespace(
        id="cred-1", provider="openai", label="Primary", model="gpt-4.1-mini",
        enabled=True, is_default=True, encrypted_key="ciphertext-containing-secret",
        last_used_at=None, created_at=datetime.now(UTC),
    )
    result = _view(row)
    assert "encrypted_key" not in result
    assert "api_key" not in result
    assert "ciphertext-containing-secret" not in str(result)
    assert result["masked_key"] == "Stored securely · never displayed"
