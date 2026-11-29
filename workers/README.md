# Jopearl AI — Cloudflare Workers paper-trading backend

This is the free-tier, on-demand Cloudflare Workers backend. The Worker runs only when the Android client submits an authenticated request. There are no Cron triggers, continuous polling loops, paid services, live broker adapters or live-order endpoints.

## Implemented backend
- Firebase-authenticated, per-user conversation CRUD and message sync backed by D1, with owner-scoped reads/writes, cursor pagination, audit events and idempotent create/message operations.

- HTTPS health/readiness routes and Firebase ID-token verification using Google's public Secure Token JWK set (RS256). No Firebase service-account private key is needed.
- Per-user paper bot management: create, list, inspect, start, stop, delete and global kill switch.
- Deterministic TypeScript paper engine ported from `backend/app/trading`.
- Explainable Pro Trader and Pro Scalper indicator analysis, multi-timeframe confirmation, historical backtesting, deterministic Monte Carlo resampling and a compact three-setting walk-forward test.
- Free public Binance spot/futures market data fetched on demand for analysis/backtests.
- Android-side Binance candle collection for crypto and perpetuals. While the Auto Trading screen is open, the phone sends newly closed candles to the Worker; no Cloudflare process polls the market.
- Durable D1 bot state, closed-trade ledger, idempotent candle batches, revision compare-and-swap and mutation-token protection against concurrent stale writes.
- Firebase owner-scoped access, request limits, body limits, strict input validation, restored-state validation and safety halts.
- Five D1 migrations; local migrations are applied in CI before tests and remote migrations are applied by the deploy workflow.

## Engine behaviour and safety rules

- Signals use closed candles only; an order fills at the next candle's open.
- If one candle touches both stop and target, stop is assumed first. Stop gaps fill at the worse open.
- Spread, slippage, fees, quantity steps, risk-based sizing, leverage/notional caps and perpetual funding are modelled.
- Risk limits include per-trade risk, daily loss, maximum drawdown, max trades/day, consecutive-loss cooldown and max holding bars.
- Partial exits, break-even, trailing stops and market-session closes are supported.
- Duplicate/out-of-order candles are ignored; stale pending signals are rejected.
- If the phone misses more than three expected candles while a position is open, the engine flattens at the first recovered candle open and sets a `data_gap` halt. A user must review the gap and explicitly reset before restarting.
- Persisted engine state is validated before resuming. D1 state changes use a revision compare-and-swap plus a unique mutation token, preventing a losing concurrent request from writing trades or a batch record.
- Initial history must be submitted with `warmup: true` (up to 150 closed candles). Warm-up cannot open trades. At least 60 candles are required before execution.
- Normal execution batches are limited to 100 candles. Each requires a stable `batch_id`; repeating the same ID/payload returns the stored result, while reusing it with different candles is rejected.
- Backtests use at most 600 candles. Walk-forward uses three chronological folds and a compact candidate grid to fit the free Worker execution budget.

## Paper execution is locked by default

`PAPER_TRADING_ENABLED = "false"` is set in `wrangler.toml`. While false, bot setup, historical analysis and backtests are available, but start and candle-execution requests return HTTP 503. Stop and global kill-switch routes remain available even while the gate is closed.

**Do not enable this flag until the remote D1 migrations, Firebase authentication, Android API base URL, phone market feed, and safety review are all verified.** Live trading is not implemented and must remain unavailable.

## API routes

All routes under `/api/v1` require a valid Firebase ID token in `Authorization: Bearer <token>`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/v1/auth/me` | Verified Firebase identity |
| GET | `/api/v1/conversations` | List owned conversations with cursor pagination |
| POST | `/api/v1/conversations` | Create an owned conversation (idempotent) |
| GET | `/api/v1/conversations/:id` | Retrieve an owned conversation and messages |
| POST | `/api/v1/conversations/:id/messages` | Append a user message (idempotent; clients cannot write assistant messages) |
| PATCH | `/api/v1/conversations/:id` | Rename an owned conversation |
| DELETE | `/api/v1/conversations/:id` | Delete an owned conversation and cascade messages |
| GET | `/api/v1/trading/options` | Supported markets, strategies and safety-gate status |
| GET | `/api/v1/trading/bots` | List the signed-in user's bots |
| POST | `/api/v1/trading/bots` | Create a stopped paper bot |
| GET | `/api/v1/trading/bots/:id` | Read an owned bot |
| POST | `/api/v1/trading/bots/:id/start` | Start (only when safety gate is enabled) |
| POST | `/api/v1/trading/bots/:id/stop` | Stop and flatten an open position |
| DELETE | `/api/v1/trading/bots/:id` | Delete a stopped bot |
| POST | `/api/v1/trading/bots/:id/candles` | Warm up or process a closed-candle batch |
| GET | `/api/v1/trading/bots/:id/trades` | Read the bot's closed-trade ledger |
| POST | `/api/v1/trading/kill` | Stop all owned bots and flatten positions |
| POST | `/api/v1/trading/backtest` | Historical backtest or walk-forward test |
| POST | `/api/v1/trading/indicators/analyze` | Pro Trader/Scalper and multi-timeframe analysis |

## Android phone feed limitation

The phone uses public Binance endpoints without an API key and pushes closed candles only while the Auto Trading screen is active. Android may suspend network work when the app is backgrounded, the screen is locked, the phone is offline or battery optimization intervenes. This design is event-driven and free, but it does **not** guarantee unattended 24/7 scalping. If candle gaps exceed three bars while a position is open, the engine flattens and halts for manual review. Forex, stock and index live feeds are not enabled in this mobile feed implementation.

## Cloudflare setup (Android-friendly)

1. Create a Cloudflare Workers Free account, a D1 database named `jopearl-ai`, and the KV namespace binding described above.
2. Keep `FIREBASE_PROJECT_ID = "jopearl-ai"` (Firebase project ID; not Android package ID `com.jpai.platform`).
3. Keep `PAPER_TRADING_ENABLED = "false"`.
4. In GitHub Actions, add secret `CLOUDFLARE_API_TOKEN` and variable or secret `CLOUDFLARE_ACCOUNT_ID`. The deploy workflow discovers the D1 UUID by exact database name; no D1 UUID variable is required.
5. Create a Cloudflare API token with Workers Scripts Edit and D1 Edit permissions for the correct account.
6. Run **Deploy Jopearl AI Cloudflare Worker**. It applies migrations `0001`–`0004`, deploys, and verifies `/health` and `/ready` with a descriptive User-Agent.
7. Only after `/ready` returns 200, set GitHub Actions variable `EXPO_PUBLIC_API_BASE_URL` to the exact HTTPS Worker URL and run **Build Android APK**.
8. The Worker supports authenticated conversations and paper trading; it does not host the separate FastAPI AI gateway. Keep AI generation unconfigured until that service is deployed.
9. Keep paper execution locked until the Android integration and safety review are complete.

The initial Cloudflare Worker deployment succeeded, but its health verifier was blocked by the default Python User-Agent on workers.dev. The verifier now sends a descriptive User-Agent; redeploy and verify readiness after migration 0004.

## CI checks

The Worker workflow performs Node 22 dependency installation, local application of all D1 migrations, Wrangler type generation, TypeScript validation and Node tests covering engine risk controls, state integrity/resumption, market sessions, backtesting, indicators, Firebase token verification, owner isolation, warm-up, batch idempotency, concurrent writes and kill-switch behaviour.

The Android workflow performs dependency audit, Expo compatibility check, TypeScript validation, logic tests, Android bundle export and release APK build.


## Order-book and order-flow analysis (advisory)
- Authenticated `GET /api/v1/orderbook/analyze?symbol=BTCUSDT` fetches public Binance USD-M futures depth, aggregate trades and closed 1m/5m/15m candles on demand.
- Computes top-20-level bid/ask notional imbalance, unusually large displayed liquidity walls, aggressor-side volume delta, absorption proxy, directional rejection proxy and multi-timeframe EMA trend alignment.
- Authenticated `GET /api/v1/orderbook/latest?symbol=BTCUSDT` returns the user's last cached snapshot from the configured KV namespace.
- For crypto spot and perpetual paper bots, when `ORDERBOOK_ENABLED=true`, the latest live order-flow snapshot must agree with the existing closed-candle strategy direction before a new pending entry can be created. Missing/unqualified/conflicting order flow blocks the new entry; existing positions remain managed by the deterministic risk engine. FX, stock and index bots retain their existing candle-only path because this free Binance feed does not provide their venue order books.
- Standalone analysis is advisory only. It does not place orders. Any qualified paper entry still passes the deterministic PaperEngine sizing, cost, stop, daily-loss and drawdown gates. Absorption/rejection are explicitly heuristic and displayed walls can be cancelled/spoofed.
- KV namespace binding: `KV_BINDING`. The namespace ID is provisioned separately in Cloudflare and must exist in the same account as the Worker.


## JP-Alpha model gateway
JP-Alpha is the application-level multi-agent orchestrator, not a separately trained foundation model. The Cloudflare Worker exposes authenticated AI, JP-Alpha, agent and memory endpoints. It supports multiple per-user provider credentials encrypted at rest with AES-256-GCM, persistent user-managed memory, provider failover, token usage, bounded specialist delegation, consensus routing across configured engines, and OpenAI Responses API web search for supported GPT-6 models.

The cost-sensitive default preset is Groq (`openai/gpt-oss-20b`). OpenAI defaults to `gpt-6.2-sol`; users can select `gpt-6.2-astra` for premium reasoning. GPT-6.2 Astra API usage is paid; ChatGPT Free access does not provide free API tokens.

AI remains disabled by default. Activation sequence: (1) generate a unique 32-byte random AES key and Base64-encode it (for example, `openssl rand -base64 32` in Termux); (2) add it as GitHub Actions secret `AI_CREDENTIAL_ENCRYPTION_KEY`; (3) keep GitHub Actions variable `AI_ENABLED=false` for the first deployment and run the Cloudflare deployment workflow; (4) set GitHub Actions variable `EXPO_PUBLIC_API_BASE_URL` to the verified Worker URL and build an APK with `EXPO_PUBLIC_AI_API_ENABLED=false`; (5) open AI provider connections in the app and add a provider key (Groq is the cost-sensitive default; OpenAI GPT-6.2 Astra is paid); (6) set GitHub Actions variable `AI_ENABLED=true` and redeploy; (7) set `EXPO_PUBLIC_AI_API_ENABLED=true` and rebuild the APK to enable model responses. Provider and memory settings are visible as soon as the API URL is configured, even while inference is disabled. The deployment workflow uploads the secret without printing it and applies migration 0005.

Not yet implemented: arbitrary computer use, MCP, file-search vector stores, audio/video input, image attachments and fine-tuning. JP-Alpha specialists are role prompts executed by a bounded orchestrator, not separately trained models. Keep paper trading locked.
