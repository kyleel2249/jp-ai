"""Paper-trading API. Every record is scoped to the signed-in user."""

import asyncio
import time
from itertools import pairwise
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.conversations import IdempotencyHeader, _ensure_profile
from app.api.support import audit, idempotent, limited_writer
from app.core.config import get_settings
from app.core.http import payload_hash
from app.core.ratelimit import SlidingWindowLimiter
from app.db.models import TradingBot, TradingTrade
from app.db.session import get_db_session
from app.security.auth import require_user
from app.trading.analytics import backtest, walk_forward
from app.trading.config import LIMITS, BotConfig
from app.trading.engine import new_state, parse_candle
from app.trading.feed import SUPPORTED, FeedError, fetch_candles
from app.trading.markets import ASSET_CLASSES, INTERVALS, PRESETS, instrument
from app.trading.pro_indicators import analyze as analyze_pro_indicators
from app.trading.service import engine_for, save
from app.trading.strategies import STRATEGIES, WARMUP

router = APIRouter(prefix="/trading", tags=["paper trading"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
CurrentUser = Annotated[dict, Depends(require_user)]
Writer = Annotated[dict, Depends(limited_writer)]
AssetClass = Literal["forex", "crypto", "stock", "index", "perpetual"]
Interval = Literal["1m", "3m", "5m", "15m"]
Candle = Annotated[list[float], Field(min_length=6, max_length=6)]
_backtests = SlidingWindowLimiter()


class Market(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str = Field(min_length=1, max_length=20)
    asset_class: AssetClass
    interval: Interval = "1m"
    config: dict = Field(default_factory=dict)
    cost_overrides: dict[str, float] = Field(default_factory=dict)


class BotCreate(Market):
    name: str = Field(min_length=1, max_length=80)
    feed: Literal["push", "binance"] = "push"


class CandleBatch(BaseModel):
    candles: list[Candle] = Field(min_length=1, max_length=1000)


class BacktestRequest(Market):
    candles: list[Candle] | None = Field(default=None, max_length=5000)
    limit: int = Field(default=1000, ge=200, le=1000)
    walk_forward: bool = False


class IndicatorRequest(Market):
    candles: list[Candle] | None = Field(default=None, min_length=60, max_length=1000)
    timeframes: dict[str, list[Candle]] | None = None
    risk_pct: float = Field(default=0.5, gt=0, le=2)


def _validate(market: Market):
    try:
        return (instrument(market.symbol, market.asset_class, market.cost_overrides),
                BotConfig.from_dict(market.config))
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _candles(raw: list) -> list:
    try:
        candles = [parse_candle(c) for c in raw]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if any(b[0] <= a[0] for a, b in pairwise(candles)):
        raise HTTPException(status_code=422, detail="Candles must be in increasing time order")
    if candles and candles[-1][0] > time.time() + 60:
        raise HTTPException(status_code=422, detail="Candle time is in the future")
    return candles


def _view(bot: TradingBot) -> dict:
    s = bot.state_json
    last = s["candles"][-1] if s["candles"] else None
    return {
        "id": str(bot.id), "name": bot.name, "symbol": bot.symbol,
        "asset_class": bot.asset_class, "interval": bot.interval, "feed": bot.feed,
        "status": bot.status, "mode": "paper", "config": bot.config_json,
        "balance": s["balance"], "equity": s["equity"],
        "return_pct": (s["equity"] / bot.config_json["starting_balance"] - 1) * 100,
        "trade_count": s["trade_count"], "trades_today": s["trades_today"],
        "fees_paid": s["fees_paid"], "halt": s["halt"], "rejections": s["rejections"],
        "position": s["position"], "pending": s["pending"],
        "candles_loaded": len(s["candles"]), "warmup_required": WARMUP,
        "last_price": last[4] if last else None, "last_candle_at": last[0] if last else None,
        "last_checked_at": bot.last_checked_at, "last_error": bot.last_error,
    }


async def _bot(db: AsyncSession, bot_id: UUID, user_id: str, lock: bool = False) -> TradingBot:
    query = select(TradingBot).where(TradingBot.id == bot_id, TradingBot.user_id == user_id)
    if lock:
        query = query.with_for_update()
    bot = (await db.execute(query)).scalar_one_or_none()
    if bot is None:
        raise HTTPException(status_code=404, detail="Bot not found")
    return bot


async def _finish(db: AsyncSession, bot: TradingBot) -> dict:
    await db.commit()
    await db.refresh(bot)
    return _view(bot)


@router.get("/options")
async def options(_: CurrentUser) -> dict:
    return {
        "mode": "paper", "live_trading_available": False,
        "asset_classes": list(ASSET_CLASSES), "intervals": list(INTERVALS),
        "presets": PRESETS, "automatic_data": list(SUPPORTED),
        "automatic_data_enabled": get_settings().trading_worker_enabled,
        "strategies": list(STRATEGIES), "defaults": BotConfig().to_dict(),
        "limits": {k: {"min": low, "max": high} for k, (low, high) in LIMITS.items()},
    }


@router.get("/bots")
async def list_bots(user: CurrentUser, db: Database) -> dict:
    rows = (await db.execute(select(TradingBot).where(TradingBot.user_id == user["uid"])
                             .order_by(desc(TradingBot.created_at)))).scalars().all()
    return {"items": [_view(bot) for bot in rows]}


@router.post("/bots", status_code=status.HTTP_201_CREATED)
async def create_bot(payload: BotCreate, user: Writer, db: Database, request: Request,
                     idempotency_key: IdempotencyHeader = None):
    inst, config = _validate(payload)
    if payload.feed == "binance" and payload.asset_class not in SUPPORTED:
        raise HTTPException(status_code=422,
                            detail="Automatic data covers crypto and perpetual futures only")
    await _ensure_profile(db, user)

    async def operation() -> dict:
        count = await db.scalar(select(func.count()).select_from(TradingBot).where(
            TradingBot.user_id == user["uid"]))
        if count >= get_settings().trading_max_bots_per_user:
            raise HTTPException(status_code=409, detail="Bot limit reached")
        bot = TradingBot(user_id=user["uid"], name=payload.name.strip() or inst.symbol,
                         symbol=inst.symbol, asset_class=inst.asset_class,
                         interval=payload.interval, feed=payload.feed, status="stopped",
                         config_json=config.to_dict(), cost_overrides=payload.cost_overrides,
                         state_json=new_state(config))
        db.add(bot)
        await db.flush()
        await db.refresh(bot)
        audit(db, request, user["uid"], "trading.bot.create", str(bot.id), "trading_bot")
        return _view(bot)

    return await idempotent(db, user["uid"], idempotency_key,
                            payload_hash("trading.bot.create", payload.model_dump()), operation)


@router.get("/bots/{bot_id}")
async def get_bot(bot_id: UUID, user: CurrentUser, db: Database) -> dict:
    return _view(await _bot(db, bot_id, user["uid"]))


@router.get("/bots/{bot_id}/trades")
async def list_trades(bot_id: UUID, user: CurrentUser, db: Database,
                      limit: int = Query(default=50, ge=1, le=500)) -> dict:
    await _bot(db, bot_id, user["uid"])
    rows = (await db.execute(select(TradingTrade).where(
        TradingTrade.bot_id == bot_id, TradingTrade.user_id == user["uid"]
    ).order_by(desc(TradingTrade.closed_at), desc(TradingTrade.created_at))
        .limit(limit))).scalars().all()
    return {"items": [{"id": str(t.id), **t.data_json} for t in rows]}


@router.post("/bots/{bot_id}/start")
async def start_bot(bot_id: UUID, user: Writer, db: Database, request: Request,
                    reset_halt: bool = False):
    bot = await _bot(db, bot_id, user["uid"], lock=True)
    engine = engine_for(bot)
    if engine.state["halt"] == "max_drawdown" and not reset_halt:
        raise HTTPException(status_code=409,
                            detail="Drawdown limit reached. Review the results, then reset it.")
    if bot.status != "running":
        if reset_halt:
            engine.reset_halt()
        # Old candles and orders are discarded so a restart never trades on stale data.
        engine.state["pending"] = None
        if bot.feed == "binance":
            engine.state["candles"] = []
        save(db, bot, engine)
        bot.status, bot.last_error = "running", None
        audit(db, request, user["uid"], "trading.bot.start", str(bot.id), "trading_bot")
    return await _finish(db, bot)


def _halt_bot(db: AsyncSession, bot: TradingBot, reason: str) -> None:
    engine = engine_for(bot)
    engine.flatten(reason)
    save(db, bot, engine)
    bot.status = "stopped"


@router.post("/bots/{bot_id}/stop")
async def stop_bot(bot_id: UUID, user: Writer, db: Database, request: Request):
    bot = await _bot(db, bot_id, user["uid"], lock=True)
    _halt_bot(db, bot, "stopped_by_user")
    audit(db, request, user["uid"], "trading.bot.stop", str(bot.id), "trading_bot")
    return await _finish(db, bot)


@router.post("/kill")
async def kill_switch(user: CurrentUser, db: Database, request: Request) -> dict:
    """Stop every bot and close every position. Deliberately exempt from the write limit."""
    rows = (await db.execute(select(TradingBot).where(TradingBot.user_id == user["uid"])
                             .order_by(TradingBot.id).with_for_update())).scalars().all()
    stopped = 0
    for bot in rows:
        if bot.status == "running" or bot.state_json.get("position"):
            _halt_bot(db, bot, "kill_switch")
            audit(db, request, user["uid"], "trading.kill_switch", str(bot.id), "trading_bot")
            stopped += 1
    await db.commit()
    return {"stopped": stopped}


@router.delete("/bots/{bot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_bot(bot_id: UUID, user: Writer, db: Database, request: Request):
    bot = await _bot(db, bot_id, user["uid"], lock=True)
    if bot.status == "running":
        raise HTTPException(status_code=409, detail="Stop the bot before deleting it")
    audit(db, request, user["uid"], "trading.bot.delete", str(bot.id), "trading_bot")
    await db.delete(bot)
    await db.commit()


@router.post("/bots/{bot_id}/candles")
async def push_candles(bot_id: UUID, payload: CandleBatch, user: Writer, db: Database):
    """Feed closed candles from your own data source. Repeated candles are ignored."""
    candles = _candles(payload.candles)
    bot = await _bot(db, bot_id, user["uid"], lock=True)
    if bot.feed != "push":
        raise HTTPException(status_code=409, detail="This bot receives data automatically")
    if bot.status != "running":
        raise HTTPException(status_code=409, detail="Start the bot before sending candles")
    engine = engine_for(bot)
    processed = sum(engine.step(candle) for candle in candles)
    save(db, bot, engine)
    return {"processed": processed, "bot": await _finish(db, bot)}


@router.post("/backtest")
async def run_backtest(payload: BacktestRequest, user: Writer) -> dict:
    inst, config = _validate(payload)
    if _backtests.retry_after(user["uid"], 6):
        raise HTTPException(status_code=429, detail="Too many backtests; try again shortly",
                            headers={"Retry-After": "60"})
    if payload.candles is not None:
        candles, source = _candles(payload.candles), "supplied"
    else:
        try:
            candles = await fetch_candles(inst.asset_class, inst.symbol, payload.interval,
                                          payload.limit)
        except FeedError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        source = "binance"
    if len(candles) < WARMUP * 2:
        raise HTTPException(status_code=422, detail=f"At least {WARMUP * 2} candles are needed")
    run = walk_forward if payload.walk_forward else backtest
    try:
        result = await asyncio.to_thread(run, inst, config, INTERVALS[payload.interval], candles)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {**result, "data": {"source": source, "candles": len(candles),
                               "from": candles[0][0], "to": candles[-1][0]},
            "costs": inst.to_dict()}


@router.post("/indicators/analyze")
async def analyze_indicators(payload: IndicatorRequest, user: Writer) -> dict:
    """Explainable Pro Trader and Pro Scalper analysis from completed candles only."""
    inst, _ = _validate(payload)
    timeframe_data: dict[str, list] = {}
    if payload.candles is not None:
        candles, source = _candles(payload.candles), "supplied"
    else:
        try:
            intervals = list(dict.fromkeys([payload.interval, "5m", "15m"]))
            fetched = await asyncio.gather(*(
                fetch_candles(inst.asset_class, inst.symbol, interval, 300)
                for interval in intervals
            ))
            timeframe_data = dict(zip(intervals, fetched, strict=True))
            candles, source = timeframe_data[payload.interval], "binance"
        except FeedError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
    if payload.timeframes:
        for interval, raw in payload.timeframes.items():
            if interval not in INTERVALS:
                raise HTTPException(status_code=422, detail=f"Unsupported timeframe: {interval}")
            timeframe_data[interval] = _candles(raw)
    if payload.interval not in timeframe_data:
        timeframe_data[payload.interval] = candles
    try:
        result = await asyncio.to_thread(analyze_pro_indicators, candles, payload.risk_pct)
        confirmations = {}
        for interval, data in timeframe_data.items():
            if len(data) < 60:
                continue
            report = await asyncio.to_thread(analyze_pro_indicators, data, payload.risk_pct)
            confirmations[interval] = {
                "trend": report["trend"],
                "pro_trader_signal": report["pro_trader"]["signal"],
                "pro_scalper_signal": report["pro_scalper"]["signal"],
                "pro_trader_score": report["pro_trader"]["score"],
                "pro_scalper_score": report["pro_scalper"]["score"],
            }
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    aligned = sum(1 for interval, report in confirmations.items()
                  if interval != payload.interval and report["trend"] == result["trend"]
                  and result["trend"] != "mixed")
    result["multi_timeframe"] = {
        "confirmations": confirmations,
        "aligned_timeframes": aligned,
        "available_timeframes": len(confirmations),
        "status": "aligned" if aligned >= 1 else "mixed_or_insufficient",
    }
    return {**result, "market": {"symbol": inst.symbol, "asset_class": inst.asset_class,
                                  "interval": payload.interval, "source": source,
                                  "candles": len(candles)}}
