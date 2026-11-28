# JP AI

**JP AI — Independent Advanced Hybrid Artificial Intelligence Platform**

One intelligent platform. Multiple models. Multiple specialised agents. One unified intelligence system.

JP AI is an independent, Android-first AI ecosystem. It will combine multiple model providers with a model-independent orchestration layer, specialised agents, user-controlled memory, multimodal capabilities and carefully permissioned tools.

## Architecture

- **Android:** React Native, Expo SDK 58 and TypeScript.
- **API:** Python, FastAPI and Pydantic.
- **Identity:** Firebase Authentication, verified by the backend.
- **Data:** PostgreSQL with pgvector; Redis for ephemeral state.
- **Cloud direction:** Cloud Run, Cloud Storage, Cloud Tasks/Pub/Sub, Secret Manager and Firebase Cloud Messaging.
- **Delivery:** GitHub Actions; Android APK built in the cloud and published into the repository.

The platform is hybrid by design: integrate capable hosted and open-weight models first, own the orchestration and agent infrastructure, then develop and evaluate adapted open models over time. Provider credentials remain server-side.

## Repository layout

- `apps/android` — Android-first Expo application and APK output.
- `backend` — API, security and intelligence services.
- `packages/shared-types` — shared API contracts.
- `infrastructure` — local development and cloud foundation.
- `docs` — architecture, security and development guidance.

## Android APK

The cloud workflow builds an installable debug APK and commits it to:

`apps/android/android/app/JP-AI.apk`

Open that file in GitHub and download it to your Android phone. This is a development/debug-signed build, not a production release signing key. A production release requires a separately protected signing key and release process.

## Backend quick start

1. Copy `.env.example` to `.env` and adjust local values.
2. Start dependencies: `docker compose -f infrastructure/docker-compose.yml up -d`.
3. Install: `pip install -e "backend[dev]"`.
4. Run: `uvicorn app.main:app --app-dir backend --reload`.
5. Health check: `http://localhost:8000/health`.

## Android quick start

1. Install Node.js 22.13+.
2. Run `cd apps/android && npm ci`.
3. Run `npx expo start`.

## Security baseline

Never commit API keys, Firebase service-account files, production environment files, user data or cloud credentials. The backend rejects unauthenticated protected API requests; local health endpoints are intentionally public. Consequential agent actions will require explicit authorisation and approval.

## Project status

Phase 1 foundation is under construction. Firebase project provisioning, production cloud resources, provider credentials and a production-signed APK are not claimed as complete. See [Phase 1](docs/development/phase-1.md).
