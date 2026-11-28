# Phase 1 — foundation

## Implemented in the repository
- Public GitHub monorepo and Jopearl AI product identity.
- Expo / React Native TypeScript Android shell (Expo SDK 58).
- FastAPI service with liveness and dependency readiness endpoints.
- Firebase ID-token verification with fail-closed protected identity endpoint.
- Async SQLAlchemy persistence foundation and Alembic schema migration.
- PostgreSQL/pgvector models for profiles, conversations, messages, attachments, memories, agent executions, tool permissions, audit events and idempotency keys.
- Redis connection/readiness foundation and local-only Compose services.
- Request correlation IDs and configurable CORS allowlist.
- Backend, Android and strict zero-billing policy CI workflows.
- Cloud Android release-variant APK workflow with packaged JavaScript bundle verification.
- Jopearl AI web favicon, Android launcher icon and native splash-screen configuration.

## Not implemented yet
- Android sign-up, sign-in, sign-out and password-reset screens.
- Persistent Firebase session and secure ID-token handoff to the API.
- Android conversation history and backend synchronisation.
- Hosted API/database: no provider has been approved or provisioned under the no-card/no-billing policy.
- Model gateway, hosted model integrations, agent runtime, memory retrieval, tools, multimodal workflows and user workspace.
- Production upload signing and physical-device installation verification.

## Free-tier and deployment policy
- Keep Firebase on Spark and use Email/Password only initially. Never enable phone/SMS.
- Never attach Google Cloud billing or provision Cloud Run, Cloud SQL, Memorystore, Secret Manager, Artifact Registry or paid storage.
- Do not apply Terraform. Its executable resource definitions have been removed; CI prevents their reintroduction.
- A free hosting/database service may be added only after official provider terms prove no card requirement, no paid overages or automatic upgrade, explicit retention, safe quota exhaustion and export/backup options.
- Until compliant hosting exists, do not configure an invented API URL or claim remote conversation persistence is live.

## Local development
1. Copy .env.example to .env and adjust local values.
2. Start disposable local dependencies: docker compose -f infrastructure/docker-compose.yml up -d.
3. Install backend dependencies: pip install -e "backend[dev]".
4. Apply schema: alembic -c backend/alembic.ini upgrade head.
5. Run API: uvicorn app.main:app --app-dir backend --reload.
6. Check liveness at http://localhost:8000/health and readiness at http://localhost:8000/ready.

The checked-in Compose database password is disposable local-development-only. The generated Android release APK is test-installable, not a production-signed release.
