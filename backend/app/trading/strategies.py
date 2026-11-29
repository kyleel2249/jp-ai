"""Scalping signals. Each looks at closed candles only: [ts, open, high, low, close, volume]."""

from dataclasses import dataclass

from app.trading.indicators import atr, efficiency_ratio, ema, rsi, vwap_band

WARMUP = 60
TREND_THRESHOLD = 0.30


@dataclass(frozen=True)
class Features:
    o: float
    h: float
    low: float
    c: float
    volume: float
    prev_low: float
    prev_high: float
    prev_close: float
    ema_fast: float
    ema_mid: float
    ema_slow: float
    rsi: float
    atr: float
    efficiency: float
    vwap: float
    vwap_dev: float
    range_high: float
    range_low: float
    average_volume: float


def features(window: list[list[float]]) -> Features:
    highs = [c[2] for c in window]
    lows = [c[3] for c in window]
    closes = [c[4] for c in window]
    volumes = [c[5] for c in window]
    recent = window[-60:]
    mean, deviation = vwap_band([(c[2] + c[3] + c[4]) / 3 for c in recent],
                                [c[5] for c in recent])
    _, o, h, low, c, volume = window[-1]
    return Features(
        o=o, h=h, low=low, c=c, volume=volume,
        prev_low=lows[-2], prev_high=highs[-2], prev_close=closes[-2],
        ema_fast=ema(closes, 9), ema_mid=ema(closes, 21), ema_slow=ema(closes, 50),
        rsi=rsi(closes), atr=atr(highs, lows, closes), efficiency=efficiency_ratio(closes),
        vwap=mean, vwap_dev=deviation,
        range_high=max(highs[-21:-1]), range_low=min(lows[-21:-1]),
        average_volume=sum(volumes[-21:-1]) / 20,
    )


def momentum_pullback(f: Features) -> int:
    """Trend continuation after a touch of the fast average."""
    if f.efficiency < TREND_THRESHOLD:
        return 0
    if (f.ema_fast > f.ema_mid > f.ema_slow and min(f.low, f.prev_low) <= f.ema_fast
            and f.c > f.ema_fast and f.c > f.o and 45 <= f.rsi <= 72):
        return 1
    if (f.ema_fast < f.ema_mid < f.ema_slow and max(f.h, f.prev_high) >= f.ema_fast
            and f.c < f.ema_fast and f.c < f.o and 28 <= f.rsi <= 55):
        return -1
    return 0


def vwap_reversion(f: Features) -> int:
    """Fade a stretched move in a ranging market once price starts to turn."""
    if f.efficiency >= TREND_THRESHOLD or f.vwap_dev <= 0:
        return 0
    if f.prev_close < f.vwap - 1.8 * f.vwap_dev and f.c > f.o and f.c > f.prev_close and f.rsi < 45:
        return 1
    if f.prev_close > f.vwap + 1.8 * f.vwap_dev and f.c < f.o and f.c < f.prev_close and f.rsi > 55:
        return -1
    return 0


def range_breakout(f: Features) -> int:
    """Close beyond the 20-bar range on expanding range and, where known, volume."""
    expanding = f.h - f.low > 1.1 * f.atr
    busy = f.average_volume <= 0 or f.volume >= 1.4 * f.average_volume
    if not (expanding and busy):
        return 0
    if f.c > f.range_high and f.c > f.o and f.rsi < 80:
        return 1
    if f.c < f.range_low and f.c < f.o and f.rsi > 20:
        return -1
    return 0


def pro_trader_confluence(f: Features) -> int:
    """Slower trend-following confluence profile; closed-candle data only."""
    up = (f.ema_fast > f.ema_mid > f.ema_slow and f.c > f.ema_slow
          and 50 <= f.rsi <= 72 and f.efficiency >= 0.25
          and f.c > f.vwap and f.c > f.o and f.volume >= 1.15 * f.average_volume)
    down = (f.ema_fast < f.ema_mid < f.ema_slow and f.c < f.ema_slow
            and 28 <= f.rsi <= 50 and f.efficiency >= 0.25
            and f.c < f.vwap and f.c < f.o and f.volume >= 1.15 * f.average_volume)
    return 1 if up else -1 if down else 0


def pro_scalper_confluence(f: Features) -> int:
    """Faster micro-trend/pullback or breakout profile; closed-candle data only."""
    near_fast = abs(f.c - f.ema_fast) <= 0.45 * f.atr
    breakout_up = f.c > f.range_high and f.c > f.o and f.volume >= 1.15 * f.average_volume
    breakout_down = f.c < f.range_low and f.c < f.o and f.volume >= 1.15 * f.average_volume
    up = (f.ema_fast > f.ema_mid > f.ema_slow and 50 <= f.rsi <= 72
          and (near_fast or breakout_up) and f.c > f.vwap and f.c > f.o
          and f.efficiency >= 0.25)
    down = (f.ema_fast < f.ema_mid < f.ema_slow and 28 <= f.rsi <= 50
            and (near_fast or breakout_down) and f.c < f.vwap and f.c < f.o
            and f.efficiency >= 0.25)
    return 1 if up else -1 if down else 0


DEFAULT_STRATEGIES = ["momentum_pullback", "vwap_reversion", "range_breakout"]

STRATEGIES = {
    "momentum_pullback": momentum_pullback,
    "vwap_reversion": vwap_reversion,
    "range_breakout": range_breakout,
    "pro_trader_confluence": pro_trader_confluence,
    "pro_scalper_confluence": pro_scalper_confluence,
}


def evaluate(window: list[list[float]], names: list[str], min_votes: int = 1):
    """Return (side, strategy names, features). Conflicting directions mean no trade."""
    f = features(window)
    votes = {name: STRATEGIES[name](f) for name in names}
    longs = [n for n, v in votes.items() if v > 0]
    shorts = [n for n, v in votes.items() if v < 0]
    if len(longs) >= min_votes and not shorts:
        return 1, longs, f
    if len(shorts) >= min_votes and not longs:
        return -1, shorts, f
    return 0, [], f
