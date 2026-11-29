"""API and worker tests against PostgreSQL; skipped when DATABASE_URL is not set."""

import asyncio
import os
import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from test_trading_engine import market

from app.main import app
from app.security.auth import require_user

BASE = "/api/v1/trading"
needs_db = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="DATABASE_URL not set")


def _as(uid: str) -> None:
    app.dependency_overrides[require_user] = lambda: {"uid": uid, "email": None}


@pytest.mark.parametrize("path", ["/bots", "/options"])
def test_trading_requires_sign_in(path):
    app.dependency_overrides.clear()
    assert TestClient(app).get(BASE + path).status_code == 401
    assert TestClient(app).post(BASE + "/kill").status_code == 401


@needs_db
def test_bot_lifecycle_isolation_and_kill_switch():
    owner, other = f"trader-{uuid4()}", f"other-{uuid4()}"
    body = {"name": "Scalper", "symbol": "btcusdt", "asset_class": "perpetual",
            "config": {"leverage": 5},
            "cost_overrides": {"fee_bps": 0, "spread_bps": 0, "slippage_bps": 0}}
    candles = market(1000)
    try:
        with TestClient(app) as client:
            _as(owner)
            assert client.post(BASE + "/bots", json={**body, "config": {"leverage": 999}}
                               ).status_code == 422
            key = {"Idempotency-Key": f"bot-{uuid4()}"}
            created = client.post(BASE + "/bots", json=body, headers=key)
            assert created.status_code == 201, created.text
            assert client.post(BASE + "/bots", json=body, headers=key).json()["id"] == \
                created.json()["id"]
            url = f"{BASE}/bots/{created.json()['id']}"
            assert created.json()["mode"] == "paper"

            assert client.post(url + "/candles", json={"candles": candles[:5]}).status_code == 409
            assert client.post(url + "/start").json()["status"] == "running"
            assert client.delete(url).status_code == 409
            for start in (0, 500):
                sent = client.post(url + "/candles", json={"candles": candles[start:start + 500]})
                assert sent.json()["processed"] == 500, sent.text
            again = client.post(url + "/candles", json={"candles": candles[-10:]})
            assert again.json()["processed"] == 0
            trades = client.get(url + "/trades", params={"limit": 500}).json()["items"]
            bot = client.get(url).json()
            assert trades
            assert bot["trade_count"] >= len(trades)

            _as(other)
            assert client.get(url).status_code == 404
            assert client.post(url + "/stop").status_code == 404
            assert client.post(BASE + "/kill").json() == {"stopped": 0}

            _as(owner)
            assert client.post(BASE + "/kill").json() == {"stopped": 1}
            stopped = client.get(url).json()
            assert (stopped["status"], stopped["position"]) == ("stopped", None)
            assert client.delete(url).status_code == 204

            report = client.post(BASE + "/backtest", json={
                "symbol": "BTCUSDT", "asset_class": "perpetual", "candles": candles})
            assert report.status_code == 200, report.text
            assert report.json()["data"]["source"] == "supplied"
    finally:
        app.dependency_overrides.clear()


@needs_db
def test_worker_primes_history_then_processes_new_candles():
    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.db.models import TradingBot, UserProfile
    from app.trading.config import BotConfig
    from app.trading.engine import new_state
    from app.trading.worker import tick

    start = (int(time.time()) // 60 - 200) * 60
    candles = [[start + i * 60, *c[1:]] for i, c in enumerate(market(190))]

    async def scenario():
        engine = create_async_engine(os.environ["DATABASE_URL"])
        factory = async_sessionmaker(engine, expire_on_commit=False)
        uid = f"worker-{uuid4()}"
        try:
            async with factory() as db:
                db.add(UserProfile(id=uid))
                await db.flush()
                bot = TradingBot(user_id=uid, name="w", symbol="BTCUSDT", asset_class="perpetual",
                                 interval="1m", feed="binance", status="running",
                                 config_json=BotConfig().to_dict(), cost_overrides={},
                                 state_json=new_state(BotConfig()))
                db.add(bot)
                await db.commit()

            async def first(*_):
                return candles[:150]

            async def later(*_):
                return candles

            assert await tick(factory, first) == 0
            assert await tick(factory, later) == 40
            assert await tick(factory, later) == 0
            async with factory() as db:
                stored = await db.get(TradingBot, bot.id)
                assert stored.state_json["candles"][-1][0] == candles[-1][0]
                assert stored.last_error is None
                await db.execute(delete(UserProfile).where(UserProfile.id == uid))
                await db.commit()
        finally:
            await engine.dispose()

    asyncio.run(scenario())
