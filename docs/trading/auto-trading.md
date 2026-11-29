# Auto trading (paper)

**Status: simulated trading only.** The code has no broker or exchange order connection and cannot
place a real order. Nothing here shows that any strategy is profitable.

## What it does

- Markets: forex, spot crypto, stocks, indices and perpetual futures. Account currency is USD
  (USDT and USDC are treated as USD). Forex crosses such as EURGBP are not supported.
- Intervals: 1m, 3m, 5m, 15m, evaluated on closed candles.
- Strategies: momentum pullback, VWAP reversion, range breakout; optional agreement of two or three.
  Opposite signals cancel.
- Fills: next candle open, with spread, slippage and fees. If one candle touches stop and target,
  the stop is assumed first. Gaps through a stop fill at the open.
- Exits: stop, target, partial profit, break-even, trailing stop, time limit, session close.
- Risk: size from risk per trade including costs, leverage caps, liquidation check, daily loss halt,
  drawdown halt with manual reset, trade-count limit, losing-streak cooldown, stale-signal and
  high-cost filters, emergency stop.
- Testing: backtest, walk-forward validation, Monte Carlo resampling.

Cost values are generic defaults. Set `cost_overrides` (`fee_bps`, `spread_bps`, `slippage_bps`,
`funding_bps_8h`) to match your venue. With 0.1% spot crypto fees many 1-minute setups are skipped
as too expensive; this is intended.

## Market data

| Market | Source |
|---|---|
| Crypto, perpetuals | Binance public candles, fetched by the server worker |
| Forex, stocks, indices | You send candles to `POST /api/v1/trading/bots/{id}/candles` |

Binance may refuse requests from some regions. Check `last_error` on a running bot after deployment.

## Server setup

1. Run `alembic -c backend/alembic.ini upgrade head` (the container does this on start).
2. Set `TRADING_WORKER_ENABLED=true` to process automatic-data bots.
3. Set the repository variable `EXPO_PUBLIC_API_BASE_URL` to the HTTPS server and rebuild the APK.

A bot runs only while the server runs. Free hosting that sleeps when idle pauses bots, so stops
are not evaluated during sleep. This is acceptable for paper trading only.

## API (`/api/v1/trading`, sign-in required)

`GET options`, `GET|POST bots`, `GET|DELETE bots/{id}`, `GET bots/{id}/trades`,
`POST bots/{id}/start|stop|candles`, `POST kill`, `POST backtest`.

Candle format: `[open_time_seconds, open, high, low, close, volume]`.

## Known limits

- Exchange holidays, early closes, order-book depth, partial fills and latency are not modelled.
- The funding rate is a fixed setting, not the exchange's live rate.
- Liquidation is only a pre-trade check using a flat maintenance margin.
- After a restart or outage, missed candles manage open positions but do not open new ones.

## Before any live trading

Choose a broker or exchange and confirm it is legal for you to use. Then add a server-side adapter
with encrypted keys that cannot withdraw funds, exchange-side stop orders, order reconciliation and
a testnet period, and run paper trading long enough to judge results on unseen data.
