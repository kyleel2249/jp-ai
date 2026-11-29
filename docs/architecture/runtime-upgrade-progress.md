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

## Remaining work

1. Extend the isolated interpreter with persistent job workspaces, secure user-file mounts, package management, hard memory/CPU quotas and queued long-running execution.
2. Interactive computer-use actions (clicking, typing, screenshots, persistent sessions, file downloads and human handoff), with explicit approval before consequential actions.
3. MCP OAuth flows, server trust review, scope inspection, revocation UX and durable scheduled workflows.
4. A dedicated scalable vector index, learned reranking, embedding-version migrations and retrieval evaluation. Current vector scan remains bounded to 400 chunks.
5. Sandboxed PDF, DOCX, XLSX, PPTX and OCR ingestion with page/sheet/slide provenance, archive-bomb limits and macro/script non-execution.
6. Direct inline chat image input, OCR and additional image formats/transforms. Private stored-image Q&A is implemented behind its feature gate.
7. Live audio understanding and video transcription/understanding. Stored audio transcription is implemented behind its feature gate.
8. Real MP4 rendering/muxing, captioning, editing and export. No video renderer or generative video model is enabled.
9. Durable autonomous agent job orchestration with budgets, checkpoints, idempotency, cancellation, approval gates, retries and rollback/compensation.
10. Agent evaluation dashboards and trace correlation with task-level quality metrics, latency, cost and tool-failure analytics.
11. Extend Binance-only trading analytics to validated FX and additional venues, add slippage/market-impact simulation and scenario evaluation, and retain strict execution locks.

## Verification status

- Worker typecheck and test suite passed on commit a85b9a55c1fad1208c67e8c345c4b880ba67ee7a (run 46300798958).
- Earlier Android App CI passed on commit f843ebff18abed3d43d4b645a1704ab7b9ac34df (run 46300424420). A newer Android CI run is queued for the latest UI change; the latest APK build is also pending.
- The latest MCP approval-expiry tests and current changes are still running through Worker CI; verify their run before treating the final main branch as fully green.
- D1 migration 0009 and the Browser Run binding must be applied/activated by the Cloudflare deployment workflow.
- No production deployment, live Browser Run execution, or physical Android end-to-end verification is claimed.

## Free-tier and deployment boundaries

- Browser Run Free includes 10 minutes/day. Browser rendering and code execution share this allowance. Keep the Cloudflare account on the Free plan to avoid paid-plan overage.
- Python bootstrap loads Pyodide from jsDelivr; no external API key is required.
- Vision and audio transcription are explicitly disabled by default because Workers AI usage is metered. Do not enable them without reviewing licence terms and possible charges.
- Cloudflare Workers remain the control plane. Do not place arbitrary OS-level execution, unrestricted browser control or video transcoding inside the public Worker isolate.
- No paid external execution service or video provider is enabled by this change.
