"""Instrument definitions, trading hours and currency conversion. Standard library only.

Cost values are conservative defaults for simulation, not any broker's price list.
"""

from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime, time
from zoneinfo import ZoneInfo

ASSET_CLASSES = ("forex", "crypto", "stock", "index", "perpetual")
INTERVALS = {"1m": 60, "3m": 180, "5m": 300, "15m": 900}
USD_LIKE = ("USD", "USDT", "USDC")
_NEW_YORK = ZoneInfo("America/New_York")


@dataclass(frozen=True)
class Instrument:
    symbol: str
    asset_class: str
    qty_step: float
    min_qty: float
    fee_bps: float          # charged on each side
    spread_bps: float       # full bid/ask spread
    slippage_bps: float     # extra adverse movement on market and stop fills
    max_leverage: float
    can_short: bool
    session: str            # "always", "fx" or "us_equity"
    funding_bps_8h: float = 0.0       # positive: longs pay shorts
    maintenance_margin: float = 0.005

    def to_dict(self) -> dict:
        return asdict(self)


_DEFAULTS = {
    "forex": Instrument("", "forex", 1000, 1000, 0.0, 1.0, 0.2, 30, True, "fx"),
    "crypto": Instrument("", "crypto", 0.00001, 0.0001, 10.0, 2.0, 1.0, 1, False, "always"),
    "stock": Instrument("", "stock", 1, 1, 0.5, 3.0, 1.0, 2, True, "us_equity"),
    "index": Instrument("", "index", 0.1, 0.1, 0.0, 1.5, 0.5, 20, True, "us_equity"),
    "perpetual": Instrument("", "perpetual", 0.001, 0.001, 5.0, 1.0, 1.0, 20, True, "always", 1.0),
}

PRESETS = {
    "forex": ["EURUSD", "GBPUSD", "AUDUSD", "USDJPY", "USDCHF", "USDCAD"],
    "crypto": ["BTCUSDT", "ETHUSDT", "SOLUSDT"],
    "stock": ["AAPL", "MSFT", "NVDA", "TSLA"],
    "index": ["US500", "NAS100", "US30"],
    "perpetual": ["BTCUSDT", "ETHUSDT", "SOLUSDT"],
}

_OVERRIDABLE = {"fee_bps", "spread_bps", "slippage_bps", "funding_bps_8h"}


def quote_kind(symbol: str, asset_class: str) -> str:
    """How profit converts to USD: "direct" or "inverse" (USD is the base currency)."""
    if asset_class in ("stock", "index"):
        return "direct"
    if symbol.endswith(USD_LIKE):
        return "direct"
    if asset_class == "forex" and symbol.startswith("USD") and len(symbol) == 6:
        return "inverse"
    raise ValueError("Only USD-quoted and USD-based symbols are supported")


def instrument(symbol: str, asset_class: str, overrides: dict | None = None) -> Instrument:
    if asset_class not in _DEFAULTS:
        raise ValueError(f"Unknown asset class: {asset_class}")
    symbol = symbol.strip().upper()
    if not (1 <= len(symbol) <= 20 and symbol.isalnum()):
        raise ValueError("Symbol must be 1-20 letters or digits")
    if asset_class == "forex" and len(symbol) != 6:
        raise ValueError("Forex symbols have six letters, for example EURUSD")
    quote_kind(symbol, asset_class)
    extra = {k: float(v) for k, v in (overrides or {}).items() if v is not None}
    unknown = set(extra) - _OVERRIDABLE
    if unknown:
        raise ValueError(f"Unsupported cost override: {', '.join(sorted(unknown))}")
    for key, value in extra.items():
        low = -100.0 if key == "funding_bps_8h" else 0.0
        if not low <= value <= 500:
            raise ValueError(f"{key} is out of range")
    return replace(_DEFAULTS[asset_class], symbol=symbol, **extra)


def usd_per_quote(inst: Instrument, price: float) -> float:
    return 1.0 if quote_kind(inst.symbol, inst.asset_class) == "direct" else 1.0 / price


def session_open(inst: Instrument, ts: int) -> bool:
    """Whether the market trades at this UTC epoch second. Exchange holidays are not modelled."""
    if inst.session == "always":
        return True
    moment = datetime.fromtimestamp(ts, UTC)
    if inst.session == "fx":
        day, hour = moment.weekday(), moment.hour
        return not (day == 5 or (day == 4 and hour >= 22) or (day == 6 and hour < 22))
    local = moment.astimezone(_NEW_YORK)
    return local.weekday() < 5 and time(9, 30) <= local.time() < time(16, 0)
