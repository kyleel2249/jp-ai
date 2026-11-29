# Jopearl AI capability expansion

## Foundation status
The Cloudflare Worker + D1 + KV platform has a capability registry and durable metadata schema. The authenticated GET /api/v1/capabilities endpoint distinguishes partial integrations, database foundations and external runtime dependencies.

## Implementation sequence
1. Permissioned function/tool registry, JSON-schema validation, approval gates, idempotency, audit logs and bounded execution loop.
2. Cloudflare R2 file/media storage, secure uploads, document extraction, chunking, D1 full-text retrieval and a separately validated vector index.
3. Multimodal adapters: image understanding/generation, transcription and speech, then video understanding/generation through asynchronous jobs.
4. Isolated code execution and browser/computer automation as separate sandbox services. Never execute untrusted code inside the API Worker.
5. MCP client/proxy with OAuth or encrypted credentials, server allowlists, per-tool approval and outbound URL/SSRF controls.
6. Signed, versioned skill manifests with least-privilege grants, review before activation, dependency pinning and sandboxed runtime loading.
7. Consent-aware memory summarisation with deduplication, confidence, source references, expiry and user review/edit/delete.

## Operating constraints
- Worker outbound HTTPS is not unrestricted web browsing.
- D1 FTS is lexical search, not a vector database. Embeddings need a dedicated vector index or validated retrieval service.
- R2/object storage is required for binary files and media; D1 stores metadata and extracted text.
- Code interpreter and computer use need isolated execution infrastructure and hard resource limits.
- Video generation and some image/voice APIs may require external provider quotas or paid credits; a zero-cost guarantee is not realistic.
- External actions, file writes, account changes, trades and computer actions require explicit confirmation unless a narrowly scoped allowlist is configured.
- Paper/live trading remains disabled by default.
