import asyncio
import logging
from collections.abc import AsyncIterator
from pathlib import Path


from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.http import async_database_url

logger = logging.getLogger(__name__)
_url = async_database_url(get_settings().database_url)
_engine = (
    create_async_engine(_url, pool_pre_ping=True, pool_size=5, max_overflow=10)
    if _url
    else None
)
_factory = async_sessionmaker(_engine, expire_on_commit=False) if _engine else None


async def get_db_session() -> AsyncIterator[AsyncSession]:
    if _factory is None:
        raise HTTPException(status_code=503, detail="Database is not configured")
    async with _factory() as session:
        yield session


def session_factory():
    """For background tasks that run outside a request."""
    return _factory


async def _ping() -> None:
    async with _engine.connect() as connection:
        await connection.exec_driver_sql("SELECT 1")


async def database_is_ready() -> bool:
    if _engine is None:
        return False
    try:
        await asyncio.wait_for(_ping(), timeout=3)
        return True
    # Driver and socket errors are not all SQLAlchemy errors.
    except Exception as exc:  # noqa: BLE001
        logger.warning("Database readiness check failed: %s", type(exc).__name__)
        return False


async def close_database() -> None:
    if _engine is not None:
        await _engine.dispose()


async def database_schema_is_ready() -> bool:
    """Return true only when the database is at the repository's current Alembic heads."""
    if _engine is None:
        return False
    try:
        from alembic.config import Config as AlembicConfig
        from alembic.script import ScriptDirectory

        config_path = Path(__file__).resolve().parents[2] / "alembic.ini"
        expected = set(ScriptDirectory.from_config(AlembicConfig(str(config_path))).get_heads())
        async with _engine.connect() as connection:
            result = await connection.exec_driver_sql("SELECT version_num FROM alembic_version")
            current = {row[0] for row in result.fetchall()}
        return bool(expected) and current == expected
    except Exception as exc:  # noqa: BLE001
        logger.warning("Database migration readiness failed: %s", type(exc).__name__)
        return False
