"""Backtesting, walk-forward validation and resampling statistics."""

import random
from math import sqrt

from app.trading.config import BotConfig
from app.trading.engine import Engine
from app.trading.markets import Instrument
from app.trading.strategies import WARMUP

MIN_MEANINGFUL_TRADES = 30


def summarise(trades: list[dict], equity: list[float], starting: float) -> dict:
    wins = [t["net_pnl"] for t in trades if t["net_pnl"] > 0]
    losses = [-t["net_pnl"] for t in trades if t["net_pnl"] <= 0]
    peak, drawdown = starting, 0.0
    for value in equity:
        peak = max(peak, value)
        drawdown = max(drawdown, (1 - value / peak) * 100)
    returns = [t["r_multiple"] for t in trades]
    count = len(returns)
    mean = sum(returns) / count if count else 0.0
    spread = sqrt(sum((r - mean) ** 2 for r in returns) / (count - 1)) if count > 1 else 0.0
    final = equity[-1] if equity else starting
    return {
        "trades": count,
        "win_rate_pct": 100 * len(wins) / count if count else 0.0,
        "net_pnl": final - starting,
        "return_pct": (final / starting - 1) * 100,
        "profit_factor": sum(wins) / sum(losses) if sum(losses) > 0 else None,
        "expectancy_r": mean,
        "trade_sharpe": mean / spread if spread else None,
        "max_drawdown_pct": drawdown,
        "enough_trades": count >= MIN_MEANINGFUL_TRADES,
    }


def monte_carlo(trades: list[dict], starting: float, runs: int = 500, seed: int = 7) -> dict | None:
    """Resample trade results to show how much the outcome depends on ordering and luck."""
    results = [t["net_pnl"] for t in trades]
    if len(results) < 5:
        return None
    rng = random.Random(seed)
    finals, drawdowns = [], []
    for _ in range(runs):
        value = peak = starting
        worst = 0.0
        for pnl in rng.choices(results, k=len(results)):
            value += pnl
            peak = max(peak, value)
            worst = max(worst, (1 - value / peak) * 100)
        finals.append(value - starting)
        drawdowns.append(worst)
    finals.sort()
    drawdowns.sort()
    return {
        "runs": runs,
        "loss_probability_pct": 100 * sum(f < 0 for f in finals) / runs,
        "net_pnl_p5": finals[int(runs * 0.05)],
        "net_pnl_median": finals[runs // 2],
        "max_drawdown_pct_p95": drawdowns[int(runs * 0.95)],
    }


def backtest(inst: Instrument, config: BotConfig, interval: int, candles: list,
             history: list | None = None, simulate: bool = True) -> dict:
    engine = Engine(inst, config, interval)
    engine.warm_up(history or [])
    equity = []
    for candle in candles:
        if engine.step(candle):
            equity.append(engine.state["equity"])
    engine.flatten("end_of_test")
    if equity:
        equity[-1] = engine.state["equity"]
    stride = max(1, len(equity) // 200)
    result = {
        "summary": summarise(engine.closed, equity, config.starting_balance),
        "fees_paid": engine.state["fees_paid"],
        "halt": engine.state["halt"],
        "rejections": engine.state["rejections"],
        "trades": engine.closed[-100:],
        "equity_curve": equity[::stride],
        "warning": "Simulated results. Past performance does not predict future results.",
    }
    if simulate:
        result["monte_carlo"] = monte_carlo(engine.closed, config.starting_balance)
    return result


def walk_forward(inst: Instrument, config: BotConfig, interval: int, candles: list,
                 folds: int = 3) -> dict:
    """Choose stop and target on each training block, then score only the following block."""
    block = len(candles) // (folds + 1)
    if block < WARMUP * 2:
        raise ValueError(f"Walk-forward needs at least {WARMUP * 2 * (folds + 1)} candles")
    grid = [(stop, target) for stop in (1.0, 1.5, 2.2) for target in (1.2, 1.6, 2.4)]
    results = []
    for index in range(folds):
        train = candles[index * block:(index + 1) * block]
        test = candles[(index + 1) * block:(index + 2) * block]

        def score(choice, data=train):
            trial = BotConfig.from_dict({**config.to_dict(), "stop_atr": choice[0],
                                         "target_r": choice[1]})
            summary = backtest(inst, trial, interval, data, simulate=False)["summary"]
            # Penalise drawdown and ignore settings that barely trade.
            if summary["trades"] < 5:
                return float("-inf")
            return summary["return_pct"] - 0.5 * summary["max_drawdown_pct"]

        scores = {choice: score(choice) for choice in grid}
        best = max(grid, key=scores.__getitem__)
        if scores[best] == float("-inf"):
            best = (config.stop_atr, config.target_r)
        chosen = BotConfig.from_dict({**config.to_dict(), "stop_atr": best[0],
                                      "target_r": best[1]})
        outcome = backtest(inst, chosen, interval, test, history=train, simulate=False)
        results.append({"fold": index + 1, "stop_atr": best[0], "target_r": best[1],
                        "out_of_sample": outcome["summary"]})
    returns = [r["out_of_sample"]["return_pct"] for r in results]
    return {
        "folds": results,
        "average_out_of_sample_return_pct": sum(returns) / len(returns),
        "profitable_folds": sum(r > 0 for r in returns),
        "warning": "Simulated results. Past performance does not predict future results.",
    }
