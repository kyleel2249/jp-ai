from collections.abc import AsyncIterator

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings

_url = get_settings().database_url
_engine = (
    create_async_engine(_url, pool_pre_ping=True, pool_size=5, max_overflow=10)
    if _url
    else None
)
_factory = async_sessionmaker(_engine, expire_on_commit=False) if _engine else None


async def get_db_session() -> AsyncIterator[AsyncSession]:
    if _factory is None:
        raise RuntimeError("Database is not configured")
    async with _factory() as session:
        yield session


async def database_is_ready() -> bool:
    if _engine is None:
        return False
    try:
        async with _engine.connect() as connection:
            await connection.exec_driver_sql("SELECT 1")
        return True
    except SQLAlchemyError:
        return False


async def close_database() -> None:
    if _engine is not None:
        await _engine.dispose()
