# Jopearl AI runtime upgrade progress

Updated: 2026-11-29

## Implemented in this tranche

- JP-Alpha exposes a new authenticated `files/semantic-search` endpoint.
- Semantic retrieval embeds the query with Cloudflare Workers AI BGE, compares it with stored per-user chunk embeddings using cosine similarity, and returns the best matches.
- The similarity scan is bounded to the newest 400 chunks per user. If Workers AI embeddings are unavailable, the endpoint falls back to the existing D1 FTS5 lexical search.
- JP-Alpha can invoke `semantic_search` as a callable runtime tool.
- The capability registry now describes semantic retrieval accurately and explicitly states that a dedicated scalable vector index and hybrid ranking remain future work.
- Added built-in declarative skills for engineering quality/repair, defensive security review, trading/order-flow analysis, and agent evaluation/observability.
- Added regression tests for semantic ranking, lexical fallback, skill registration and capability disclosure.
- Preserved the rule that trading analysis cannot itself place orders or enable paper/live trading.

## Additional implementation: file management and MCP safety

- Added authenticated private file downloads with no-store and nosniff headers, owner-scoped metadata lookup, and attachment disposition.
- Added user-requested TXT, Markdown, CSV and JSON exports into the private R2 library; JP-Alpha exposes an audited bounded `file_export` function tool.
- Added Android file-library controls for storage totals, listing, authenticated download/share, and explicit per-file permanent deletion.
- Fixed index cleanup to delete FTS rows by the exact knowledge-chunk IDs belonging to the selected file. This prevents same-filename collisions from deleting another file's search index.
- Added a durable D1 MCP approval table and migration 0009. MCP tool calls no longer execute when first requested: they are queued for 10 minutes and require explicit Android approval or denial. Approval is claimed once before execution, and execution outcomes are audited.
- Added regression coverage for export formats, private downloads, user ownership, exact index cleanup, MCP queueing, denial and ownership isolation.
- Added authenticated image Q&A for private JPEG/PNG/WebP files using Cloudflare Llama 3.2 Vision, exposed as an Android “ASK” action and a JP-Alpha runtime tool. It is gated by `AI_VISION_ENABLED=false` by default; enabling requires Meta licence acceptance and conscious acceptance of metered Workers AI usage. Image Q&A is bounded to 4 MB and does not infer sensitive personal attributes.
- Strengthened the existing Binance order-flow engine with 30-second stale-trade rejection, crossed/locked order-book rejection, reported spread basis points and a 30 bps signal-qualification ceiling. Trading remains advisory and execution-disabled.
- Added private audio transcription for stored MP3/WAV/WebM/OGG/MP4/AAC files using Cloudflare Whisper large-v3-turbo, with a 2 MB ceiling, owner checks, audit logging, Android transcript display and TXT export. It is gated by `AI_AUDIO_TRANSCRIPTION_ENABLED=false` because the model is metered; live audio and video transcription are not implemented.
- Added guarded, read-only JavaScript-rendered Chromium research using Cloudflare Browser Run and Puppeteer. Each browser session is restricted to the requested hostname, its subdomains and Cloudflare common CDN domain set; URL validation rejects all IP literals and local/test domains. It extracts bounded text and links and closes the browser after each task. It does not click, type, submit forms or retain authenticated sessions. Browser Run Free is limited to 10 minutes/day.
- Added a real Python 3.14 Pyodide/WebAssembly and JavaScript interpreter in disposable Browser Run Chromium sessions. It has no host filesystem or secrets, no network egress (Python bootstrap only from jsDelivr), 25-second execution timeout, 15 KB source limit, bounded output and audit records. Added a direct Android sandbox screen and output export. Persistent workspaces, user-file mounts, package installation and hard memory quotas remain.
- Upgraded semantic retrieval from vector-only ranking to hybrid D1 FTS5 + BGE vector reciprocal-rank fusion, while retaining per-user isolation and the 400-chunk vector scan bound.

## Remaining major deliverables

1. Extend the implemented isolated Python/JavaScript sandbox with persistent job workspaces, secure user-file mounts, package management, hard memory/CPU quotas and queued long-running execution. The current browser sandbox is ephemeral, 25 seconds, 15 KB source and network-isolated.
2. Interactive computer-use actions (clicking, typing, screenshots, persistent sessions, file downloads and human handoff) with explicit approval before consequential actions. Guarded read-only Chromium rendering is now implemented; the full interactive control layer remains.
3. MCP OAuth flows, server trust review, scope inspection, revocation UX and durable scheduled workflows. Basic Streamable HTTP discovery and an approval gate are implemented.
4. A scalable vector index and hybrid lexical/vector retrieval with reranking, full chunk lifecycle and evaluation datasets. Current semantic retrieval is still a bounded scan of up to 400 chunks.
5. Sandboxed PDF, DOCX, XLSX, PPTX and OCR ingestion with page/sheet/slide provenance, archive-bomb limits and macro/script non-execution.
6. OCR, direct inline chat image input, additional image formats/transforms and document-image extraction. Private stored-image Q&A is implemented behind the explicit vision feature gate.
7. Live audio understanding and video transcription/understanding. Stored audio-file transcription is implemented behind the explicit metered-use gate.
8. Real MP4 rendering/muxing, captioning, editing and export. Text-to-video and image-to-video require an approved generative video model; no such model is enabled.
9. Durable autonomous agent job orchestration with budgets, checkpoints, idempotency, cancellation, approval gates, retries and rollback/compensation.
10. Agent evaluation dashboards and trace correlation with task-level quality metrics, latency, cost and tool failure analytics.
11. Extend the Binance-only order-flow analytics to validated FX and additional venues, add robust slippage/market-impact simulation and scenario evaluation, and retain strict execution locks. Existing Binance depth/trade/klines analytics now includes staleness and spread-quality guards.

## Verification status

The latest Worker checks passed on commit `95cb0d1f7ce6f900a4912ea7c2c065d402a8f8ef` (run `46300580642`). Android App CI passed on commit `f843ebff18abed3d43d4b645a1704ab7b9ac34df` (run `46300424420`). The Android APK build for that app commit is still queued as run `46300424495`; no artifact is claimed from it yet. D1 migration 0009 and the Browser Run binding must be applied/activated by the Cloudflare deployment. No production deployment, live Browser Run execution, or physical Android end-to-end verification is claimed.

## Remaining major deliverables

1. Isolated Python and JavaScript code execution service, with job queue, resource limits, network isolation, disposable workspaces and approval/audit controls.
2. Isolated interactive browser/computer-use runtime, with per-job browser contexts, strict egress controls, download quarantine and confirmation before consequential actions.
3. MCP lifecycle: OAuth where supported, server trust review, tool discovery, approval records/UI, revocation, durable scheduled execution and recovery.
4. Production-grade vector index and hybrid lexical/vector retrieval with reranking, chunk lifecycle and evaluation datasets.
5. Sandboxed PDF, DOCX, XLSX, PPTX and OCR ingestion with page/sheet/slide provenance, archive-bomb limits and macro/script non-execution.
6. Image vision and Q&A adapters that pass image content to a genuinely vision-capable model, plus safe transforms and OCR.
7. Audio transcription and video transcription/understanding pipelines.
8. Real MP4 rendering/muxing, captioning, editing and export. Text-to-video and image-to-video require an approved generative video model; no such model is enabled.
9. Durable autonomous job orchestration with budgets, checkpoints, idempotency, cancellation, approval gates, retries and rollback/compensation.
10. Agent evaluation dashboards and trace correlation with task-level quality metrics, latency, cost and tool failure analytics.
11. Trading-specific deterministic analytics connected to validated market data, with stale-data rejection, order-book depth/imbalance, slippage, scenario testing and strict execution locks.

## Deployment and cost

Cloudflare Workers remains the control plane. Do not place arbitrary code execution, full browser automation or video rendering inside the public Worker isolate. Any additional hosted execution service or AI model must be explicitly reviewed for free-tier limits, data handling and possible charges before enabling it. No paid external execution or video provider is enabled by this change.
