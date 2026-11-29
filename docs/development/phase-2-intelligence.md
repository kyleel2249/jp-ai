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


## Multiple provider API keys

The authenticated provider vault supports multiple credentials per provider and multiple providers per user. xAI/Grok uses its native Responses API adapter, and Anthropic uses its native Messages API adapter; the remaining listed providers use their OpenAI-compatible Chat Completions endpoints:

| Provider ID | Provider | Default endpoint / model |
|---|---|---|
| `anthropic` | Anthropic Claude | `https://api.anthropic.com/v1` · `claude-sonnet-5` |
| `openai` | OpenAI | `https://api.openai.com/v1` · `gpt-4.1-mini` |
| `xai` | xAI / Grok | `https://api.x.ai/v1` · `grok-4.7` |
| `gemini` | Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` · `gemini-2.5-flash` |
| `groq` | Groq | `https://api.groq.com/openai/v1` · `openai/gpt-oss-20b` |
| `deepseek` | DeepSeek | `https://api.deepseek.com/v1` · `deepseek-chat` |
| `mistral` | Mistral | `https://api.mistral.ai/v1` · `mistral-small-latest` |
| `openrouter` | OpenRouter | `https://openrouter.ai/api/v1` · `openai/gpt-4.1-mini` |

Endpoints are fixed to the provider presets to prevent user-controlled server-side request forgery. Models can be overridden per key. A user may save any number of labelled keys for each provider, mark one key as the default, keep other keys as backups, disable them through the API, and delete them. Generation tries enabled credentials default-first and falls through to the next key/provider on authentication, rate-limit, timeout or upstream failures. Secrets are never returned by list/create/update APIs.

### Required encryption configuration

The provider vault uses AES-256-GCM encryption at rest. Configure a base64-encoded 32-byte key as a private backend runtime variable named `AI_CREDENTIAL_ENCRYPTION_KEY`. Generate it on a trusted machine with:

```sh
openssl rand -base64 32
```

Keep a secure backup of this key. If it is lost, encrypted provider keys cannot be recovered and users must add their keys again. Do not put it in the Android app, Expo variables, repository files, or chat. The API-key vault will reject writes if the encryption key is absent or malformed.

The feature is account-scoped: Firebase-authenticated users can only list, change or delete their own keys. The backend must have database migrations applied, `AI_ENABLED=true`, and the encryption variable configured before provider-backed inference is available. Adding keys does not grant free usage; each provider's own billing and quota rules still apply.

Endpoints:
- `GET /api/v1/ai/providers` — supported provider presets.
- `GET /api/v1/ai/credentials` — current user's saved-key metadata (no secret material).
- `POST /api/v1/ai/credentials` — add another provider key.
- `PATCH /api/v1/ai/credentials/{id}` — enable/disable or make default.
- `DELETE /api/v1/ai/credentials/{id}` — permanently remove a key.

## Specialist agent teams

The specialist registry now includes the requested roles and two coordinated teams:
- **Software Delivery Team:** Principal Software Architect, Senior Full-Stack Engineer, Android/Capacitor Engineer, Backend Infrastructure Engineer, Cybersecurity Specialist, DevOps Engineer and QA Automation Engineer.
- **Frontend Experience Team:** Principal Frontend Architect, Senior Software Engineer, HTML5 Specialist, JavaScript Runtime Engineer, UI/UX Engineer, Accessibility Specialist, Application Security Engineer, Performance Engineer and Automated Testing Expert.

The authenticated `GET /api/v1/agents/teams` endpoint returns team composition. `POST /api/v1/agents/team-dispatch` runs each team specialist sequentially, passes earlier findings as untrusted analysis context, synthesizes a final answer, and records the full execution. These are AI role prompts executed by the configured model gateway, not independent human engineers or separate model instances. Team runs invoke multiple model calls and can consume substantially more provider quota than a single-agent response.

## JP-Alpha — unified Jopearl intelligence

JP-Alpha is the product's unified model identity and orchestration runtime. It is not represented as a newly trained foundation model: it combines the configured external model engines through a single authenticated Jopearl interface, adaptive routing, specialist delegation, provider failover, memory context, synthesis and quality review. The architecture keeps model-provider secrets on the backend and keeps the Android client provider-agnostic.

Implemented API:
- `GET /api/v1/jp-alpha/status` — JP-Alpha version, engine availability, specialist workforce and modes.
- `POST /api/v1/jp-alpha/run` — authenticated, conversation-owned JP-Alpha execution and persistence.

The full requested 16-persona workforce is registered and available to JP-Alpha: Principal Software Architect, Senior Full-Stack Engineer, Android/Capacitor Engineer, Backend Infrastructure Engineer, Cybersecurity Specialist, DevOps Engineer, QA Automation Engineer, Principal Frontend Architect, Senior Software Engineer, HTML5 Specialist, JavaScript Runtime Engineer, UI/UX Engineer, Accessibility Specialist, Application Security Engineer, Performance Engineer and Automated Testing Expert.

Execution modes:
- **Fast:** a compact generalist and analysis pass.
- **Balanced / Auto:** keyword-aware adaptive delegation, with principal architecture and automated-testing review roles.
- **Deep:** all 16 requested specialist roles, followed by a synthesis pass.
- **Consensus:** research, analysis, security and testing perspectives, dynamically expanded to cover each configured model engine (up to the 16-role workforce).

JP-Alpha runs independent specialist reviews with a bounded concurrency of two, rotates calls across every distinct enabled provider/model combination, including multiple models configured under the same provider, tries each provider's enabled credentials in default-first order, and attempts a second provider when the preferred engine fails. The final synthesis reconciles specialist findings, highlights uncertainty and material risks, and records engine/model usage. Independent reviews run with a concurrency ceiling of two; if an individual specialist exhausts its preferred and backup engines, JP-Alpha records that role as unavailable and can still synthesize the successful findings rather than discarding the entire run. Recent user-managed memories are included only as untrusted reference data. A successful run is persisted as a JP-Alpha assistant message and an AgentExecution record.

**Usage and billing:** Deep mode makes up to 17 model calls (16 specialists plus synthesis); consensus can also reach 17 calls when 16 distinct model engines are configured. Balanced and fast modes also make multiple calls. Provider charges and quotas still apply. The runtime does not promise free inference, does not create a billing account, and does not enable paid services automatically. Keep `AI_ENABLED=false` until a suitable provider and cost controls have been deliberately configured.

**Foundation-model roadmap:** a genuinely independent JP-Alpha foundation model would require a licensed training corpus, model architecture and tokenizer decisions, training/evaluation infrastructure, safety tuning, model weights, deployment and ongoing maintenance. The current implementation is the unified multi-model orchestration layer and provides a path to introduce a self-hosted JP-Alpha model engine later without changing the Android-facing identity.

## API

- `GET /api/v1/ai/status` — authenticated provider availability.
- `GET /api/v1/jp-alpha/status` and `POST /api/v1/jp-alpha/run` — unified JP-Alpha model identity and execution.
- `POST /api/v1/ai/generate` — generate from the latest persisted user message in an owned conversation.
- `GET /api/v1/agents` — authenticated specialist registry.
- `GET /api/v1/agents/teams` — authenticated specialist team definitions.
- `POST /api/v1/agents/team-dispatch` — run a complete software or frontend team.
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
