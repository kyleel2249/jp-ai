"""Explainable Pro Trader and Pro Scalper analysis from closed OHLCV candles.

These are original deterministic signal profiles, not reproductions of third-party
indicators. No look-ahead: the latest supplied candle must already be closed.
"""
from __future__ import annotations

from app.trading.strategies import features

MIN_CANDLES = 60


def _direction(value: int) -> str:
    return "buy" if value > 0 else "sell" if value < 0 else "neutral"


def _score(parts: list[tuple[bool, int]]) -> int:
    possible = sum(weight for _, weight in parts)
    earned = sum(weight for passed, weight in parts if passed)
    return round(100 * earned / possible) if possible else 0


def analyze(candles: list[list[float]], risk_pct: float = 0.5) -> dict:
    """Return two signal profiles, context, levels and risk-aware invalidation.

    Inputs are validated by the API candle parser. Only the last 60 closed candles
    are used for the fast analysis; the 20-bar range excludes the current candle.
    """
    if len(candles) < MIN_CANDLES:
        raise ValueError(f"At least {MIN_CANDLES} closed candles are required")
    if not 0 < risk_pct <= 2:
        raise ValueError("risk_pct must be greater than 0 and at most 2")

    f = features(candles[-60:])
    close = f.c
    if f.atr <= 0:
        raise ValueError("ATR is zero; this market has no usable price range")

    trend_up = f.ema_fast > f.ema_mid > f.ema_slow and close > f.ema_slow
    trend_down = f.ema_fast < f.ema_mid < f.ema_slow and close < f.ema_slow
    momentum_up = 50 <= f.rsi <= 72
    momentum_down = 28 <= f.rsi <= 50
    volume_expansion = f.average_volume <= 0 or f.volume >= 1.15 * f.average_volume
    bullish_candle = close > f.o and close > f.prev_close
    bearish_candle = close < f.o and close < f.prev_close
    trend_quality = f.efficiency >= 0.25
    volatility_pct = 100 * f.atr / close
    volatility = "high" if volatility_pct >= 1.5 else "low" if volatility_pct <= 0.15 else "normal"

    trader_buy = _score([
        (trend_up, 30), (momentum_up, 20), (trend_quality, 15),
        (close > f.vwap, 15), (volume_expansion, 10), (bullish_candle, 10),
    ])
    trader_sell = _score([
        (trend_down, 30), (momentum_down, 20), (trend_quality, 15),
        (close < f.vwap, 15), (volume_expansion, 10), (bearish_candle, 10),
    ])
    trader_side = 1 if trader_buy >= 65 and trader_buy > trader_sell else (
        -1 if trader_sell >= 65 and trader_sell > trader_buy else 0
    )

    near_fast = abs(close - f.ema_fast) <= 0.45 * f.atr
    breakout_up = close > f.range_high and bullish_candle and volume_expansion
    breakout_down = close < f.range_low and bearish_candle and volume_expansion
    scalper_buy = _score([
        (trend_up, 25), (momentum_up, 20), (near_fast or breakout_up, 20),
        (close > f.vwap, 15), (bullish_candle, 10), (trend_quality, 10),
    ])
    scalper_sell = _score([
        (trend_down, 25), (momentum_down, 20), (near_fast or breakout_down, 20),
        (close < f.vwap, 15), (bearish_candle, 10), (trend_quality, 10),
    ])
    scalper_side = 1 if scalper_buy >= 60 and scalper_buy > scalper_sell else (
        -1 if scalper_sell >= 60 and scalper_sell > scalper_buy else 0
    )

    support = min(c[3] for c in candles[-20:])
    resistance = max(c[2] for c in candles[-20:])
    stop_distance = 1.5 * f.atr
    def plan(side: int, score: int) -> dict:
        if not side:
            return {"signal": "wait", "score": score, "entry": None, "stop_loss": None,
                    "take_profit_1": None, "take_profit_2": None, "risk_reward_2": None}
        entry = close
        stop = entry - side * stop_distance
        target1 = entry + side * stop_distance
        target2 = entry + side * stop_distance * 2
        return {"signal": _direction(side), "score": score, "entry": round(entry, 10),
                "stop_loss": round(stop, 10), "take_profit_1": round(target1, 10),
                "take_profit_2": round(target2, 10), "risk_reward_2": 2.0}

    reasons = []
    if not trend_quality:
        reasons.append("Low directional efficiency: market may be choppy")
    if volatility == "high":
        reasons.append("Elevated ATR: reduce exposure and expect wider swings")
    if volatility == "low":
        reasons.append("Low ATR: movement may not cover costs")
    if close >= resistance - 0.15 * f.atr:
        reasons.append("Price is near the recent resistance zone")
    if close <= support + 0.15 * f.atr:
        reasons.append("Price is near the recent support zone")
    if not reasons:
        reasons.append("No major volatility or range warning detected")

    return {
        "as_of": int(candles[-1][0]), "price": round(close, 10),
        "trend": "bullish" if trend_up else "bearish" if trend_down else "mixed",
        "trend_quality": round(f.efficiency, 3),
        "momentum": {"rsi_14": round(f.rsi, 2), "state": "bullish" if f.rsi > 55 else "bearish" if f.rsi < 45 else "neutral"},
        "volatility": {"state": volatility, "atr_14": round(f.atr, 10), "atr_pct": round(volatility_pct, 3)},
        "moving_averages": {"ema_9": round(f.ema_fast, 10), "ema_21": round(f.ema_mid, 10), "ema_50": round(f.ema_slow, 10)},
        "vwap": round(f.vwap, 10),
        "levels": {"support_20": round(support, 10), "resistance_20": round(resistance, 10)},
        "pro_trader": plan(trader_side, max(trader_buy, trader_sell)),
        "pro_scalper": plan(scalper_side, max(scalper_buy, scalper_sell)),
        "risk": {"risk_per_trade_pct": risk_pct, "stop_distance_atr": 1.5,
                 "note": "Illustrative levels only; execution costs, spread, slippage and broker rules are not included."},
        "warnings": reasons + ["Signals use closed candles only and do not guarantee outcomes.",
                               "Wait for confirmation; never treat a score as a probability of profit."],
    }
