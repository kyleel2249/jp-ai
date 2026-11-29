# Oracle Cloud Always Free secondary compute

This repository contains an OCI deployment package for two separate services:

- **Media renderer:** FFmpeg MP4 rendering, scanned-document OCR, and video-to-audio extraction.
- **Browser worker:** isolated Playwright/Chromium sessions with an allowlist and human handoff.

This is infrastructure code, **not a provisioned Oracle tenancy or running VM**. OCI account verification, home-region selection, A1 capacity and instance creation must be completed in the user's OCI account. Ampere A1 Always Free capacity is not guaranteed in every region. Free-tier limits and service terms apply; this is not a zero-cost or zero-downtime guarantee.

## Provision the VM

1. In OCI Console, create an eligible Ubuntu Ampere A1 VM in your home region. A 2–4 OCPU, 8–16 GB RAM allocation is a reasonable starting point if your free-tier quota and regional capacity permit it.
2. Use a dedicated SSH key. Retain the public key in OCI; keep the private key out of chat and source control.
3. Apply `cloud-init.yaml` as instance user data. It installs Docker and Compose, configures UFW, opens SSH/HTTP/HTTPS and adds the default `ubuntu` user to the Docker group.
4. In the OCI network security list/NSG, allow TCP 22 only from your trusted IP, and TCP 80/443 for Caddy. Do not expose renderer port 8080 or browser port 8081.
5. Create two DNS A records pointing to the VM: one for the renderer and one for the browser service.
6. Create a least-privilege Cloudflare R2 S3 access key for the media bucket. Restrict it to the required bucket and operations.
7. Set a long random renderer bearer token and a separate long random browser bearer token. Configure narrow host allowlists. Never commit the environment file.

The Compose stack keeps the application containers private to the Docker network. Caddy terminates HTTPS for both domains. The browser service runs in its own container and has a short-lived in-memory session store.

## GitHub Actions secrets

Add these repository secrets:

- `OCI_HOST`: VM public IPv4 address or DNS name.
- `OCI_USER`: Ubuntu VM user, usually `ubuntu`.
- `OCI_SSH_PRIVATE_KEY`: private key matching the public key installed on the VM.
- `OCI_SSH_KNOWN_HOSTS`: verified known-hosts entry for the VM. Verify its fingerprint through a trusted OCI console path before storing it.
- `OCI_GHCR_TOKEN`: GitHub PAT with `read:packages` permission, used by the VM to pull private GHCR images.
- `OCI_RENDERER_ENV`: newline-separated service environment file containing at least:

```dotenv
RENDERER_DOMAIN=render.example.com
BROWSER_DOMAIN=browser.example.com
RENDERER_BEARER_TOKEN=<long-random-token>
BROWSER_BEARER_TOKEN=<different-long-random-token>
ALLOWED_SOURCE_HOSTS=<allowed-source-hosts-comma-separated>
BROWSER_ALLOWED_HOSTS=<allowed-browser-hosts-comma-separated>
R2_ENDPOINT=https://<cloudflare-account-id>.r2.cloudflarestorage.com
R2_BUCKET=jopearl-ai-media
R2_ACCESS_KEY_ID=<bucket-access-key>
R2_SECRET_ACCESS_KEY=<bucket-secret>
```

Also add repository secrets `RENDERER_DOMAIN` and `BROWSER_DOMAIN` for the post-deployment health checks. Do not put real tokens, SSH keys or R2 credentials in chat or commit them to GitHub files.

## Deploy

The image workflows build and publish:

- `ghcr.io/kyleel2249/jp-ai-media-renderer:latest`
- `ghcr.io/kyleel2249/jp-ai-browser-worker:latest`

After both image builds succeed and the VM/DNS/security-list setup is complete, run **Actions → Deploy Jopearl renderer to Oracle Cloud VM → Run workflow**. The workflow copies the Compose and Caddy files, installs the protected environment file, pulls both images, starts the containers and checks both HTTPS health endpoints.

## Connect Cloudflare Workers

After the deployment health checks pass, configure Worker variables:

- `MEDIA_RENDER_SECONDARY_URL=https://<RENDERER_DOMAIN>`
- `BROWSER_WORKER_URL=https://<BROWSER_DOMAIN>`

Configure Worker secrets:

- `MEDIA_RENDER_TOKEN`: exactly the same value as `RENDERER_BEARER_TOKEN`.
- `BROWSER_WORKER_TOKEN`: exactly the same value as `BROWSER_BEARER_TOKEN`.

The Worker can try a configured primary renderer first and fall back to the OCI secondary when the primary is unavailable or returns a server error. If no primary renderer URL is configured, it uses the OCI endpoint directly. OCR and video audio extraction use the same authenticated renderer routing. Browser sessions use the OCI browser endpoint; they are not currently replicated between browser instances.

Keep `MEDIA_VIDEO_ENABLED=false` until authenticated rendering, private R2 output retrieval, OCR, resource limits and failover have been tested. Enabling it also exposes the configured Replicate video-generation route, which can incur external provider charges. `AI_VISION_ENABLED` and `AI_AUDIO_TRANSCRIPTION_ENABLED` are separate Cloudflare Worker settings and remain opt-in.

## Operational limitations

- OCI capacity and Always Free eligibility are controlled by Oracle and may change.
- A single OCI VM is a secondary compute target, not a highly available cluster.
- Renderer requests have bounded duration, upload size and output size. Worker fallback is implemented but has not been exercised against a provisioned VM yet.
- Browser sessions are isolated by browser context and user ID, limited to two per user and eight globally, and expire after a short TTL. Session state is in memory and is lost on container restart; there is no durable browser session recovery or cross-VM failover.
- Browser navigation is restricted to `BROWSER_ALLOWED_HOSTS`. Keep this list narrow where possible. Setting `BROWSER_ALLOWED_HOSTS=*` permits public HTTPS browsing across domains, while DNS checks still reject private/local IP destinations; this broader mode increases exposure and is not the default recommendation. Do not use the service for payments, trading, banking, credentials or other high-impact actions.
- The OCR pipeline currently uses Tesseract English data and is limited to eight pages per upload by the Worker path. Multilingual OCR and layout-faithful extraction remain future work.
- No OCI VM has been created or deployed from this repository. No live failover or remote R2 integration test can be claimed until you configure the OCI account, secrets, DNS and network rules.
