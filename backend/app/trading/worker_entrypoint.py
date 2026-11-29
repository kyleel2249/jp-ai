"""Dedicated always-on process for automated paper-trading market polling.

Run as a separate Render background worker, not inside the HTTP API process.
It waits for the API's Alembic migration to finish before polling durable bot rows.
"""
import asyncio
import logging

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import get_settings
from app.db.session import close_database, session_factory
from app.trading.worker import run_worker

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


async def wait_for_schema(timeout_seconds: int = 300) -> None:
    factory = session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL is required for the trading worker")
    for _ in range(timeout_seconds // 5):
        try:
            async with factory() as db:
                ready = await db.scalar(text("SELECT to_regclass('public.trading_bots')"))
                if ready:
                    return
        except SQLAlchemyError as exc:  # Database can be starting or migrations can still be running.
            logger.info("Waiting for database schema: %s", type(exc).__name__)
        await asyncio.sleep(5)
    raise RuntimeError("Trading schema did not become ready within five minutes")


async def main() -> None:
    settings = get_settings()
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is required for the trading worker")
    try:
        await wait_for_schema()
        logger.info("Trading worker ready; poll interval=%ss", settings.trading_poll_seconds)
        await run_worker(settings.trading_poll_seconds)
    finally:
        await close_database()


if __name__ == "__main__":
    asyncio.run(main())
