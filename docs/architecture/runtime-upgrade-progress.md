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

## Verification status

The source changes and test additions were confirmed on the GitHub default branch. The tests have not yet been executed in a CI run for this tranche, and no production deployment or Android end-to-end verification is claimed.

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
