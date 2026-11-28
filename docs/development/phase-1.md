# Phase 1 — foundation

## In this foundation
- Monorepo layout and project identity.
- Expo/React Native TypeScript Android shell.
- FastAPI service with public health endpoint and fail-closed Firebase verification dependency for protected identity route.
- Local PostgreSQL/pgvector and Redis Compose services.
- Backend and Android GitHub Actions checks.
- Architecture and security baseline documentation.

## Still requires external setup
- Dedicated Firebase project and enabled Authentication providers.
- Workload identity / application credentials for backend deployment.
- Managed PostgreSQL, Redis, object storage and cloud runtime.
- Provider credentials in a managed secret store.
- Cloud Android build and install verification.

Do not mark external setup or production readiness complete until configured and tested.
