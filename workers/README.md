# Jopearl AI — Cloudflare Workers migration

This directory is the first infrastructure slice for the free-tier, event-driven Cloudflare deployment.

## Current scope (foundation only)
- HTTPS Worker routes: `/health`, `/ready`, `/api/v1/auth/me`.
- Firebase ID-token verification using Google's public Secure Token JWK set (RS256).
- D1 schema migration for durable event intake, audit records and request limits.
- Authenticated, bounded event intake at `POST /api/v1/trading/events`.
- Per-user request limiting and request-body limits.
- No scheduled polling and no live-order capability.

**Safety boundary:** this migration does not yet port the existing Python deterministic trading engine. Event intake returns `processed: 0`; it does not create, simulate, or execute trades. Do not connect this endpoint to live broker credentials. The existing Python engine's risk controls must be ported and parity-tested before enabling paper execution. Live trading remains disabled.

## Deploy from Android
1. Open the repository in GitHub and create a Cloudflare account (Workers Free).
2. In Cloudflare Dashboard, create a D1 database named `jopearl-ai`.
3. Copy its database ID into `workers/wrangler.toml`.
4. Set the Worker variable `FIREBASE_PROJECT_ID` to the Firebase **project ID**. This is not `com.jpai.platform`.
5. From Worker Settings, configure secrets only for credentials that are actually needed. No Firebase service-account private key is required for ID-token verification.
6. In Cloudflare's dashboard or a GitHub Actions workflow, apply the D1 migration and deploy the Worker.
7. Set the Android app API base URL to the deployed `https://<worker>.<subdomain>.workers.dev` URL after the Worker is live.

For command-line deployment, install dependencies in this directory and run:
```sh
npm install
npx wrangler d1 create jopearl-ai
# Update database_id in wrangler.toml with the returned ID
npx wrangler secret put FIREBASE_PROJECT_ID
npm run db:remote
npm run deploy
```

The Firebase project ID is a non-secret identifier; use a Worker variable rather than a private credential. If setting it with `wrangler secret`, the Worker binding remains readable as `env.FIREBASE_PROJECT_ID`, but dashboard variable configuration is simpler.

## Routes
- `GET /health`: process-level health.
- `GET /ready`: D1 connectivity check.
- `GET /api/v1/auth/me`: verified Firebase identity.
- `POST /api/v1/trading/events`: authenticated durable event intake (not a trading executor).

## Limits
The Worker uses D1-backed request counters, but this simple first-pass limiter is per user and should be replaced with Cloudflare Rate Limiting or a stronger atomic policy before high-volume production use. Workers Free has CPU/request quotas; this design is event-driven and does not keep a process running continuously.

## Paper engine safety gate

The TypeScript paper engine is deterministic and invoked only by authenticated candle-batch requests. It does not poll market feeds and there is no Cron trigger. The first candle batch must be sent with `warmup: true` (up to 150 closed candles); warm-up only primes indicators and cannot open trades. Execution requests are accepted only after at least 60 candles are loaded.

Paper execution is disabled by default through `PAPER_TRADING_ENABLED = "false"` in `wrangler.toml`. Do not change this to `"true"` until the D1 migrations, authenticated API checks, engine regression tests, and operational kill-switch checks have all been reviewed. The stop and kill endpoints remain available regardless of this gate. There is no live-order endpoint or broker execution code.
