import math

from app.trading.config import BotConfig
from app.trading.strategies import (
    DEFAULT_STRATEGIES,
    STRATEGIES,
    features,
    pro_scalper_confluence,
    pro_trader_confluence,
)


def sample_candles(count=100):
    rows = []
    price = 100.0
    for i in range(count):
        opening = price
        price = max(1.0, price + 0.05 + 0.16 * math.sin(i / 2))
        high, low = max(opening, price) + 0.1, min(opening, price) - 0.1
        rows.append([1_767_607_200 + i * 60, opening, high, low, price, 100 + i])
    return rows


def test_pro_profiles_are_registered_and_selectable():
    assert "pro_trader_confluence" in STRATEGIES
    assert "pro_scalper_confluence" in STRATEGIES
    assert DEFAULT_STRATEGIES == ["momentum_pullback", "vwap_reversion", "range_breakout"]
    assert BotConfig.from_dict({"strategies": ["pro_trader_confluence"]}).strategies == [
        "pro_trader_confluence"
    ]
    assert BotConfig.from_dict({"strategies": ["pro_scalper_confluence"]}).strategies == [
        "pro_scalper_confluence"
    ]


def test_pro_strategy_signals_are_deterministic_and_bounded():
    f = features(sample_candles())
    trader = pro_trader_confluence(f)
    scalper = pro_scalper_confluence(f)
    assert trader in {-1, 0, 1}
    assert scalper in {-1, 0, 1}
    assert trader == pro_trader_confluence(f)
    assert scalper == pro_scalper_confluence(f)
