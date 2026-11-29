"""Indicators over plain lists. Each uses only the values supplied, so nothing looks ahead."""

from itertools import pairwise
from math import sqrt


def ema(values: list[float], period: int) -> float:
    alpha = 2 / (period + 1)
    result = values[0]
    for value in values[1:]:
        result += alpha * (value - result)
    return result


def rsi(closes: list[float], period: int = 14) -> float:
    """Wilder's relative strength index."""
    if len(closes) <= period:
        return 50.0
    changes = [b - a for a, b in pairwise(closes)]
    gain = sum(max(c, 0) for c in changes[:period]) / period
    loss = sum(max(-c, 0) for c in changes[:period]) / period
    for change in changes[period:]:
        gain = (gain * (period - 1) + max(change, 0)) / period
        loss = (loss * (period - 1) + max(-change, 0)) / period
    if loss == 0:
        return 100.0 if gain > 0 else 50.0
    return 100 - 100 / (1 + gain / loss)


def atr(highs: list[float], lows: list[float], closes: list[float], period: int = 14) -> float:
    ranges = [max(h - low, abs(h - prev), abs(low - prev))
              for h, low, prev in zip(highs[1:], lows[1:], closes[:-1], strict=False)]
    if not ranges:
        return 0.0
    seed = ranges[:period]
    result = sum(seed) / len(seed)
    for value in ranges[period:]:
        result = (result * (period - 1) + value) / period
    return result


def vwap_band(typical: list[float], volumes: list[float]) -> tuple[float, float]:
    """Volume-weighted mean and standard deviation. Equal weights if there is no volume."""
    weights = volumes if sum(volumes) > 0 else [1.0] * len(typical)
    total = sum(weights)
    mean = sum(p * w for p, w in zip(typical, weights, strict=True)) / total
    variance = sum(w * (p - mean) ** 2 for p, w in zip(typical, weights, strict=True)) / total
    return mean, sqrt(variance)


def efficiency_ratio(closes: list[float], period: int = 20) -> float:
    """Kaufman efficiency: near 1 when trending, near 0 when choppy."""
    window = closes[-(period + 1):]
    path = sum(abs(b - a) for a, b in pairwise(window))
    return abs(window[-1] - window[0]) / path if path else 0.0
