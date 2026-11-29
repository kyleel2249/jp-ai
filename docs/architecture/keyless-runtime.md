# JP-Alpha keyless runtime upgrade

## Keyless inference
The Worker now prefers Cloudflare Workers AI using `@cf/zai-org/glm-4.7-flash` for OpenAI-compatible multi-turn function calling. Automatic conversation summaries and UGC script generation use `@cf/meta/llama-3.1-8b-instruct-fast`. This requires no external model-vendor API key. The deployment workflow enables the Workers AI path by default. External provider keys remain optional and the encrypted credential vault remains optional unless the user chooses to add provider credentials.

Workers AI is a Cloudflare service, not unlimited free compute. Free allocation, model availability, Cloudflare plan quotas, model pricing and account spending limits still apply.

## Built-in tools
Authenticated runtime endpoints:
- `GET /api/v1/runtime/status`
- `GET /api/v1/runtime/tools`
- `POST /api/v1/runtime/tools/execute`
- `POST /api/v1/runtime/sandbox/execute`
- `POST /api/v1/runtime/files`
- `GET /api/v1/runtime/files`
- `POST /api/v1/runtime/files/search`
- `GET|DELETE /api/v1/runtime/files/:id`
- `GET /api/v1/runtime/skills`
- `PATCH /api/v1/runtime/skills/:skill_id`
- `GET|POST /api/v1/runtime/mcp`
- `POST /api/v1/runtime/mcp/:id/tools`
- `POST /api/v1/runtime/mcp/:id/resources`
- `POST /api/v1/runtime/mcp/:id/read-resource`
- `POST /api/v1/runtime/mcp/:id/prompts`
- `DELETE /api/v1/runtime/mcp/:id`
- `POST /api/v1/runtime/memory/summarize`

Built-in model tools are read-only: web search, safe HTTPS fetch, arithmetic calculator, UTC time, current user's file search and explicit memory search. Each call is written to the per-user tool audit table.

Web search uses a public DuckDuckGo HTML endpoint without a developer key. HTTPS retrieval blocks local/private IP literals, credentials, non-HTTPS schemes, unsafe redirects and non-text response types. This is not a full headless browser and search provider availability may vary.

## File attachments and retrieval
Uploads are stored privately in the configured R2 bucket. The Worker records file metadata and SHA-256, extracts text from plain text, Markdown, CSV, JSON, XML and common source-code/configuration extensions, chunks it, indexes it with D1 FTS5 and stores optional BGE embeddings when Workers AI is available. Search is user-scoped. Unsupported binary formats remain stored but are not yet text-extracted; PDF/Office parsing and a full vector-ranking service are not included.

The current API accepts base64 uploads up to 6 MB. This is a transport/resource guard, not a per-user daily quota.

## MCP
The runtime supports MCP Streamable HTTP JSON-RPC initialization/session IDs, tool discovery/calls, resource listing/reading and prompt listing/get. Public unauthenticated servers need no API key. A server bearer token is optional and encrypted with the existing AES-256-GCM secret; private MCP servers may require credentials or OAuth not supplied by this release. HTTPS-only and private-network blocking are intentional SSRF protections.

## Skills and memory
Built-in research, document-analysis and data-analysis skills are declarative trusted instructions with per-user enablement. They are loaded into JP-Alpha's prompt for each run. Arbitrary user-supplied JavaScript or executable skill code is never evaluated.

When a conversation reaches 12 messages and has at least 12 new messages since the previous summary, Workers AI creates a durable summary. Summaries are loaded alongside explicit memories in subsequent AI context. Summary generation uses the Cloudflare AI allocation.

## Sandbox boundary
The Worker exposes a bounded arithmetic expression evaluator with no eval, shell, filesystem, network or arbitrary code execution. A secure general-purpose Python/Node sandbox requires a separately isolated execution environment; the standard Workers request isolate is not a safe substitute.

## Media quota change
The former fixed daily limits (3 images per user, 600 narration characters per user, and global daily caps) have been removed. Usage is still counted per user and globally. The former fixed daily caps are removed. Square text-to-image uses FLUX.1 Schnell; portrait/landscape and image editing use the current FLUX.2 Klein 4B model with 1024px-class output. Source photos are resized on-device to fit the model's reference-image constraint. The previously used Stable Diffusion img2img model has been replaced because Cloudflare deprecated it. Media history and library queries no longer impose the former 50/100 item caps.

This does not remove Cloudflare's actual Workers AI allocation, model limits, Workers request/CPU/memory limits, R2 storage limits or any applicable billing. The third-party LTX-2.3 Fast video model is available through Cloudflare at $0.03 per second for 720p; it is not enabled by default because the user prefers a free-tier deployment. Image generation and Aura-2 speech are Cloudflare-hosted services and may be metered.

## Still not delivered
- Full browser automation/computer use.
- Arbitrary-code sandbox / full code interpreter.
- Native Android gallery/document picker, in-app file attachment controls and native download/share-to-gallery controls.
- PDF, DOCX, XLSX and PPTX extraction.
- Automatic MCP OAuth flows and automatic trust of arbitrary remote tools.
- Actual generative MP4/video rendering and text-to-video/image-to-video through a no-key free model. UGC scripts/storyboards/subtitles remain available, but they are not rendered video files.
