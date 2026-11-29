# Phase 1 — foundation

## Implemented in the repository
- Public GitHub monorepo and Jopearl AI product identity.
- Expo / React Native TypeScript Android application shell (Expo SDK 58).
- Branded Firebase Email/Password sign-in and registration screens, password reset and sign-out.
- GitHub APK workflow extracts the Firebase client configuration from the private repository secret at build time; no Firebase JSON or API key is committed.
- FastAPI application foundation with liveness/readiness endpoints, plus a Cloudflare Workers edge API for Firebase-authenticated conversations and paper trading.
- Firebase ID-token verification with fail-closed protected identity and conversation endpoints.
- Refresh-token persistence protected by Android Keystore through Expo SecureStore; short-lived Firebase ID tokens are refreshed before authenticated requests.
- Authenticated Android API client sends Firebase ID tokens as Bearer tokens when an API base URL is configured.
- User-scoped conversation list, create, retrieve, rename, append-message and delete endpoints in FastAPI; equivalent D1-backed endpoints are implemented in the Cloudflare Worker deployment path.
- Local per-user conversation persistence for offline use and retry/idempotent remote sync; Cloudflare Worker/D1 is the selected no-card conversation and trading API path.
- Async SQLAlchemy persistence foundation and Alembic schema migration.
- PostgreSQL/pgvector models for profiles, conversations, messages, attachments, memories, agent executions, tool permissions, audit events and idempotency keys.
- Redis connection/readiness foundation and local-only Compose services.
- Request correlation IDs and configurable CORS allowlist.
- Offline sync with retry and idempotent uploads, conversation search and sharing on Android.
- API idempotency, rate and body limits, cursor pagination, search, audit records and security headers.
- Android logic tests (`npm test`) and backend unit and PostgreSQL integration tests.
- Backend, Android and strict zero-billing policy CI workflows.
- Reproducible npm dependency manifest with a committed lockfile and no unnecessary Firebase Firestore/gRPC SDK dependencies.
- Cloud Android release-variant APK workflow with packaged JavaScript bundle verification.
- Jopearl AI web favicon, Android launcher icon and native splash-screen configuration.

## Remaining before Phase 1 can be declared complete
- Confirm Firebase Console has Email/Password enabled for project `jopearl-ai`; SMS/phone authentication must remain disabled.
- The latest successful APK workflow validated the Firebase config secret and Android app registration; repeat the APK build after the Worker URL is configured.
- Run and pass Android CI, backend CI, infrastructure policy CI, Cloudflare Worker checks and Android APK workflow against the audited commit.
- Inspect the final APK artifact and verify launcher/splash resources, Firebase app configuration and packaged JavaScript bundle.
- Install and test the APK on a physical Android device, including registration, login, password reset, session persistence and logout.
- Complete redeployment and readiness verification after migration 0005, then set `EXPO_PUBLIC_API_BASE_URL` to the verified Worker URL and rebuild the APK. Do not point the app at the Worker until `/ready` returns 200.
- Add verified-email enforcement and a stronger revocation strategy before production use. The current backend baseline verifies Firebase signatures and claims but has revocation checks disabled because no privileged Firebase credentials are configured.
- Configure production upload signing only when a protected signing-key process is available.

## Explicitly outside Phase 1
- AI model gateway, encrypted multi-provider credentials, JP-Alpha specialist orchestration, web-search routing for supported GPT-6 models, persistent user-managed memory and token usage are implemented in the Cloudflare Worker. Inference remains disabled by default until the encryption secret and AI_ENABLED flag are configured.
- Advanced computer use, MCP, vector file search, audio/video/image attachment pipelines and fine-tuning remain later-phase integrations.

## Free-tier and deployment policy
- Keep Firebase on Spark and use Email/Password only initially. Never enable phone/SMS.
- Never attach Google Cloud billing or provision Cloud Run, Cloud SQL, Memorystore, Secret Manager, Artifact Registry or paid storage.
- Do not apply Terraform. Its executable resource definitions have been removed; CI prevents their reintroduction.
- A free hosting/database service may be added only after official provider terms prove no card requirement, no paid overages or automatic upgrade, explicit retention, safe quota exhaustion and export/backup options.
- Cloudflare Workers Free with D1/KV is selected for the conversation and paper-trading edge API. Configure the Android API URL only after the latest deployment reports `/health` and `/ready` as successful; AI inference remains a separate Phase 2 service.
- GitHub Actions workflows must not create paid cloud resources or enable billing.

## Local development
1. Copy .env.example to .env and adjust local values.
2. Start disposable local dependencies: docker compose -f infrastructure/docker-compose.yml up -d.
3. Install backend dependencies: pip install -e "backend[dev]".
4. Apply schema: alembic -c backend/alembic.ini upgrade head.
5. Run API: uvicorn app.main:app --app-dir backend --reload.
6. Check liveness at http://localhost:8000/health and readiness at http://localhost:8000/ready.
7. For Android auth locally, supply the `EXPO_PUBLIC_FIREBASE_*` client configuration in the build environment; these are Firebase client settings, not server credentials.

The checked-in Compose database password is disposable local-development-only. The generated Android release APK is test-installable, not a production-signed release. Firebase Console Email/Password enablement and physical-device authentication tests still require user-side verification.
