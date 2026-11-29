# Phase 2 — Intelligence foundation

## Implemented in this milestone

- Server-side OpenAI-compatible Chat Completions gateway. Provider keys are read only from backend environment variables; AI is disabled by default.
- Authenticated provider status and generation endpoints under `/api/v1/ai`.
- Generation uses persisted, user-owned conversation history and writes assistant messages to PostgreSQL with model and token-usage metadata.
- Bounded per-user AI request throttling, bounded input/output, timeouts and sanitized provider errors.
- Specialist agent registry and authenticated dispatch for general, research, writing, coding, analysis and planning tasks.
- Multi-agent orchestrator that selects two specialists, runs their analyses in sequence, synthesizes a final answer, and records the run.
- Durable agent execution records with succeeded/failed state and usage metadata.
- User-owned memory create/list/delete API under `/api/v1/memory`. Memory is private to the authenticated Firebase UID and user deletions are supported.
- Android chat submits saved user messages to the gateway when a backend URL is configured and displays returned assistant messages.

## Configure a model provider

Set these variables on a trusted backend runtime only:

```dotenv
AI_ENABLED=true
AI_PROVIDER=groq
AI_API_KEY=<secret>
AI_BASE_URL=https://api.groq.com/openai/v1
AI_MODEL=openai/gpt-oss-20b
AI_MAX_OUTPUT_TOKENS=1200
AI_REQUESTS_PER_MINUTE=5
```

The default preset targets Groq's OpenAI-compatible endpoint and a model listed on its Free Plan rate-limit page. Groq documents the base URL and model-specific free-plan limits; those limits are organization-wide and may change. See https://console.groq.com/docs/openai and https://console.groq.com/docs/rate-limits. Create a Groq account and key yourself, verify that the Free plan is available, and add the key only to a trusted backend runtime. Do not put a provider key in GitHub source, Expo public variables, Android resources, or the APK.

**Cost policy:** the gateway remains disabled by default. Do not enable paid Developer usage, attach a payment method, or upgrade. If the provider requires a payment method or offers only paid usage to your account, leave `AI_ENABLED=false`. Free-tier limits are not a dollar hard cap and may change; the app's per-user throttle is an additional safeguard, not a billing cap.

## Connect the Android app to a deployed backend

After a backend host and database have been independently provisioned without violating the $0 policy, add the public HTTPS API root as a GitHub Actions **repository variable** named `EXPO_PUBLIC_API_BASE_URL` (for example, `https://your-api.example`). Rebuild the APK. The Android workflow validates HTTPS and embeds this public endpoint; it does not embed the model provider key.

The backend must separately receive `DATABASE_URL`, `FIREBASE_PROJECT_ID`, `AI_ENABLED`, `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL` as private runtime environment variables. Do not put the model key in GitHub Actions variables or Android build configuration. No backend URL is currently deployed by this repository.

## API

- `GET /api/v1/ai/status` — authenticated provider availability.
- `POST /api/v1/ai/generate` — generate from the latest persisted user message in an owned conversation.
- `GET /api/v1/agents` — authenticated specialist registry.
- `POST /api/v1/agents/dispatch` — execute a selected specialist and persist its execution record.
- `GET /api/v1/memory` — list the current user's memory records.
- `POST /api/v1/memory` — add a user-controlled memory.
- `DELETE /api/v1/memory/{id}` — delete a memory owned by the current user.

## Explicit limitations / next hardening

- The current provider adapter is non-streaming and OpenAI-compatible Chat Completions; streaming and provider-specific Responses adapters remain subsequent work.
- The orchestrator uses deterministic specialist selection and sequential text-only delegation. Tool execution, approval gates, sandboxing and dynamic agent planning are not yet implemented.
- Memory CRUD is implemented, but automatic memory extraction, embeddings, semantic retrieval, retention controls and user-facing memory management UI remain to be built.
- The per-user AI limiter is process-local. Multi-instance production requires shared Redis-backed limits and provider-level spend controls.
- The backend and database are not deployed by this repository. AI responses require a separately configured backend URL, database, and model provider.
- No cloud resource provisioning is enabled because the project's strict $0 policy takes precedence over convenience.

These limits are intentionally visible. A registered route or database table must not be represented as a production service until deployment, integration tests and device validation pass.
