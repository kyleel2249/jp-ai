from functools import lru_cache

from pydantic import Field, field_validator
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
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )


    @field_validator("cors_origins")
    @classmethod
    def reject_wildcard_origin(cls, value: list[str]) -> list[str]:
        if "*" in value:
            raise ValueError("CORS_ORIGINS must list explicit origins because credentials are on")
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
