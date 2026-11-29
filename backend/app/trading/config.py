"""Validated bot configuration. Limits cap how aggressive any bot can be."""

from dataclasses import asdict, dataclass, field, fields
from math import isfinite

from app.trading.strategies import DEFAULT_STRATEGIES, STRATEGIES

# field: (lowest, highest)
LIMITS = {
    "starting_balance": (100, 100_000_000),
    "risk_per_trade_pct": (0.05, 2.0),
    "max_daily_loss_pct": (0.2, 10.0),
    "max_drawdown_pct": (1.0, 30.0),
    "max_trades_per_day": (1, 200),
    "max_consecutive_losses": (1, 20),
    "cooldown_bars": (0, 500),
    "leverage": (1, 30),
    "max_cost_to_risk": (0.02, 0.6),
    "stop_atr": (0.5, 6.0),
    "target_r": (0.5, 6.0),
    "break_even_r": (0.0, 5.0),
    "trail_atr": (0.0, 6.0),
    "partial_r": (0.0, 5.0),
    "partial_fraction": (0.1, 0.9),
    "max_hold_bars": (1, 500),
    "min_votes": (1, 3),
}
_WHOLE = {"max_trades_per_day", "max_consecutive_losses", "cooldown_bars", "max_hold_bars",
          "min_votes"}


@dataclass(frozen=True)
class BotConfig:
    starting_balance: float = 10_000
    risk_per_trade_pct: float = 0.5
    max_daily_loss_pct: float = 2.0
    max_drawdown_pct: float = 8.0
    max_trades_per_day: int = 30
    max_consecutive_losses: int = 4
    cooldown_bars: int = 20
    leverage: float = 1
    max_cost_to_risk: float = 0.25
    stop_atr: float = 1.5
    target_r: float = 1.6
    break_even_r: float = 0.8     # 0 disables
    trail_atr: float = 1.2        # 0 disables; active after break-even
    partial_r: float = 1.0        # 0 disables partial profit
    partial_fraction: float = 0.5
    max_hold_bars: int = 30
    min_votes: int = 1
    strategies: list[str] = field(default_factory=lambda: list(DEFAULT_STRATEGIES))

    def __post_init__(self) -> None:
        for name, (low, high) in LIMITS.items():
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, int | float):
                raise ValueError(f"{name} must be a number")  # noqa: TRY004 - one error type
            if not (isfinite(value) and low <= value <= high):
                raise ValueError(f"{name} must be between {low} and {high}")
            if name in _WHOLE and value != int(value):
                raise ValueError(f"{name} must be a whole number")
        if not self.strategies or set(self.strategies) - set(STRATEGIES):
            raise ValueError(f"strategies must be chosen from: {', '.join(STRATEGIES)}")
        if self.min_votes > len(set(self.strategies)):
            raise ValueError("min_votes exceeds the number of strategies")

    @classmethod
    def from_dict(cls, data: dict | None) -> "BotConfig":
        data = data or {}
        unknown = set(data) - {f.name for f in fields(cls)}
        if unknown:
            raise ValueError(f"Unknown setting: {', '.join(sorted(unknown))}")
        return cls(**data)

    def to_dict(self) -> dict:
        return asdict(self)
