import base64

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_ai_can_remain_disabled_without_vault_key():
    settings = Settings(ai_enabled=False, ai_credential_encryption_key="")
    assert settings.ai_enabled is False


def test_enabling_ai_requires_a_credential_encryption_key():
    with pytest.raises(ValidationError, match="AI_ENABLED requires AI_CREDENTIAL_ENCRYPTION_KEY"):
        Settings(ai_enabled=True, ai_credential_encryption_key="")


def test_encryption_key_must_decode_to_exactly_32_bytes():
    valid = base64.urlsafe_b64encode(b"j" * 32).decode("ascii")
    assert Settings(ai_enabled=True, ai_credential_encryption_key=valid).ai_enabled
    short = base64.urlsafe_b64encode(b"short").decode("ascii")
    with pytest.raises(ValidationError, match="exactly 32 bytes"):
        Settings(ai_enabled=False, ai_credential_encryption_key=short)


def test_encryption_key_rejects_invalid_base64():
    with pytest.raises(ValidationError, match="valid URL-safe Base64"):
        Settings(ai_enabled=False, ai_credential_encryption_key="not base64!!!")
