import base64
import binascii
from functools import lru_cache

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Jopearl AI"
    app_env: str = "development"
    log_level: str = "INFO"
    firebase_project_id: str = "jopearl-ai"
    database_url: str = ""
    redis_url: str = ""
    cors_origins: list[str] = Field(default_factory=list)
    rate_limit_per_minute: int = 300
    write_rate_limit_per_minute: int = 60
    max_body_bytes: int = 1_500_000
    # Paper trading only. The worker polls market data for running bots.
    trading_worker_enabled: bool = False
    trading_poll_seconds: int = Field(default=15, ge=5, le=300)
    trading_max_bots_per_user: int = Field(default=10, ge=1, le=50)
    # AI remains disabled by default. Provider credentials must never enter the Android build.
    ai_enabled: bool = False
    ai_provider: str = "groq"
    ai_api_key: str = ""
    # Base64-encoded 32-byte AES-256 key. Required to store user-supplied provider keys.
    ai_credential_encryption_key: str = ""
    ai_base_url: str = "https://api.groq.com/openai/v1"
    ai_model: str = "openai/gpt-oss-20b"
    ai_max_output_tokens: int = Field(default=1200, ge=64, le=8192)
    ai_requests_per_minute: int = Field(default=5, ge=1, le=60)
    ai_system_prompt: str = "You are Jopearl AI, a helpful, accurate and thoughtful assistant. Be transparent about uncertainty and never claim to have performed actions you have not performed."
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    @model_validator(mode="after")
    def validate_ai_secrets(self):
        if self.ai_credential_encryption_key:
            try:
                key = base64.b64decode(
                    self.ai_credential_encryption_key.encode("ascii"),
                    altchars=b"-_",
                    validate=True,
                )
            except (ValueError, UnicodeEncodeError, binascii.Error) as exc:
                raise ValueError("AI_CREDENTIAL_ENCRYPTION_KEY must be valid URL-safe Base64") from exc
            if len(key) != 32:
                raise ValueError("AI_CREDENTIAL_ENCRYPTION_KEY must decode to exactly 32 bytes")
        if self.ai_enabled and not self.ai_credential_encryption_key:
            raise ValueError(
                "AI_ENABLED requires AI_CREDENTIAL_ENCRYPTION_KEY to protect user provider credentials"
            )
        return self

    @field_validator("cors_origins")
    @classmethod
    def reject_wildcard_origin(cls, value: list[str]) -> list[str]:
        if "*" in value:
            raise ValueError("CORS_ORIGINS must list explicit origins because credentials are on")
        return value

    @field_validator("ai_base_url")
    @classmethod
    def validate_ai_base_url(cls, value: str) -> str:
        if not value.startswith("https://"):
            raise ValueError("AI_BASE_URL must use HTTPS")
        return value.rstrip("/")


@lru_cache
def get_settings() -> Settings:
    return Settings()
