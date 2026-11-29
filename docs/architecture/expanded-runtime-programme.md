# Jopearl AI / JP-Alpha expanded runtime programme

## Delivery principles

All engineering and build work must use this assessment and repair loop:

1. Review and assess the request, current implementation, architecture and constraints.
2. Check relevant code, tests, logs, configuration, permissions and security boundaries.
3. Identify root causes; distinguish confirmed causes from hypotheses.
4. Compare effective, efficient, maintainable resolution options.
5. Choose the safest option that satisfies the requirement and respects cost and device constraints.
6. Apply the change, run the relevant checks, inspect failures and repeat diagnosis/fix/verification where possible.
7. Add an advanced improvement only when it is in scope, safe, supportable and does not create hidden cost or weaken controls.

Never report a capability as complete merely because a route, UI placeholder, SDK, or architecture document exists. Distinguish implemented, partially implemented, external dependency, disabled, and verified-in-production states.

## Architecture decision

Keep the Cloudflare Worker as the authenticated control plane: Firebase identity verification, user authorization, orchestration, quotas, D1 metadata, KV coordination, R2 object storage, audit records and API routing. Do not execute arbitrary user code, browser sessions, shell commands, media transcoding or untrusted plugins inside the public Worker isolate.

Use separate, replaceable execution planes behind authenticated service boundaries:

- **Code execution:** isolated ephemeral microVM/container or WASM runtime with no host mounts, non-root identity, read-only base image, per-job scratch directory, CPU/memory/process/time/output limits, network disabled by default, pinned dependency allowlist, kill-on-timeout and complete audit record. Start with Python and JavaScript profiles; add packages only through reviewed images/lockfiles. Never expose Worker secrets to jobs.
- **Browser/computer use:** dedicated browser worker with fresh isolated browser context per job, domain allowlists, download quarantine, navigation/redirect checks, no access to private networks or cloud metadata, screenshot/DOM limits and approval before form submission, purchases, account changes or other consequential actions. The current Worker web search/fetch is not computer use.
- **MCP:** keep Streamable HTTP as the initial transport. Add server identity/trust review, OAuth only when provider-supported, tool-schema inspection, least-privilege scopes, per-tool approval policies, idempotency, rate limits, audit and revocation. MCP tool descriptions and responses are untrusted data. No unrestricted auto-approval.
- **Knowledge retrieval:** retain R2 as source-of-truth and D1 FTS5 for lexical retrieval. Add a vector index with per-user namespace/metadata filters, embedding model/version tracking, chunk provenance, hybrid lexical/vector retrieval, reranking, deletion propagation and evaluation tests. Do not label stored embeddings as vector search.
- **Documents:** MIME sniffing plus extension allowlist; PDF text extraction; DOCX/XLSX/PPTX ZIP/XML extraction; OCR as a separately gated engine; page/sheet/slide and byte ceilings; ZIP-bomb and macro protections; malware/quarantine hook; prompt-injection isolation; preserve source page/slide/sheet references. Never execute macros or embedded scripts.
- **Image understanding/tools:** image metadata and decode limits, orientation handling, resize/thumbnail/format conversion, quality-aware compression, EXIF stripping by default, OCR and a vision-model adapter. Image question answering requires passing image bytes or a supported image URL to a vision-capable model; text-only inference is not sufficient.
- **Audio:** adapters for transcription (audio-to-text), synthesis (text-to-audio), optional diarization and timestamped segments. Validate duration, codecs, file size and consent; store original and derived assets separately.
- **Video:** separate job queue and renderer/transcoder. Compose storyboard scenes, voice, captions, transitions and source footage into MP4; support portrait 9:16 and common output profiles. Text-to-video and image-to-video require a real generative video model. Rendering and generation are compute-intensive and must be disabled until a genuinely free/approved provider or local Android rendering path is configured.
- **Compression:** preserve originals; create derived outputs; choose lossless for documents/data and quality-targeted codecs for media; record input/output size, codec, quality and checksum. Do not promise minimum possible size without quality trade-offs.
- **Autonomy:** durable job state machine, bounded plans, maximum steps/time/cost, checkpoints, retry budget, idempotency keys, cancellation, approval gates, tool allowlists, audit and rollback/compensation. Trading, payments, publishing, account changes, destructive file operations and outbound messages require explicit approval.

## Capability status at this commit

| Capability | Current status | Next engineering gate |
|---|---|---|
| Safe arithmetic | Implemented | Expand tests for numeric edge cases |
| General Python/JS interpreter | Not implemented | Provision isolated execution plane and abuse tests |
| Public web search/fetch | Implemented with limitations | Stronger DNS/IP/redirect protections and browser service |
| Interactive browser/computer use | Not implemented | Isolated browser worker and approval UI |
| MCP Streamable HTTP | Partial | Trust model, OAuth, tool approval, autonomous orchestration |
| Vector search | Partial | Actual vector index and hybrid retrieval |
| Text attachments | Partial | Robust encoding, parser limits and provenance |
| PDF/Office extraction | Not implemented | Sandboxed parsers and OCR |
| Image generation/editing | Partial | End-to-end tests and output validation |
| General image Q&A | Not implemented | Vision-capable model adapter and Android attachment flow |
| Text-to-speech | Partial | Playback UX and audio asset lifecycle |
| Speech-to-text/audio understanding | Not implemented | ASR adapter and timestamped transcript model |
| UGC MP4 rendering | Not implemented | Queue, renderer, muxing, subtitles and export |
| Text-to-video/image-to-video | Not implemented | Approved video model or local generation pipeline |
| Autonomous execution | Partial | Durable orchestration, budgets, approvals, recovery and observability |

## Free-tier and security policy

No paid provider or external execution service is enabled by this programme by default. Cloudflare Workers AI, storage, browser, vector and media products have product-specific quotas and may incur charges outside free allowances. Verify current account limits and pricing before enabling any metered service. A disabled integration must fail closed with a clear capability status.

The Android app must not receive server credentials. Execution workers receive only short-lived, scoped job claims—not Firebase signing material, provider keys, database credentials or the Worker's environment. Keep paper/live trading disabled until its separate end-to-end safety acceptance is complete.

## Release acceptance

A capability may be marked implemented only after:
- authenticated user-scoped API and authorization tests;
- positive, negative, boundary, timeout and cancellation tests;
- isolation/SSRF/prompt-injection and malicious-file tests where applicable;
- resource and quota accounting;
- audit and recovery verification;
- Android end-to-end flow verification where the feature is user-facing;
- deployment/readiness verification in the actual target environment.

For every release, publish a concise assessment, issues found, root causes, options considered, chosen fixes, test evidence, remaining limitations and advanced improvements.
