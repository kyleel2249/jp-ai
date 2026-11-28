from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Jopearl AI"
    app_env: str = "development"
    log_level: str = "INFO"
    firebase_project_id: str = "jopearl-ai"
    database_url: str = ""
    redis_url: str = ""
    cors_origins: list[str] = Field(default_factory=list)
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
