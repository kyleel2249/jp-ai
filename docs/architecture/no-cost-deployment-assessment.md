# No-cost deployment assessment — November 2026

## Decision

The current FastAPI backend must not be switched on until an HTTPS application host and durable PostgreSQL database are connected. Do not use Cloud Run, Cloud SQL or any Google Cloud service that requires a billing-enabled project under the strict $0 rule.

The repository includes a Render Blueprint (`render.yaml`) for the FastAPI Docker service. A Neon Free PostgreSQL project has now been provisioned for Jopearl AI:

- **Application host:** Render Free Web Service, using the existing Python/FastAPI Dockerfile. The container applies Alembic migrations before starting the API.
- **Database:** Neon Free PostgreSQL project `jopearl-ai` in Frankfurt (`aws-eu-central-1`), project ID `jolly-dew-77682781`, database `jopearl_ai`, role `jpai_app`. The default branch is ready; application migrations have not yet run.
- **Region alignment:** Render Blueprint now targets Frankfurt too, keeping API and database in the same region.
- **Vault key:** Render generates `AI_CREDENTIAL_ENCRYPTION_KEY` as a 256-bit Base64 secret during Blueprint creation; do not replace it after credentials have been stored.
- **Provider secrets:** Render environment-variable/secret settings (not APK, GitHub source, Expo public variables or chat).
- **Android:** GitHub Actions repository variable `EXPO_PUBLIC_API_BASE_URL`, set only after HTTPS readiness checks pass.

This topology is a $0-compatible evaluation/staging arrangement, **not production-grade hosting**. Render explicitly says its free instances are for testing/hobby projects and not production. Free web services sleep after 15 minutes of inactivity and take about one minute to wake. Free Render Postgres expires after 30 days, so it must not be used for Jopearl AI's durable data. Use Neon for PostgreSQL instead. Render may suspend free services for unusually high outbound traffic; provider API calls and database traffic must be monitored. See official Render limits: https://render.com/docs/free.

Neon Free is $0/month and provides PostgreSQL with capped compute, storage and egress. Compute scales to zero after 5 minutes of inactivity; quota exhaustion suspends compute until reset rather than charging free-plan overages. Current documented limits are 100 CU-hours and 1 GB storage per project, with 5 GB public network transfer. Verify the live plan in the account before relying on it: https://neon.com/docs/introduction/plans and https://neon.com/docs/introduction/limits.

Supabase Free is an alternative unified PostgreSQL + Edge Functions platform. It includes 500 MB database, 500,000 Edge Function invocations and pauses projects after a week of inactivity. However, its free Edge Function wall-clock limit is 150 seconds; JP-Alpha's deepest multi-provider runs can exceed this. A Supabase migration would require a durable job/polling design and porting the Python FastAPI routes to Deno/TypeScript. It is not a drop-in host for the current FastAPI container. References: https://supabase.com/pricing, https://supabase.com/docs/guides/functions/limits, https://supabase.com/docs/guides/platform/free-project-pausing.

Cloudflare Workers Free includes 100,000 requests/day but only 10 ms CPU time per request. It is a possible future TypeScript gateway, not a drop-in runtime for the current Python/SQLAlchemy FastAPI service. Reference: https://developers.cloudflare.com/workers/platform/limits/.

## Required backend environment

Configure these only in the hosting provider's private environment/secrets panel:

- `APP_ENV=production`
- `FIREBASE_PROJECT_ID=jopearl-ai`
- `DATABASE_URL` — Neon pooled PostgreSQL URL with TLS
- `AI_CREDENTIAL_ENCRYPTION_KEY` — URL-safe Base64 encoding of exactly 32 cryptographically random bytes
- `AI_ENABLED=false` initially
- `AI_API_KEY` — optional server-owned provider key; never in the Android build
- `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL` — exact provider/model configuration
- `CORS_ORIGINS` — explicit allowed origins only; no wildcard

Run database migrations before setting AI_ENABLED. First add a provider key through the authenticated Jopearl AI credential vault (which encrypts each user's key using the configured AES-256-GCM key). Only after a provider key is successfully saved and a real provider request succeeds should the operator set `AI_ENABLED=true`.

The backend now rejects `AI_ENABLED=true` when the encryption key is missing, malformed or not exactly 32 decoded bytes. Keep the encryption key stable and back it up securely; changing it without re-encrypting existing records makes stored credentials unreadable.

## Android endpoint and rebuild

1. The Neon Free PostgreSQL project is already provisioned in Frankfurt. Retrieve its pooled connection string from Neon and add it as Render's private `DATABASE_URL` environment variable. Do not share the connection string in chat or commit it.
2. Connect the Render account and create a Blueprint deployment from this repository's `render.yaml`. Confirm the Frankfurt region and Free plan. Render generates the encryption key. Do not add a payment method or select a paid plan.
3. Confirm the backend returns `GET /health` over HTTPS and `GET /ready` returns ready with PostgreSQL connected. The container runs Alembic migrations before API startup.
4. Test Firebase ID-token verification, per-user conversation ownership and provider-key encryption.
5. Add a provider key in Jopearl AI's authenticated Provider settings. Keep `AI_ENABLED=false` until that key is stored and a real provider request is validated; then switch `AI_ENABLED=true` in Render's private Environment settings.
6. Add repository variable `EXPO_PUBLIC_API_BASE_URL` in GitHub → Settings → Secrets and variables → Actions → Variables. Its value is the HTTPS API origin (for example, `https://your-service.example.com`, without a trailing API path).
7. Re-run **Build Android APK** via Actions → workflow → Run workflow, or push an Android app change.
8. Install the artifact on the physical Android phone and verify sign-in, chat persistence, provider status, JP-Alpha Fast/Balanced/Deep modes and failure behavior.

The GitHub repository integration used for this development session cannot create Actions secrets or repository variables. It cannot set `DATABASE_URL`, `AI_CREDENTIAL_ENCRYPTION_KEY`, provider secrets or `EXPO_PUBLIC_API_BASE_URL` on the user's behalf. Do not paste any secret into a chat or commit it to Git.

## Hard $0 controls

- Do not add a payment method or upgrade plan.
- Do not select paid compute, paid database plans, paid storage or usage-based plans.
- Do not enable auto-upgrade or paid overages.
- If a quota is reached, allow service to fail closed until the free quota resets.
- Free-tier service can pause, sleep, restart, or lose availability; it is not an uptime guarantee.
- AI provider APIs have their own pricing and free quotas. A $0 hosting stack does not guarantee $0 model inference. Use provider free quotas only and enforce app-side usage limits.


## Always-on trading requirement (separate paid topology)

A sleeping free web service is not acceptable for automated trading. Render Free services spin down after 15 minutes without inbound traffic, can restart at any time, and are explicitly not intended for production: https://render.com/docs/free. Paid Render compute does not spin down: https://render.com/docs/faq.

An optional paid Blueprint is provided at `render.always-on.yaml`. It separates the HTTPS API from a dedicated background trading worker. Both run in Frankfurt beside Neon, use the same pooled database connection, and have a 0.5 CPU / 512 MB always-on instance. Render's current published price for this plan is $7 per service per month, so the baseline compute estimate is **$14/month**, before any usage-based bandwidth or AI-provider charges: https://render.com/pricing and https://render.com/docs/compute-plans. The worker waits for the API's Alembic schema migration before polling durable bot records. The free `render.yaml` deliberately keeps its in-process worker disabled.

This optional paid topology must not be applied without the user's explicit recurring-cost approval. It improves availability but does not provide exchange-grade uptime, zero interruption during deploys, guaranteed order execution, or a substitute for broker/exchange-side protective orders. Do not connect real-money execution until a separate live-trading threat model, broker adapter, reconciliation loop, failover, and independent kill switch have been reviewed and tested.
