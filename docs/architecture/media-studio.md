# Jopearl AI Media Studio

## What this release implements

- Authenticated, user-scoped media API under `/api/v1/media`.
- Text-to-image generation through the Cloudflare Workers AI binding using FLUX.1 Schnell.
- Image-to-image editing through the Workers AI Stable Diffusion 1.5 img2img model when a source image data URI is supplied to the API.
- UGC script, four-scene vertical storyboard, production notes and SRT subtitle generation.
- Text-to-speech narration through Cloudflare Workers AI Aura-2 English.
- D1 job history, private R2 media library, authenticated asset retrieval and daily per-user plus account-wide quotas.
- Android Media Studio screen for image creation, UGC storyboard, narration and media library browsing.

## Required Cloudflare resources

The Worker configuration now declares:
- Workers AI binding `AI`.
- R2 binding `MEDIA_BUCKET` to bucket `jopearl-ai-media`.
- Existing D1 and KV bindings.

Create the R2 bucket once in Cloudflare Dashboard -> R2 Object Storage -> Create bucket -> `jopearl-ai-media`, or grant the deployment token R2 permissions and create it with Wrangler. Do not make the bucket public. Media objects are read only through the authenticated Worker endpoint.

The deployment token must be permitted to deploy Workers, apply D1 migrations, and attach/use the configured Workers AI and R2 resources. No image, voice or video vendor API key is requested from end users.

## Usage controls

Current conservative hard limits:
- 3 images per user per UTC day.
- 600 speech characters per user per UTC day.
- Account-wide cap of 100 images and 1,000 speech characters per UTC day.
- All daily counters reset at 00:00 UTC.
- FLUX image output is capped at 512px dimensions in this free-first configuration.

Cloudflare Workers AI has a published 10,000-Neuron daily free allocation. It is account-wide, not a per-user entitlement. Actual consumption varies by model and output size; other Workers AI workloads on the same Cloudflare account also consume that allocation. Cloudflare may reject requests when the account quota is exhausted. Speech synthesis is metered; the limits are deliberately small to keep the free allocation protected. A Cloudflare Paid plan or other billing arrangement may incur usage charges.

## Explicit limitations

- UGC plan output is a script/storyboard/subtitle package. It is not an MP4 render.
- A native Android gallery/camera picker and one-tap save/share-to-gallery integration are not included yet. The image-edit API accepts a base64 `data:image/...;base64,` source image.
- Narration audio is saved privately; native in-app audio playback/export controls are not included yet.
- Direct text-to-video/image-to-video is disabled by default. Available hosted video models are metered and can be expensive; no paid video call is made by this release.
- The media API never reports a generated video unless an actual video asset exists.

## API

- `GET /api/v1/media/quota`
- `GET /api/v1/media/jobs`
- `GET /api/v1/media/library`
- `GET /api/v1/media/assets/:id`
- `POST /api/v1/media/generate/image` with `prompt`, optional `style`, `aspect_ratio`, and optional `source_image` data URI / `strength`.
- `POST /api/v1/media/generate/speech` with `text` and optional `speaker`.
- `POST /api/v1/media/ugc/plan` with `prompt` and optional `format`.

All endpoints require a valid Firebase bearer token.
