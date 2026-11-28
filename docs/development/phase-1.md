# Phase 1 — foundation

## Implemented in the foundation

- Public GitHub monorepo and project identity.
- Expo / React Native TypeScript Android shell (Expo SDK 58).
- FastAPI service with public health endpoint and fail-closed Firebase verification dependency for protected identity route.
- Local PostgreSQL/pgvector and Redis Compose services.
- Backend and Android validation workflows.
- Cloud Android debug-APK build workflow; output target: `apps/android/android/app/JP-AI.apk`.
- Architecture and security baseline documentation.

## Still requires external setup

- Dedicated Firebase project and enabled Authentication providers.
- Workload identity / application credentials for backend deployment.
- Managed PostgreSQL, Redis, object storage and cloud runtime.
- Provider credentials in a managed secret store.
- Production signing key, production release APK and real-device installation verification.

A debug APK is for installation and development testing. It is not a production release. Do not mark external setup or production readiness complete until configured and tested.
