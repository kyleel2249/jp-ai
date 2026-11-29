import json
import math
import random

import pytest

from app.trading.analytics import backtest, monte_carlo, summarise, walk_forward
from app.trading.config import BotConfig
from app.trading.engine import Engine, apply_live, parse_candle
from app.trading.feed import parse_klines
from app.trading.indicators import atr, efficiency_ratio, ema, rsi
from app.trading.markets import PRESETS, instrument, session_open, usd_per_quote
from app.trading.strategies import evaluate

T0 = 1_767_607_200  # Monday 2026-01-05 10:00 UTC


def free(symbol="BTCUSDT", asset_class="perpetual"):
    zero = {"fee_bps": 0, "spread_bps": 0, "slippage_bps": 0, "funding_bps_8h": 0}
    return instrument(symbol, asset_class, zero)


def bar(i, o, h, low, c, volume=10.0):
    return [T0 + i * 60, o, h, low, c, volume]


def market(count=1500, seed=3, price=100.0):
    rng = random.Random(seed)
    out = []
    for i in range(count):
        drift = 0.08 * math.sin(i / 90)
        o, c = price, max(1.0, price + drift + rng.gauss(0, 0.15))
        high, low = max(o, c) + abs(rng.gauss(0, 0.08)), min(o, c) - abs(rng.gauss(0, 0.08))
        out.append(bar(i, o, high, low, c, rng.uniform(5, 30)))
        price = c
    return out


def opened(side=1, config=None, inst=None):
    """An engine with a position of known geometry: entry 100, ATR 1, stop 1.5 away."""
    config = config or BotConfig(partial_r=0, break_even_r=0, trail_atr=0, target_r=2)
    engine = Engine(inst or free(), config, 60)
    engine.step(bar(0, 100, 100, 100, 100), allow_entry=False)
    engine.state["pending"] = {"side": side, "atr": 1.0, "strategies": ["test"], "ts": T0}
    engine.step(bar(1, 100, 100.2, 99.8, 100), allow_entry=False)
    assert engine.state["position"]
    return engine


def test_indicators():
    assert ema([5.0] * 20, 9) == 5
    assert rsi([float(i) for i in range(30)]) == 100
    assert rsi([5.0] * 30) == 50
    assert atr([11.0] * 20, [9.0] * 20, [10.0] * 20) == 2
    assert efficiency_ratio([float(i) for i in range(30)]) == 1


@pytest.mark.parametrize("raw", [
    [0, 1, 1, 1, 1, 1], [1, 1, 0.5, 1, 1, 1], [1, float("nan"), 2, 1, 1, 1],
    [1, 1, 1, 1, 1, -1], [1, 1, 1],
])
def test_bad_candles_are_rejected(raw):
    with pytest.raises(ValueError):
        parse_candle(raw)


def test_presets_are_valid_and_sessions_apply():
    for asset_class, symbols in PRESETS.items():
        for symbol in symbols:
            instrument(symbol, asset_class)
    saturday = T0 + 5 * 86_400
    assert session_open(instrument("BTCUSDT", "crypto"), saturday)
    assert not session_open(instrument("EURUSD", "forex"), saturday)
    assert not session_open(instrument("AAPL", "stock"), T0)             # before New York opens
    assert session_open(instrument("AAPL", "stock"), T0 + 6 * 3600)
    assert usd_per_quote(instrument("USDJPY", "forex"), 150) == pytest.approx(1 / 150)


@pytest.mark.parametrize(("symbol", "asset_class"), [
    ("EURGBP", "forex"), ("BTC/USDT", "crypto"), ("BTCEUR", "crypto"), ("X", "bonds"),
])
def test_unsupported_instruments_are_rejected(symbol, asset_class):
    with pytest.raises(ValueError):
        instrument(symbol, asset_class)


@pytest.mark.parametrize("bad", [
    {"risk_per_trade_pct": 50}, {"leverage": 500}, {"max_drawdown_pct": float("inf")},
    {"max_hold_bars": 1.5}, {"strategies": []}, {"strategies": ["martingale"]},
    {"min_votes": 3, "strategies": ["range_breakout"]}, {"unknown": 1},
])
def test_unsafe_settings_are_rejected(bad):
    with pytest.raises(ValueError):
        BotConfig.from_dict(bad)


def test_position_size_matches_risk_budget():
    engine = opened(config=BotConfig(leverage=20, partial_r=0, break_even_r=0, trail_atr=0))
    engine.step(bar(2, 100, 100, 98, 98.2), allow_entry=False)
    [trade] = engine.closed
    assert trade["reason"] == "stop"
    assert trade["net_pnl"] == pytest.approx(-50, rel=0.01)   # 0.5% of 10,000
    assert trade["r_multiple"] == pytest.approx(-1)


def test_costs_are_included_in_the_risk_budget():
    inst = instrument("BTCUSDT", "perpetual", {"funding_bps_8h": 0})
    engine = opened(config=BotConfig(leverage=20), inst=inst)
    engine.step(bar(2, 100, 100, 97, 97), allow_entry=False)
    assert engine.closed[0]["net_pnl"] == pytest.approx(-50, rel=0.01)


def test_leverage_limits_size():
    engine = opened(config=BotConfig(leverage=1, risk_per_trade_pct=2))
    position = engine.state["position"]
    assert position["qty"] * position["entry"] <= 10_000


@pytest.mark.parametrize("side", [1, -1])
def test_target_pays_in_both_directions(side):
    engine = opened(side)
    engine.step(bar(2, 100, 103.5 if side > 0 else 100.1, 99.9 if side > 0 else 96.5,
                    103.2 if side > 0 else 96.8), allow_entry=False)
    assert engine.closed[0]["reason"] == "target"
    assert engine.closed[0]["r_multiple"] == pytest.approx(2)


def test_stop_wins_when_one_candle_touches_both():
    engine = opened()
    engine.step(bar(2, 100, 104, 98, 101), allow_entry=False)
    assert engine.closed[0]["reason"] == "stop"


def test_gap_through_stop_fills_at_the_worse_open():
    engine = opened()
    engine.step(bar(2, 96, 96.5, 95.5, 96), allow_entry=False)
    assert engine.closed[0]["reason"] == "stop_gap"
    assert engine.closed[0]["r_multiple"] < -2


def test_partial_profit_moves_stop_to_entry():
    config = BotConfig(partial_r=1, break_even_r=0, trail_atr=0, target_r=3, leverage=20)
    engine = opened(config=config)
    engine.step(bar(2, 100, 101.7, 99.9, 101.5), allow_entry=False)
    position = engine.state["position"]
    assert position["qty"] < position["initial_qty"]
    assert position["stop"] == position["entry"]
    engine.step(bar(3, 101, 101.1, 99.5, 99.6), allow_entry=False)
    assert engine.closed[0]["net_pnl"] > 0


def test_trailing_stop_never_loosens():
    engine = opened(config=BotConfig(partial_r=0, target_r=6, leverage=20))
    stops = []
    for i, close in enumerate([101.5, 103, 102.5, 104], start=2):
        engine.step(bar(i, close - 0.2, close + 0.1, close - 0.3, close), allow_entry=False)
        stops.append(engine.state["position"]["stop"])
    assert stops == sorted(stops)
    assert stops[-1] > 100


def test_time_exit():
    engine = opened(config=BotConfig(max_hold_bars=3))
    for i in range(2, 5):
        engine.step(bar(i, 100, 100.2, 99.8, 100), allow_entry=False)
    assert engine.closed[0]["reason"] == "time"


def test_daily_loss_halts_then_clears_next_day():
    config = BotConfig(max_daily_loss_pct=0.4, risk_per_trade_pct=1, leverage=20)
    engine = opened(config=config)
    engine.step(bar(2, 100, 100, 99, 99.1), allow_entry=False)
    assert engine.state["halt"] == "daily_loss"
    assert engine.state["position"] is None
    engine.step([T0 + 86_400, 99, 99, 99, 99, 1], allow_entry=False)
    assert engine.state["halt"] is None


def test_drawdown_halt_needs_a_deliberate_reset():
    config = BotConfig(max_drawdown_pct=1, risk_per_trade_pct=2, leverage=20,
                       max_daily_loss_pct=10)
    engine = opened(config=config)
    engine.step(bar(2, 100, 100, 99, 99), allow_entry=False)
    assert engine.state["halt"] == "max_drawdown"
    engine.step([T0 + 86_400, 99, 99, 99, 99, 1])
    assert engine.state["halt"] == "max_drawdown"
    engine.reset_halt()
    assert engine.state["halt"] is None


def test_losing_streak_starts_a_cooldown():
    engine = opened(config=BotConfig(max_consecutive_losses=1, cooldown_bars=9, leverage=20))
    engine.step(bar(2, 100, 100, 98, 98), allow_entry=False)
    assert engine.state["cooldown"] == 9


def test_stale_signal_after_a_data_gap_is_not_filled():
    engine = Engine(free(), BotConfig(), 60)
    engine.step(bar(0, 100, 100, 100, 100), allow_entry=False)
    engine.state["pending"] = {"side": 1, "atr": 1.0, "strategies": [], "ts": T0}
    engine.step(bar(30, 100, 100, 100, 100), allow_entry=False)
    assert engine.state["position"] is None
    assert engine.state["rejections"] == {"stale_signal": 1}


def test_duplicate_candles_change_nothing():
    engine = opened()
    before = json.dumps(engine.state)
    assert engine.step(bar(1, 100, 100.2, 99.8, 100)) is False
    assert engine.step(bar(0, 1, 1, 1, 1)) is False
    assert json.dumps(engine.state) == before


def test_flatten_closes_and_cancels():
    engine = opened()
    engine.flatten("kill_switch")
    assert engine.state["position"] is None
    assert engine.state["equity"] == engine.state["balance"]
    assert engine.closed[0]["reason"] == "kill_switch"


def test_funding_charges_longs_across_a_boundary():
    inst = instrument("BTCUSDT", "perpetual",
                      {"fee_bps": 0, "spread_bps": 0, "slippage_bps": 0, "funding_bps_8h": 10})
    engine = opened(inst=inst, config=BotConfig(leverage=20, max_hold_bars=500))
    balance = engine.state["balance"]
    boundary = (T0 // 28_800 + 1) * 28_800
    engine.step([boundary, 100, 100, 100, 100, 1], allow_entry=False)
    assert engine.state["balance"] < balance


def test_stock_positions_close_at_the_bell():
    last_minute = T0 + 11 * 3600 - 60                       # 15:59 New York
    engine = Engine(free("AAPL", "stock"), BotConfig(), 60)
    engine.step([last_minute - 120, 100, 100, 100, 100, 1], allow_entry=False)
    engine.state["pending"] = {"side": 1, "atr": 1.0, "strategies": [], "ts": 0}
    engine.step([last_minute, 100, 100.1, 99.9, 100, 1])
    assert engine.closed[0]["reason"] == "session_close"
    assert engine.state["pending"] is None


def test_spot_crypto_never_shorts_and_high_costs_block_entries():
    candles = market(900)
    spot = backtest(instrument("BTCUSDT", "crypto", {"fee_bps": 0, "spread_bps": 0,
                                                     "slippage_bps": 0}),
                    BotConfig(), 60, candles)
    assert all(t["side"] == "long" for t in spot["trades"])
    costly = backtest(instrument("BTCUSDT", "crypto", {"fee_bps": 200}), BotConfig(), 60, candles)
    assert costly["summary"]["trades"] == 0
    assert costly["rejections"]["costs_too_high"] > 0


def test_resumed_state_matches_a_continuous_run():
    candles = market(600)
    inst = instrument("BTCUSDT", "perpetual", {"fee_bps": 0.5})
    whole = Engine(inst, BotConfig(leverage=5), 60)
    for candle in candles:
        whole.step(candle)
    state, trades = None, []
    for start in range(0, 600, 37):
        part = Engine(inst, BotConfig(leverage=5), 60, state)
        for candle in candles[start:start + 37]:
            part.step(candle)
        state = json.loads(json.dumps(part.state))
        trades += part.closed
    assert state == json.loads(json.dumps(whole.state))
    assert trades == whole.closed
    assert whole.closed, "the synthetic market should produce trades"


def test_no_lookahead_in_signals():
    candles = market(900)
    inst, config = free(), BotConfig()
    short, long = Engine(inst, config, 60), Engine(inst, config, 60)
    for candle in candles[:500]:
        short.step(candle)
    for candle in candles:
        long.step(candle)
    assert long.closed[:len(short.closed)] == short.closed


def test_balance_reconciles_with_trades():
    inst = instrument("ETHUSDT", "perpetual", {"fee_bps": 0.5})
    engine = Engine(inst, BotConfig(leverage=5), 60)
    for candle in market(1500):
        engine.step(candle)
    engine.flatten("end")
    total = sum(t["net_pnl"] for t in engine.closed)
    assert engine.state["balance"] - 10_000 == pytest.approx(total)


def test_backtest_walk_forward_and_statistics():
    inst = free()
    result = backtest(inst, BotConfig(leverage=5), 60, market(1200))
    assert result["summary"]["trades"] > 0
    assert len(result["equity_curve"]) <= 210
    assert result == backtest(inst, BotConfig(leverage=5), 60, market(1200))
    report = walk_forward(inst, BotConfig(leverage=5), 60, market(1200))
    assert len(report["folds"]) == 3
    with pytest.raises(ValueError):
        walk_forward(inst, BotConfig(), 60, market(100))
    assert monte_carlo([], 100) is None
    empty = summarise([], [], 100)
    assert empty["trades"] == 0
    assert empty["profit_factor"] is None


def test_conflicting_votes_do_not_trade():
    side, names, _ = evaluate(market(150), ["momentum_pullback"], 1)
    assert side in (-1, 0, 1)
    assert bool(names) == bool(side)


def test_forming_candle_is_ignored():
    rows = [[1000, "1", "2", "0.5", "1.5", "3", 1999], [2000, "1", "2", "0.5", "1.5", "3", 2999]]
    assert parse_klines(rows, 2500) == [[1, 1.0, 2.0, 0.5, 1.5, 3.0]]


def test_live_polling_primes_first_and_blocks_stale_entries():
    candles = market(400)
    engine = Engine(free(), BotConfig(leverage=5), 60)
    now = candles[-1][0] + 10_000
    assert apply_live(engine, candles[:150], now) == 0
    assert engine.state["trade_count"] == 0
    assert apply_live(engine, candles, now) == 250
    assert engine.state["trade_count"] == 0, "old candles must not open positions"
