# Jopearl AI — Cloudflare Workers paper-trading backend

This is the free-tier, on-demand Cloudflare Workers backend. It is event-driven: the Worker runs only when the Android client submits a request. There are no Cron triggers, continuous polling loops, paid services, live broker adapters, or live-order endpoints.

## Implemented backend

- HTTPS health and readiness routes: `GET /health`, `GET /ready`.
- Firebase ID-token verification using Google's public Secure Token JWK set (RS256); no Firebase service-account private key is needed.
- Authenticated per-user paper bot management: create, list, inspect, start, stop, delete, and global kill switch.
- Deterministic TypeScript candle-by-candle paper engine ported from `backend/app/trading`.
- Supported instruments: forex, crypto, stocks, indices and perpetual futures; supported intervals: 1m, 3m, 5m and 15m.
- Existing strategy profiles: Momentum Pullback, VWAP Reversion, Range Breakout, Pro Trader Confluence and Pro Scalper Confluence.
- Durable D1 bot state, closed-trade ledger, idempotent candle batches and optimistic concurrency/mutation-token protection.
- Owner-scoped reads/writes, per-user request limiting, request-size limits, strict input validation and safe error responses.
- D1 migrations are applied in CI against a local database before the tests run.

## Engine behaviour and safety rules

- Signals use closed candles only; an order fills at the next candle's open.
- When a candle touches both stop and target, the stop is assumed to occur first.
- Stop gaps fill at the worse open; spread, slippage, fees, quantity steps and notional/leverage caps are modelled.
- Risk limits include per-trade risk, daily loss, max drawdown, max trades/day, consecutive-loss cooldown and max holding bars.
- Partial closes, break-even, trailing stops, perpetual funding and market-session closes are supported.
- Duplicate/out-of-order candles are ignored by the engine; stale pending signals after large data gaps are rejected.
- Restored JSON state is validated before use; D1 state writes use revision compare-and-swap plus a unique mutation token so concurrent requests cannot append trades for a state update they did not win.
- Initial history must be submitted as a candle batch with `warmup: true` (up to 150 closed candles per request). Warm-up never creates trades. At least 60 candles must be loaded before normal execution batches are accepted.
- Every execution batch requires a stable `batch_id` (8–128 characters). Repeating the same batch ID and payload returns the stored response; reusing it with different candles is rejected.

## Paper execution is locked by default

`PAPER_TRADING_ENABLED = "false"` is set in `wrangler.toml`. While false, bot creation and inspection are available, but start and candle-execution requests return HTTP 503. Stop and global kill-switch endpoints remain available even while the gate is closed.

**Do not enable this flag until the Cloudflare D1 database is provisioned, all migrations are applied remotely, Firebase authentication is configured, the Android client is integrated with the new API, and the complete safety checklist has been reviewed.** Live trading is not implemented and must remain unavailable.

## API routes

All routes under `/api/v1` require a valid Firebase ID token in `Authorization: Bearer <token>`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/v1/auth/me` | Verified Firebase identity |
| GET | `/api/v1/trading/options` | Supported markets, strategies and execution-gate status |
| GET | `/api/v1/trading/bots` | List the signed-in user's bots |
| POST | `/api/v1/trading/bots` | Create a stopped paper bot |
| GET | `/api/v1/trading/bots/:id` | Read an owned bot |
| POST | `/api/v1/trading/bots/:id/start` | Start (only when safety gate is enabled) |
| POST | `/api/v1/trading/bots/:id/stop` | Stop and flatten an open position |
| DELETE | `/api/v1/trading/bots/:id` | Delete a stopped bot |
| POST | `/api/v1/trading/bots/:id/candles` | Warm up or process a closed-candle batch |
| GET | `/api/v1/trading/bots/:id/trades` | Read the bot's closed-trade ledger |
| POST | `/api/v1/trading/kill` | Stop all owned bots and flatten positions |

For bot creation, send `name`, `symbol`, `asset_class`, optional `interval`, `config` and `cost_overrides`. Use an `Idempotency-Key` header when retrying creation. For candle requests, send `batch_id`, `candles` and, only for historical priming, `warmup: true`.

## Cloudflare setup (Android-friendly)

1. Create a Cloudflare Workers Free account.
2. Create a D1 database named `jopearl-ai`.
3. Copy its database ID into `workers/wrangler.toml` in place of the placeholder.
4. Configure the Worker variable `FIREBASE_PROJECT_ID` with the Firebase **project ID** (not the Android package ID `com.jpai.platform`).
5. Keep `PAPER_TRADING_ENABLED` set to `false`.
6. Apply migrations `0001`, `0002` and `0003` to the remote D1 database, then deploy the Worker.
7. Check `/health` and `/ready`. Readiness stays 503 until all required tables exist.
8. Only after the Android app is integrated and the safety review is complete should the paper-execution gate be considered for enabling.

No Cloudflare account, database ID, Firebase project ID, or deployment credentials have been supplied in this work session, so this code has **not** been deployed and no public API URL is active.

## CI checks

The Cloudflare Worker workflow performs:
1. Node 22 dependency installation.
2. Local application of all D1 migrations.
3. Wrangler type generation and TypeScript type checking.
4. Node's built-in test suite covering engine risk controls, state resumption/integrity, sessions, trade accounting, authenticated ownership, warm-up gating, batch idempotency, concurrent-write isolation and kill-switch behaviour.
