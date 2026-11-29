import math

import pytest

from app.trading.pro_indicators import analyze


def candles(count=100, direction=1):
    rows = []
    price = 100.0
    for i in range(count):
        previous = price
        price = max(1.0, price + direction * 0.12 + 0.03 * math.sin(i / 3))
        high, low = max(previous, price) + 0.08, min(previous, price) - 0.08
        rows.append([1_767_607_200 + i * 60, previous, high, low, price, 100 + i])
    return rows


def test_pro_indicator_report_is_complete_and_deterministic():
    data = candles()
    first = analyze(data)
    assert first == analyze(data)
    assert first["pro_trader"]["signal"] in {"buy", "sell", "wait"}
    assert first["pro_scalper"]["signal"] in {"buy", "sell", "wait"}
    assert first["pro_trader"]["score"] in range(101)
    assert first["levels"]["support_20"] <= first["levels"]["resistance_20"]
    assert first["risk"]["risk_per_trade_pct"] == 0.5
    assert first["warnings"]


def test_pro_indicator_signal_does_not_use_future_candles():
    data = candles(120)
    short = analyze(data[:100])
    extended = analyze(data[:100] + data[100:])
    assert short["as_of"] == data[99][0]
    assert extended["as_of"] == data[-1][0]
    assert short["price"] != extended["price"]


def test_pro_indicators_require_sufficient_closed_candles():
    with pytest.raises(ValueError, match="At least 60"):
        analyze(candles(59))


@pytest.mark.parametrize("risk", [0, -1, 2.1, float("inf")])
def test_pro_indicator_risk_is_bounded(risk):
    with pytest.raises(ValueError):
        analyze(candles(), risk)
