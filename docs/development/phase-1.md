# Phase 1 — foundation

## Implemented in the repository
- Public GitHub monorepo and Jopearl AI product identity.
- Expo / React Native TypeScript Android shell (Expo SDK 58).
- FastAPI service with liveness and dependency readiness endpoints.
- Firebase ID-token verification with fail-closed protected identity endpoint.
- Async SQLAlchemy persistence foundation and Alembic migration.
- PostgreSQL/pgvector schema for user profiles, conversations, messages, attachments, memories, agent executions, tool permissions, audit events and idempotency keys.
- Redis connection/readiness foundation and persistent local Compose services.
- Request correlation IDs and configurable, explicit CORS allowlist.
- Backend and Android validation workflows.
- Cloud Android debug-APK build workflow; downloadable APK is a GitHub Actions artifact.

## External setup still required
- Create a dedicated Firebase project and enable chosen Authentication providers.
- Configure backend workload identity / application credentials.
- Deploy managed PostgreSQL with pgvector, Redis, object storage and API runtime.
- Add provider credentials to a managed secret store.
- Configure production signing key and release process.
- Install and verify the debug APK on a physical Android device.

## Operational notes
- Run migrations from the repository root with `alembic -c backend/alembic.ini upgrade head` after setting `DATABASE_URL`.
- Local dependencies: `docker compose -f infrastructure/docker-compose.yml up -d`.
- The sample database password is disposable local-development-only.
- `/health` is liveness; `/ready` fails closed if the database is unavailable or configured Redis cannot be reached.
- Debug APK is not a production-signed release. External setup and production readiness are not marked complete until configured and tested.
