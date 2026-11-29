# Phase 2 — Intelligence foundation

## Implemented in this milestone

- Server-side OpenAI-compatible Chat Completions gateway. Provider keys are read only from backend environment variables; AI is disabled by default.
- Authenticated provider status and generation endpoints under `/api/v1/ai`.
- Generation uses persisted, user-owned conversation history and writes assistant messages to PostgreSQL with model and token-usage metadata.
- Bounded per-user AI request throttling, bounded input/output, timeouts and sanitized provider errors.
- Specialist agent registry and authenticated dispatch for general, research, writing, coding, analysis and planning tasks.
- Durable agent execution records with succeeded/failed state and usage metadata.
- User-owned memory create/list/delete API under `/api/v1/memory`. Memory is private to the authenticated Firebase UID and user deletions are supported.
- Android chat submits saved user messages to the gateway when a backend URL is configured and displays returned assistant messages.

## Configure a model provider

Set these variables on a trusted backend runtime only:

```dotenv
AI_ENABLED=true
AI_PROVIDER=openai-compatible
AI_API_KEY=<secret>
AI_BASE_URL=https://api.openai.com/v1
AI_MODEL=<model-supported-by-your-provider>
AI_MAX_OUTPUT_TOKENS=1200
AI_REQUESTS_PER_MINUTE=5
```

The OpenAI-compatible adapter uses `POST /chat/completions`. Other compatible providers can use their own HTTPS base URL. Do not put a provider key in GitHub source, Expo public variables, Android resources, or the APK.

**Cost policy:** enabling a paid inference provider can incur charges. Jopearl AI must remain `AI_ENABLED=false` unless the operator has independently verified an eligible no-cost allowance and configured provider-side hard spend/rate controls. The gateway's per-user request throttle is not a provider billing cap. No provider credentials or free inference allowance are supplied by this repository.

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
- Agent dispatch currently runs one selected specialist per request. Multi-agent planning/delegation, tool execution, approval gates and sandboxing are not yet implemented.
- Memory CRUD is implemented, but automatic memory extraction, embeddings, semantic retrieval, retention controls and user-facing memory management UI remain to be built.
- The per-user AI limiter is process-local. Multi-instance production requires shared Redis-backed limits and provider-level spend controls.
- The backend and database are not deployed by this repository. AI responses require a separately configured backend URL, database, and model provider.
- No cloud resource provisioning is enabled because the project's strict $0 policy takes precedence over convenience.

These limits are intentionally visible. A registered route or database table must not be represented as a production service until deployment, integration tests and device validation pass.
