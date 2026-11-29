# Phase 1 — foundation

## Implemented in the repository
- Public GitHub monorepo and Jopearl AI product identity.
- Expo / React Native TypeScript Android application shell (Expo SDK 58).
- Branded Firebase Email/Password sign-in and registration screens, password reset and sign-out.
- GitHub APK workflow extracts the Firebase client configuration from the private repository secret at build time; no Firebase JSON or API key is committed.
- FastAPI service with liveness and dependency readiness endpoints.
- Firebase ID-token verification with fail-closed protected identity and conversation endpoints.
- Refresh-token persistence protected by Android Keystore through Expo SecureStore; short-lived Firebase ID tokens are refreshed before authenticated requests.
- Authenticated Android API client sends Firebase ID tokens as Bearer tokens when an API base URL is configured.
- User-scoped conversation list, create, retrieve, rename, append-message and delete endpoints.
- Local per-user conversation persistence for offline use; remote sync is optional until a compliant API host is selected.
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
- Confirm the repository secret `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON` (or the documented Base64 alternative) is present and the APK workflow validates it.
- Run and pass the updated Android CI, backend CI, infrastructure policy CI, npm lockfile refresh and Android APK workflow on the latest PR commit.
- Inspect the final APK artifact and verify launcher/splash resources, Firebase app configuration and packaged JavaScript bundle.
- Install and test the APK on a physical Android device, including registration, login, password reset, session persistence and logout.
- Select and verify a no-card/no-billing API host and database before configuring `EXPO_PUBLIC_API_BASE_URL`. No hosted API/database is currently provisioned, so remote conversation synchronisation is not yet live.
- Add verified-email enforcement and a stronger revocation strategy before production use. The current backend baseline verifies Firebase signatures and claims but has revocation checks disabled because no privileged Firebase credentials are configured.
- Configure production upload signing only when a protected signing-key process is available.

## Explicitly outside Phase 1
- Model gateway, hosted model integrations, agent runtime, memory retrieval, tools, multimodal workflows and advanced user workspace.
- These are Phase 2+ capabilities. The Phase 1 chat screen stores user messages but does not generate AI responses.

## Free-tier and deployment policy
- Keep Firebase on Spark and use Email/Password only initially. Never enable phone/SMS.
- Never attach Google Cloud billing or provision Cloud Run, Cloud SQL, Memorystore, Secret Manager, Artifact Registry or paid storage.
- Do not apply Terraform. Its executable resource definitions have been removed; CI prevents their reintroduction.
- A free hosting/database service may be added only after official provider terms prove no card requirement, no paid overages or automatic upgrade, explicit retention, safe quota exhaustion and export/backup options.
- Until compliant hosting exists, do not configure an invented API URL or claim remote conversation persistence is live.
- GitHub Actions workflows must not create paid cloud resources or enable billing.

## Local development
1. Copy .env.example to .env and adjust local values.
2. Start disposable local dependencies: docker compose -f infrastructure/docker-compose.yml up -d.
3. Install backend dependencies: pip install -e "backend[dev]".
4. Apply schema: alembic -c backend/alembic.ini upgrade head.
5. Run API: uvicorn app.main:app --app-dir backend --reload.
6. Check liveness at http://localhost:8000/health and readiness at http://localhost:8000/ready.
7. For Android auth locally, supply the `EXPO_PUBLIC_FIREBASE_*` client configuration in the build environment; these are Firebase client settings, not server credentials.

The checked-in Compose database password is disposable local-development-only. The generated Android release APK is test-installable, not a production-signed release.
