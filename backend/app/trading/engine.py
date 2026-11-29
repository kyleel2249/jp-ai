"""Deterministic candle-by-candle paper execution.

Signals come from a closed candle and fill at the next candle's open. When one candle
touches both the stop and a profit level, the stop is assumed to come first. The whole
state is a JSON-serialisable dict, so a bot can be stored and resumed exactly.
"""

from math import floor, isfinite

from app.trading.config import BotConfig
from app.trading.markets import Instrument, session_open, usd_per_quote
from app.trading.strategies import WARMUP, evaluate

WINDOW = 150
FUNDING_PERIOD = 8 * 3600
MAX_GAP_BARS = 3


def parse_candle(raw) -> list[float]:
    """Validate [ts, open, high, low, close, volume]."""
    if len(raw) != 6:
        raise ValueError("A candle needs ts, open, high, low, close and volume")
    ts, o, h, low, c, volume = (float(v) for v in raw)
    if not all(isfinite(v) for v in (ts, o, h, low, c, volume)):
        raise ValueError("Candle values must be finite")
    if min(o, h, low, c) <= 0 or volume < 0 or ts <= 0:
        raise ValueError("Candle prices must be positive")
    if h < max(o, c, low) or low > min(o, c):
        raise ValueError("Candle high/low do not contain open/close")
    return [int(ts), o, h, low, c, volume]


def new_state(config: BotConfig) -> dict:
    balance = float(config.starting_balance)
    return {
        "balance": balance, "equity": balance, "peak_equity": balance,
        "day": None, "day_start_equity": balance, "trades_today": 0,
        "consecutive_losses": 0, "cooldown": 0, "halt": None,
        "candles": [], "pending": None, "position": None,
        "fees_paid": 0.0, "trade_count": 0, "rejections": {},
    }


class Engine:
    def __init__(self, inst: Instrument, config: BotConfig, interval: int,
                 state: dict | None = None) -> None:
        self.inst = inst
        self.config = config
        self.interval = interval
        self.state = state or new_state(config)
        self.closed: list[dict] = []

    @property
    def leverage(self) -> float:
        return min(self.config.leverage, self.inst.max_leverage)

    @property
    def last_ts(self) -> int:
        candles = self.state["candles"]
        return candles[-1][0] if candles else 0

    def _reject(self, reason: str) -> None:
        counts = self.state["rejections"]
        counts[reason] = counts.get(reason, 0) + 1

    def _fill(self, reference: float, direction: int, slip: bool) -> float:
        """Adverse price for a buy (+1) or sell (-1)."""
        bps = self.inst.spread_bps / 2 + (self.inst.slippage_bps if slip else 0)
        return reference * (1 + direction * bps / 10_000)

    def _fee(self, price: float, qty: float) -> float:
        return price * qty * usd_per_quote(self.inst, price) * self.inst.fee_bps / 10_000

    def _unrealised(self, price: float) -> float:
        p = self.state["position"]
        if not p:
            return 0.0
        exit_price = self._fill(price, -p["side"], False)
        return (exit_price - p["entry"]) * p["side"] * p["qty"] * usd_per_quote(self.inst, price)

    def _round_qty(self, qty: float) -> float:
        step = self.inst.qty_step
        return round(floor(qty / step + 1e-9) * step, 8)

    def _close(self, price: float, ts: int, reason: str, qty: float | None = None,
               slip: bool = True) -> None:
        s, p = self.state, self.state["position"]
        if not p:
            return
        qty = p["qty"] if qty is None else qty
        fill = self._fill(price, -p["side"], slip)
        gross = (fill - p["entry"]) * p["side"] * qty * usd_per_quote(self.inst, fill)
        fee = self._fee(fill, qty)
        s["balance"] += gross - fee
        s["fees_paid"] += fee
        p["realised"] += gross - fee
        p["qty"] = round(p["qty"] - qty, 8)
        p["exit_value"] += fill * qty
        if p["qty"] > 0:
            return
        net = p["realised"]
        trade = {
            "side": "long" if p["side"] > 0 else "short", "qty": p["initial_qty"],
            "entry": p["entry"], "exit": p["exit_value"] / p["initial_qty"],
            "opened_at": p["opened_at"], "closed_at": ts, "net_pnl": net,
            "r_multiple": net / p["risk_usd"], "reason": reason, "strategies": p["strategies"],
            "bars": p["bars"],
        }
        self.closed.append(trade)
        s["position"] = None
        s["trade_count"] += 1
        if net < 0:
            s["consecutive_losses"] += 1
            if s["consecutive_losses"] >= self.config.max_consecutive_losses:
                s["cooldown"] = self.config.cooldown_bars
                s["consecutive_losses"] = 0
        else:
            s["consecutive_losses"] = 0

    def _open(self, order: dict, candle: list[float]) -> None:
        s, cfg = self.state, self.config
        ts, price = candle[0], candle[1]
        side, distance = order["side"], order["atr"] * cfg.stop_atr
        entry = self._fill(price, side, True)
        stop = entry - side * distance
        if stop <= 0:
            return self._reject("invalid_stop")
        stop_fill = self._fill(stop, -side, True)
        rate = usd_per_quote(self.inst, stop_fill)
        # Loss per unit at the stop includes spread, slippage and both fees.
        unit_loss = (abs(entry - stop_fill) * rate + self._fee(entry, 1) + self._fee(stop_fill, 1))
        risk_budget = s["equity"] * cfg.risk_per_trade_pct / 100
        notional_per_unit = entry * usd_per_quote(self.inst, entry)
        qty = self._round_qty(min(risk_budget / unit_loss,
                                  s["equity"] * self.leverage / notional_per_unit))
        if qty < self.inst.min_qty:
            return self._reject("size_below_minimum")
        if self.inst.asset_class == "perpetual":
            liquidation = entry * (1 - side * (1 / self.leverage - self.inst.maintenance_margin))
            if (side > 0 and stop <= liquidation) or (side < 0 and stop >= liquidation):
                return self._reject("stop_beyond_liquidation")
        fee = self._fee(entry, qty)
        s["balance"] -= fee
        s["fees_paid"] += fee
        s["trades_today"] += 1
        s["position"] = {
            "side": side, "qty": qty, "initial_qty": qty, "entry": entry, "stop": stop,
            "distance": distance, "target": entry + side * distance * cfg.target_r,
            "risk_usd": unit_loss * qty, "realised": -fee, "exit_value": 0.0,
            "opened_at": ts, "bars": 0, "partial_done": False, "strategies": order["strategies"],
        }

    def _funding(self, previous_ts: int, candle: list[float]) -> None:
        p = self.state["position"]
        if not (p and self.inst.funding_bps_8h and previous_ts):
            return
        periods = candle[0] // FUNDING_PERIOD - previous_ts // FUNDING_PERIOD
        if periods > 0 and p["opened_at"] < candle[0]:
            cost = (p["side"] * candle[1] * p["qty"] * self.inst.funding_bps_8h / 10_000) * periods
            self.state["balance"] -= cost
            p["realised"] -= cost

    def _manage(self, candle: list[float]) -> None:
        cfg = self.config
        p = self.state["position"]
        if not p:
            return
        ts, o, h, low, c, _ = candle
        side = p["side"]
        p["bars"] += 1
        adverse, favourable = (low, h) if side > 0 else (h, low)
        if (o - p["stop"]) * side <= 0:                       # gapped through the stop
            return self._close(o, ts, "stop_gap")
        if (adverse - p["stop"]) * side <= 0:
            return self._close(p["stop"], ts, "stop")
        if cfg.partial_r and not p["partial_done"] and cfg.partial_r < cfg.target_r:
            level = p["entry"] + side * p["distance"] * cfg.partial_r
            part = self._round_qty(p["initial_qty"] * cfg.partial_fraction)
            if (favourable - level) * side >= 0 and self.inst.min_qty <= part < p["qty"]:
                self._close(level, ts, "partial", qty=part, slip=False)
                p["partial_done"] = True
                if (p["entry"] - p["stop"]) * side > 0:
                    p["stop"] = p["entry"]
        if (favourable - p["target"]) * side >= 0:
            return self._close(p["target"], ts, "target", slip=False)
        if p["bars"] >= cfg.max_hold_bars:
            return self._close(c, ts, "time")
        # Stop adjustments use this close and take effect from the next candle.
        progress = (c - p["entry"]) * side / p["distance"]
        if cfg.break_even_r and progress >= cfg.break_even_r:
            cost = p["entry"] * (self.inst.spread_bps + 2 * self.inst.fee_bps) / 10_000
            candidate = p["entry"] + side * cost
            if (c - candidate) * side > 0 and (candidate - p["stop"]) * side > 0:
                p["stop"] = candidate
            if cfg.trail_atr:
                trail = c - side * p["distance"] / cfg.stop_atr * cfg.trail_atr
                if (trail - p["stop"]) * side > 0:
                    p["stop"] = trail

    def _check_limits(self, ts: int, price: float) -> None:
        s, cfg = self.state, self.config
        s["equity"] = s["balance"] + self._unrealised(price)
        s["peak_equity"] = max(s["peak_equity"], s["equity"])
        drawdown = (1 - s["equity"] / s["peak_equity"]) * 100
        daily = (1 - s["equity"] / s["day_start_equity"]) * 100
        reason = ("max_drawdown" if drawdown >= cfg.max_drawdown_pct
                  else "daily_loss" if daily >= cfg.max_daily_loss_pct else None)
        if reason and s["halt"] != "max_drawdown":
            s["halt"] = reason
            s["pending"] = None
            self._close(price, ts, reason)
            s["equity"] = s["balance"]

    def _signal(self, candle: list[float]) -> None:
        s, cfg = self.state, self.config
        if s["position"] or s["halt"] or len(s["candles"]) < WARMUP:
            return
        if s["cooldown"] > 0:
            s["cooldown"] -= 1
            return
        if s["trades_today"] >= cfg.max_trades_per_day:
            return
        # The order fills on the next candle, which must also be inside the session.
        if not session_open(self.inst, candle[0] + self.interval):
            return
        side, names, f = evaluate(s["candles"], cfg.strategies, int(cfg.min_votes))
        if not side or f.atr <= 0:
            return
        if side < 0 and not self.inst.can_short:
            return self._reject("short_not_allowed")
        round_trip_bps = (self.inst.spread_bps + 2 * self.inst.slippage_bps
                          + 2 * self.inst.fee_bps)
        if candle[4] * round_trip_bps / 10_000 > cfg.max_cost_to_risk * f.atr * cfg.stop_atr:
            return self._reject("costs_too_high")
        s["pending"] = {"side": side, "atr": f.atr, "strategies": names, "ts": candle[0]}

    def step(self, raw, allow_entry: bool = True) -> bool:
        """Process one closed candle. Returns False for a duplicate or out-of-order candle."""
        candle = parse_candle(raw)
        s, ts = self.state, candle[0]
        previous = self.last_ts
        if ts <= previous:
            return False
        day = ts // 86_400
        if s["day"] != day:
            s["day"], s["trades_today"] = day, 0
            s["day_start_equity"] = s["equity"]
            if s["halt"] == "daily_loss":
                s["halt"] = None
        order, s["pending"] = s["pending"], None
        is_open = session_open(self.inst, ts)
        if order:
            if not is_open or ts - previous > self.interval * MAX_GAP_BARS:
                self._reject("stale_signal")
            elif not s["halt"]:
                self._open(order, candle)
        self._funding(previous, candle)
        self._manage(candle)
        # Positions are not carried through a market close.
        if s["position"] and not session_open(self.inst, ts + self.interval):
            self._close(candle[4], ts, "session_close")
        self._check_limits(ts, candle[4])
        s["candles"] = (s["candles"] + [candle])[-WINDOW:]
        if allow_entry and is_open:
            self._signal(candle)
        return True

    def warm_up(self, candles: list) -> None:
        """Load history for the indicators without trading on it."""
        for raw in candles:
            candle = parse_candle(raw)
            if candle[0] > self.last_ts:
                self.state["candles"] = (self.state["candles"] + [candle])[-WINDOW:]

    def flatten(self, reason: str) -> None:
        """Cancel any pending order and close the position at the last known price."""
        s = self.state
        s["pending"] = None
        if s["position"] and s["candles"]:
            last = s["candles"][-1]
            self._close(last[4], last[0], reason)
        s["equity"] = s["balance"]

    def reset_halt(self) -> None:
        """Deliberate user action: restart drawdown tracking from the current equity."""
        s = self.state
        s["halt"] = None
        s["peak_equity"] = s["day_start_equity"] = s["equity"]
        s["consecutive_losses"] = s["cooldown"] = 0


def apply_live(engine: Engine, candles: list, now: int) -> int:
    """Process polled candles. Only a fresh candle may create a new entry."""
    if not engine.last_ts:
        # First run: history primes the indicators and is never traded.
        engine.warm_up(candles)
        return 0
    processed = 0
    for candle in candles:
        fresh = now - (candle[0] + engine.interval) <= engine.interval
        processed += engine.step(candle, allow_entry=fresh)
    return processed
