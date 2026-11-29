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

- Worker typecheck and tests passed on commit 9de7739e41cb0494501335b2184156022643af4c (run 46300873562), including the MCP approval-expiry regression test. The hybrid retrieval tests passed on commit a85b9a55c1fad1208c67e8c345c4b880ba67ee7a (run 46300798958).
- Android App CI passed on commit 462318412a2d3b8c54742b62acc8d58ada37b9a4 (run 46300885437).
- The Android APK build for that app commit is pending as run 46300885455; no APK artifact is claimed until it completes.
- D1 migrations 0009 and 0010 and the Browser Run binding must be applied/activated by the Cloudflare deployment workflow.
- No production deployment, live Browser Run execution, or physical Android end-to-end verification is claimed.

## Free-tier and deployment boundaries

- Browser Run Free includes 10 minutes/day. Browser rendering and code execution share this allowance. Keep the Cloudflare account on the Free plan to avoid paid-plan overage.
- Python bootstrap loads Pyodide from jsDelivr; no external API key is required.
- Vision and audio transcription are explicitly disabled by default because Workers AI usage is metered. Do not enable them without reviewing licence terms and possible charges.
- Cloudflare Workers remain the control plane. Do not place arbitrary OS-level execution, unrestricted browser control or video transcoding inside the public Worker isolate.
- No paid external execution service or video provider is enabled by this change.
