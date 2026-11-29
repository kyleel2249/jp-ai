# Hosting architecture decision — 2026-11-29 (supersedes older OCI notes)

Oracle Cloud is removed from Jopearl AI and JP-Alpha. Render is also excluded. The accepted hosting architecture is Cloudflare-first: Workers, D1, R2, Vectorize, Queues/Workflows/Cron and Cloudflare Browser Run where the relevant feature and account limits permit. The Oracle deployment guide, OCI cloud-init, Docker Compose/Caddy stack and Oracle SSH deployment workflow have been deleted from the repository. Older sections below that describe OCI deployment, OCI fallback URLs, OCI secrets, GHCR images or Oracle browser/media workers are historical implementation notes, not current deployment instructions. Do not create OCI credentials or configure OCI/Render services.

The deletion of OCI deployment files does not magically make the external FFmpeg renderer or interactive Playwright browser worker run inside Workers. Those features must be replaced with Cloudflare-native capabilities where feasible, or left disabled until a separately approved provider is selected. Browser Run is subject to Cloudflare account quotas; Cloudflare Free is not unlimited compute. Remove any remaining OCI fallback code, OCI-only environment bindings and obsolete image-build workflows in a follow-up code audit before claiming the codebase is fully OCI-free.

---

# Jopearl AI runtime upgrade progress

Updated: 2026-11-29

## Implemented

### JP-Alpha retrieval and skills
- Hybrid per-user knowledge retrieval combines D1 FTS5 lexical results with Cloudflare BGE embedding similarity using reciprocal-rank fusion.
- Vector scan is bounded to the newest 400 embedded chunks per user; lexical retrieval remains full-text indexed. A dedicated scalable vector index and learned reranking are not yet present.
- Added engineering-quality, security-review, trading-orderflow-analysis and agent-evaluation skill profiles.
- JP-Alpha runtime tool discovery includes web search/fetch, calculator, current time, file search, semantic search, memory search, file export, image Q&A, audio transcription, browser rendering and code execution.

### File storage and export
- Authenticated, user-scoped R2 downloads use private/no-store and nosniff headers.
- JP-Alpha can create bounded TXT, Markdown, CSV and JSON exports in the user's private R2 library.
- Android includes a private file library with storage totals, file listing, authenticated download/share and explicit per-file permanent deletion.
- Conversation export works to a local Markdown file when offline, or saves a copy in the private library when connected.
- File deletion removes R2 content, D1 metadata and only the FTS rows belonging to that file's chunk IDs, avoiding same-filename collisions.

### MCP safety
- Added migration 0009 and a durable, user-scoped MCP tool approval queue.
- MCP tool calls are queued for 10 minutes; they do not execute on initial request. Android shows the tool name and arguments and requires explicit approve/deny confirmation.
- Approval claims are one-time, expired requests are cleaned up, and execution outcomes are audited.
- Streamable HTTP discovery and optional encrypted bearer tokens remain available.

### Browser and code execution
- Added Cloudflare Browser Run binding and Puppeteer integration.
- JP-Alpha can render public HTTPS pages in a disposable headless Chromium session, with per-session hostname guardrails and bounded text/link extraction. It is read-only and does not click, type, submit forms or retain authenticated sessions.
- Added real Python 3.14 via Pyodide/WebAssembly and JavaScript execution in disposable Chromium sessions, not in the Worker isolate.
- Code sessions have no host filesystem or secrets, no network egress (Python bootstrap only from jsDelivr), 25-second execution timeout, 15 KB source limit, bounded output and audit records.
- Android includes a Python/JavaScript sandbox screen and TXT export for output.
- URL validation rejects IP literals and local/test hostnames.

### Multimodal and trading
- Private image Q&A is wired to Cloudflare Llama 3.2 Vision for JPEG/PNG/WebP files up to 4 MB, with Android ASK action and JP-Alpha tool. AI_VISION_ENABLED=false by default because model use is metered and Meta licence acceptance is required.
- Private audio transcription is wired to Whisper large-v3-turbo for supported audio files up to 2 MB, with Android transcript display and TXT export. AI_AUDIO_TRANSCRIPTION_ENABLED=false by default because model use is metered.
- Existing Binance order-flow analytics now reject trades older than 30 seconds, reject crossed/locked books, report spread basis points and prevent signals qualifying above a 30 bps spread ceiling. Trading remains advisory and execution-disabled.

### Durable orchestration and observability tranche (code added to main)
- Added migration 0010 for user-scoped durable agent jobs, event history, trace spans and normalized evaluation scores.
- Added authenticated orchestration APIs for idempotent job creation, priority and bounded budgets, queue listing, lease-based claims, checkpoints, retry scheduling, cancellation, result completion, trace ingestion, evaluation records and summary metrics.
- Job claims use expiring leases and compare-and-set updates; delayed retries are stored in D1. Payload sizes, token/tool/time budgets and trace counts are bounded.
- This is a durable queue/state and telemetry foundation, not yet a complete autonomous dispatcher: an always-on agent executor, scheduled wake-up/queue consumer, approval UX for job-level actions, trace dashboards and automated scoring workers remain.
- Migration 0010 has not been confirmed applied remotely; readiness now requires its four tables.

## Remaining work

1. Extend the isolated interpreter with persistent job workspaces, secure user-file mounts, package management, hard memory/CPU quotas and queued long-running execution.
2. Interactive computer-use actions (clicking, typing, screenshots, persistent sessions, file downloads and human handoff), with explicit approval before consequential actions.
3. MCP OAuth flows, server trust review, scope inspection, revocation UX and durable scheduled workflows.
4. A dedicated scalable vector index, learned reranking, embedding-version migrations and retrieval evaluation. Current vector scan remains bounded to 400 chunks.
5. Sandboxed PDF, DOCX, XLSX, PPTX and OCR ingestion with page/sheet/slide provenance, archive-bomb limits and macro/script non-execution.
6. Direct inline chat image input, OCR and additional image formats/transforms. Private stored-image Q&A is implemented behind its feature gate.
7. Live audio understanding and video transcription/understanding. Stored audio transcription is implemented behind its feature gate.
8. Real MP4 rendering/muxing, captioning, editing and export. No video renderer or generative video model is enabled.
9. Complete autonomous dispatch and execution on top of the new durable queue, including job-level approval UX, execution adapters, budgets, checkpoints, idempotency, cancellation, retries and compensation.
10. Agent evaluation dashboards, trace visualization/correlation and automated scoring workers; structured trace ingestion and score persistence now exist.
11. Extend Binance-only trading analytics to validated FX and additional venues, add slippage/market-impact simulation and scenario evaluation, and retain strict execution locks.

## Verification status

- Worker typecheck and all 109 tests passed on commit `24250b9e8f14002473d2894e67fd43bdcb9b3ae7` (run `46308276993`), including three workflow-engine regression tests. Coverage includes PDF/Office extraction, compressed ZIP/PDF handling, Vectorize filtering and deletion, dispatcher retries/approval/traces, sandbox file-mount isolation, vision/audio gates and order-flow/slippage.
- Android App CI passed on the sandbox file-mount UI commit `5f51f0e69ba20c22c4b4cf6a2e4b39e5842f5cbb`; later trading-screen and trace-dashboard Android CI runs also passed.
- Android APK build run `46306409169` was still in progress at the last check; no installable APK artifact is claimed until that workflow completes.
- D1 migrations 0009 and 0010, Vectorize provisioning and Browser Run activation still require the Cloudflare deployment workflow.
- No production deployment, live Cron execution, remote Vectorize readiness, live Browser Run execution or physical Android end-to-end verification is claimed.

## Free-tier and deployment boundaries

- Browser Run Free includes 10 minutes/day. Browser rendering and code execution share this allowance. Keep the Cloudflare account on the Free plan to avoid paid-plan overage.
- Python bootstrap loads Pyodide from jsDelivr; no external API key is required.
- Vision and audio transcription are explicitly disabled by default because Workers AI usage is metered. Do not enable them without reviewing licence terms and possible charges.
- Cloudflare Workers remain the control plane. Do not place arbitrary OS-level execution, unrestricted browser control or video transcoding inside the public Worker isolate.
- No paid external execution service or video provider is enabled by this change.

## Additional implementation tranche — 2026-11-29

- Cloudflare Vectorize query/upsert integration, per-user metadata filtering, 768-dimensional index provisioning and Android 100-chunk backfill controls are now in code. Production provisioning, index readiness and retrieval quality still need remote verification.
- Bounded PDF, DOCX, XLSX and PPTX extraction is integrated into private file ingestion. Office ZIP extraction enforces entry-count, per-entry and total-uncompressed limits, rejects path traversal/encrypted archives/unsupported compression, and never executes macros or scripts. PDF extraction supports text strings and FlateDecode streams; complex layout and scanned-page OCR remain incomplete.
- Private image OCR now has an authenticated endpoint and an Android Extract Text action. Vision remains disabled by default pending licence acceptance and explicit metered-use activation.
- Android compresses large image attachments locally before upload when compression reduces size.
- The isolated Python/JavaScript sandbox now supports up to three owner-verified indexed-file mounts as read-only source copies in an ephemeral workspace, capped at 512 KB total extracted text. Android can select these files; original R2 files are never exposed as a host filesystem. Android CI passed for the file-mount UI commit; the corresponding APK build is still pending and no installable artifact is claimed.
- A five-minute Worker Cron dispatcher now claims one queued research job, creates or reuses a private conversation, invokes JP-Alpha in fast mode, and persists results. Retry checkpoints avoid duplicate assistant turns. Remote cron operation is not yet verified.
- The Android JP-Alpha operations screen includes job creation, status, cancellation, approval/denial, Vectorize backfill, recent results and summary metrics.
- Binance order-flow now estimates buy/sell slippage by walking visible top-20 depth for 1,000, 10,000 and 50,000 USDT notionals and reports indicative round-trip spread-plus-impact costs. This read-only tool is available in JP-Alpha and the Android trading screen. It excludes fees, hidden liquidity, queue position, latency, funding and market movement; it is not an execution guarantee.
- New CI regression coverage includes document extraction, PDF FlateDecode, dispatcher safety and visible-depth slippage. Check the latest Actions runs before claiming all recent tests pass.

### Still not fully implemented or verified

Interactive computer-use (click/type/screenshots/persistent sessions), MCP OAuth and trust/scope/revocation lifecycle, persistent interpreter workspaces and package management, scanned-PDF OCR, direct inline image input, live audio/video understanding, video transcription, actual MP4 rendering and generative video, learned vector reranking, validated FX market feeds, multi-step agent workflows with enforced budgets/compensation, and automated evaluator workers remain outstanding. Remote D1 migrations, Browser Run, Vectorize provisioning, cron execution and physical Android verification also require deployment/device checks.

### Workflow-engine foundation tranche — 2026-11-29

- Added migration 0011 for user-scoped workflow runs, ordered steps, durable events and workflow evaluation records.
- Added authenticated `/api/v1/workflows` endpoints for workflow creation, user-scoped reads, dependency-aware step dispatch, step completion/failure, reverse-order compensation dispatch/completion, event history and normalized evaluation records.
- Workflow plans are bounded to 20 uniquely named steps, reject dependency cycles/missing dependencies, and persist their action/compensation descriptors as data. The engine does not execute arbitrary user-supplied code or silently run consequential actions; a trusted executor must consume the returned step descriptor and report completion.
- Failure marks completed compensatable steps in reverse ordinal order. Compensation dispatch is explicit and serialized through the advance endpoint; this is a compensation orchestration foundation, not a complete saga executor with external-system adapters or guaranteed rollback.
- Added regression tests for DAG ordering, invalid dependencies and user isolation. The test build now includes the workflow API module.
- Worker readiness checks now require the four workflow tables. Migration 0011 must be applied remotely before the deployed Worker will report ready.
- The evaluation endpoint persists four bounded rubric dimensions (correctness, completeness, groundedness and policy compliance). Automated model-based judging, golden datasets, regression gates and evaluator scheduling are still outstanding; caller-supplied scores are not represented as independent automated evaluation.

### Current requested capabilities — status after this tranche

- Full multi-step workflows: durable DAG/state and reverse-order compensation queue implemented in code; autonomous execution adapters, approval integration at each consequential step, a compensation-failure terminal state is now recorded for operator recovery; automated recovery/retry policy and end-to-end runtime verification remain.
- Interactive computer use: still read-only Browser Run; click/type/screenshot streaming, persistent authenticated sessions and human handoff are not implemented.
- MCP OAuth: discovery/PKCE/token lifecycle, trust verification, scope management and revocation are not yet implemented. Existing MCP discovery and tool approval queue remain.
- Persistent interpreter: file-mount support is ephemeral; persistent workspace storage, package installation and resource quotas remain.
- Scanned PDF OCR/layout: scanned-page OCR and layout reconstruction with coordinate/provenance preservation remain.
- Inline multimodal chat, live audio/video and video-to-text: not yet implemented; stored image QA and uploaded-audio transcription are separate gated capabilities.
- MP4 rendering and generative video: not implemented; requires a separate media worker/transcoder and a free/low-cost provider with explicitly understood quotas.
- FX/multi-venue feeds: validated multi-source FX ingestion, quote freshness/consistency scoring and venue normalization remain; existing Binance order-flow analytics are crypto-focused and advisory.


- Compensation failures now persist as a distinct `compensation_failed` workflow/step state with an auditable event, rather than leaving a workflow silently marked as compensating. The latest CI run for this small follow-up is still pending at the time of this documentation update.

### Workflow and FX intelligence tranche — 2026-11-29

- Workflow compensation now records a distinct failure state when an individual compensation action fails. It also refuses to report a fully compensated workflow if completed steps without compensation descriptors remain; these are surfaced as `compensation_failed` for operator review.
- Added authenticated `GET /api/v1/markets/fx?base=USD&quote=EUR` using Frankfurter and open.er-api reference endpoints. It validates currency codes, validates positive finite rates and timestamps, compares two sources, reports provider disagreement above 200 bps, and labels single-source/stale/disagreement results. The endpoint explicitly sets `trading_eligible=false`; these are daily/reference rates, not executable bid/ask prices.
- Added automated tests for invalid currency codes, independent-source agreement and provider disagreement. FX CI verification is pending at this update.
- FX source availability is external and not guaranteed; this does not deliver streaming institutional FX prices, broker connectivity, executable quotes or live trading readiness.


### Scheduled workflow executor tranche — 2026-11-29

- Added `workflow-dispatcher.ts` and wired it into the existing five-minute Worker Cron alongside the research-job dispatcher.
- The dispatcher claims one workflow step per cycle, executes only the explicit `jp_alpha_task` action type through JP-Alpha, persists the result through the workflow API, and routes failures into compensation.
- Compensation descriptors are also dispatched through JP-Alpha only when explicitly typed `jp_alpha_task`; unsupported executor types fail closed and are recorded.
- Workflow task input is bounded and treated as untrusted context. This is a limited scheduled agent-step executor, not a general-purpose external-action executor. Browser interaction, MCP actions, trading, arbitrary code and irreversible operations are not enabled by this dispatcher.
- Cron execution requires remote migration 0011 and a deployed Worker with Cron enabled. It has not been verified against the live Cloudflare environment.



## Latest implementation tranche — 29 November 2026

### Verified in GitHub Actions
- The workflow-dispatcher foundation and prior FX reference work remain green.
- Scheduled workflow evaluation was added as a separate worker: it evaluates succeeded workflows with JP-Alpha against correctness, completeness, groundedness and policy compliance, then stores the four scores and notes.
- Workflow steps now have bounded retry metadata (default three attempts, configurable 1–5), exponential backoff, lease timestamps and scheduled recovery for expired running steps.
- MCP OAuth support now includes authorization-server discovery, explicit issuer trust, user-approved scopes, PKCE S256, encrypted temporary transactions, authorization-code exchange, encrypted access/refresh tokens, automatic token refresh with scope-escalation checks, and local plus provider revocation when an endpoint is advertised.
- Interpreter workspace storage now supports user-owned workspaces, up to 20 text files, 512 KiB total, 64 KiB per file and a curated Pyodide package allowlist (numpy, pandas, scipy, matplotlib, sympy). Python execution mounts and persists workspace files; JavaScript mounts workspace files read-only. Execution remains disposable and network-restricted.
- A separate FFmpeg renderer container was added. It transcodes a single bounded media source into MP4 and writes output to private R2 storage. The worker has authenticated primary/secondary renderer routing and returns the private asset through the existing media library.
- The renderer also includes Tesseract + Poppler scanned-PDF/image OCR, with page, byte and time limits.
- OCI cloud-init, Docker Compose, Caddy HTTPS reverse proxy, GHCR image build/publish and a manual GitHub Actions SSH deployment workflow are included.

### Deployment and verification boundaries
- The GHCR image build workflow succeeded for the first renderer build. A subsequent build including OCR is being validated separately.
- Worker typecheck/tests passed on the OAuth and retry foundations. Two intermediate workspace commits failed because a literal escape sequence was inserted into TypeScript; the source was corrected, and the newer CI runs are the authoritative verification.
- Oracle compute is not provisioned: OCI tenancy, home region, VM capacity, SSH key, DNS and R2 credentials are external account operations. The manual deployment workflow waits for the repository secrets documented in `infra/oracle/README.md`.
- The renderer is not reachable until the VM and HTTPS domain are configured. Keep `MEDIA_VIDEO_ENABLED=false` until the authenticated render, private R2 retrieval and failover tests pass.
- OCR currently accepts a short-lived HTTPS source URL from an allowlisted host. It is not yet automatically invoked during PDF upload/indexing.
- Workflow actions remain deliberately allowlisted to JP-Alpha task steps; arbitrary external side effects, broker actions and unreviewed MCP execution are not run by the scheduler.
- Interactive persistent browser sessions and user handoff are not yet implemented. Browser Run remains guarded read-only page rendering.
- Live bid/ask FX from multiple broker venues, streaming FX, live audio/video, generative video-provider integration and fully inline multimodal Android chat remain outstanding. Existing public FX sources are daily reference-rate cross-checks only.


### Further media, browser and market integrations
- Added an isolated Playwright browser worker with per-user in-memory sessions, two-session per-user cap, short TTL, HTTPS host allowlist, blocked downloads/service workers, screenshot capture, action API and explicit approval handoff for button/submit-like clicks. The Cloudflare Worker now proxies session create/inspect/action/handoff/approve/close calls using its Firebase-authenticated user ID.
- Added OCI Compose/Caddy routing and GHCR build workflow for the browser worker. Sessions are intentionally ephemeral: a container restart loses them; durable browser storage-state recovery is not implemented.
- Added FFmpeg video-to-audio extraction (bounded to 120 seconds and 2 MiB output) and a Worker route that sends the extracted audio to Cloudflare Whisper for video transcription. Audio/video transcription remains opt-in via `AI_AUDIO_TRANSCRIPTION_ENABLED`.
- Added a gated Replicate video-generation adapter. It creates asynchronous predictions, stores prediction IDs in D1, polls job status, downloads validated Replicate-hosted output and stores private video assets in R2. It is disabled unless `MEDIA_VIDEO_ENABLED=true`, a Replicate API token and a 64-character model version are configured. One user video per UTC day and three global video jobs per UTC day are enforced. Provider usage may incur charges.
- Added optional OANDA pricing and Twelve Data quote adapters at `GET /api/v1/markets/fx/venues`. Both provider credentials are required for a true two-venue cross-check. The endpoint reports quote age and venue spread and always returns `trading_eligible:false`; it does not place orders.

### Additional configuration required
- OCI deployment secret `OCI_RENDERER_ENV` must include `RENDERER_DOMAIN`, `BROWSER_DOMAIN`, `RENDERER_BEARER_TOKEN`, `BROWSER_BEARER_TOKEN`, `BROWSER_ALLOWED_HOSTS`, and the R2 S3 credentials.
- Cloudflare Worker: vars `MEDIA_RENDER_SECONDARY_URL`, `BROWSER_WORKER_URL`; secrets `MEDIA_RENDER_TOKEN`, `BROWSER_WORKER_TOKEN`.
- Multi-venue FX: secrets `FX_OANDA_API_TOKEN`, `FX_OANDA_ACCOUNT_ID`, `FX_TWELVEDATA_API_KEY`; var `FX_OANDA_ENV=practice` unless a separate reviewed production decision is made.
- Video generation: secret `REPLICATE_API_TOKEN`, var `REPLICATE_VIDEO_MODEL_VERSION`, and explicit `MEDIA_VIDEO_ENABLED=true` only after cost review.


### Mobile integrations added after the previous progress note
- Android chat now forwards up to four uploaded image IDs to the general AI or JP-Alpha specialist route. The Worker retrieves private R2 images only after checking user ownership, MIME type and size, then sends provider-specific image content to vision-capable models. `AI_VISION_ENABLED` remains off by default.
- Android Media Studio now exposes Replicate video generation with explicit paid-provider disclosure and manual job-status polling.
- Android Media Studio can upload a short video to the private file library and request FFmpeg audio extraction plus Whisper transcription. This requires `AI_AUDIO_TRANSCRIPTION_ENABLED=true` and a configured renderer.
- Scanned PDF and image uploads now attempt OCR during file indexing when text extraction yields no text. OCR failure is non-fatal: the original private file remains stored and the extraction warning is retained.
- Added an Android Interactive Browser screen for creating sessions, viewing screenshots, navigating, typing into non-sensitive fields, requesting a human handoff, and explicitly approving a click. Credential/payment fields are blocked from automated typing.
- Media quota display now handles unlimited limits and exposes the bounded video-generation count.


### Scheduled executor and MCP mobile management
- Scheduled workflow steps now support three allowlisted action classes: JP-Alpha tasks, bounded public HTTPS GET requests (text/HTML/JSON only, 64 KiB response cap), and read-only Browser Run rendering. External side effects remain outside the automatic executor; compensation remains JP-Alpha-task-only.
- Android now includes an MCP Connections manager. Users can create a server connection, discover issuer metadata, explicitly approve advertised scopes, start PKCE authorization using the app's `jopearlai` deep-link scheme, complete the OAuth callback, and revoke/disable access. OAuth client registration remains manual with the provider; the exact redirect URI must be registered there.


### Latest CI snapshot
- Cloudflare Worker checks passed for the workflow executor extension (run `46311984861`) and MCP connection metadata change (run `46312127155`).
- Android App CI passed on the current MCP/browser/mobile UI revision (run `46312275985`).
- Browser worker image build passed with DNS private-address checks and global session cap (run `46312292592`).
- FFmpeg/OCR/audio-extraction renderer image build passed (run `46311375672`).
- The newest Android APK build run `46312276144` was pending at the time of this update; no APK artifact is claimed from it yet.
