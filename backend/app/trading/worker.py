"""Polls market data for running bots. Safe to run in several processes at once."""

import asyncio
import logging
import time

from sqlalchemy import func, select

from app.db.models import TradingBot
from app.db.session import session_factory
from app.trading.engine import apply_live
from app.trading.feed import SUPPORTED, FeedError, fetch_candles
from app.trading.service import engine_for, save

logger = logging.getLogger(__name__)


async def _targets(factory) -> list:
    async with factory() as db:
        query = select(TradingBot.id, TradingBot.asset_class, TradingBot.symbol,
                       TradingBot.interval).where(
            TradingBot.status == "running", TradingBot.feed == "binance",
            TradingBot.asset_class.in_(SUPPORTED))
        return list((await db.execute(query)).all())


async def tick(factory, fetch=fetch_candles) -> int:
    """One pass over running bots. Returns the number of candles processed."""
    targets = await _targets(factory)
    cache: dict = {}
    processed = 0
    for bot_id, asset_class, symbol, interval in targets:
        key = (asset_class, symbol, interval)
        if key not in cache:
            # Downloaded outside any transaction so no row stays locked during network I/O.
            try:
                cache[key] = await fetch(asset_class, symbol, interval, 300)
            except FeedError as exc:
                cache[key] = exc
        try:
            async with factory() as db:
                bot = (await db.execute(select(TradingBot).where(
                    TradingBot.id == bot_id, TradingBot.status == "running"
                ).with_for_update(skip_locked=True))).scalar_one_or_none()
                if bot is None:
                    continue
                bot.last_checked_at = func.now()
                data = cache[key]
                if isinstance(data, FeedError):
                    bot.last_error = str(data)[:240]
                else:
                    engine = engine_for(bot)
                    processed += apply_live(engine, data, int(time.time()))
                    save(db, bot, engine)
                    bot.last_error = None
                await db.commit()
        # One faulty bot must not stop the others.
        except Exception:
            logger.exception("Trading tick failed for bot %s", bot_id)
    return processed


async def run_worker(poll_seconds: int, stop_event: asyncio.Event | None = None) -> None:
    factory = session_factory()
    while stop_event is None or not stop_event.is_set():
        try:
            await tick(factory)
        # The loop must survive database outages.
        except Exception:
            logger.exception("Trading worker pass failed")
        if stop_event is None:
            await asyncio.sleep(poll_seconds)
        else:
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=poll_seconds)
            except TimeoutError:
                pass
