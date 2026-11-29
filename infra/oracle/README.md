# Oracle Cloud Always Free secondary compute

This is a deployment package, not a provisioned Oracle tenancy. Create an Always Free eligible Ampere A1 VM in your OCI home region (availability and capacity vary; Oracle may have no capacity). Apply cloud-init, configure SSH keys and security lists, then deploy the renderer through Docker. The Compose file binds the app to loopback; terminate TLS with a reverse proxy and keep port 8080 private.

1. Create the VM in the OCI Console and attach a minimal security list (SSH from your IP, HTTPS only).
2. Copy `cloud-init.yaml` as cloud-init user data.
3. Install the repository's renderer files under `/opt/jopearl-media-renderer`, build/pull the image and create a root-readable `.env` file.
4. Configure R2 credentials with least privilege, source-host allowlist and a random renderer bearer token. Never commit `.env`.
5. Configure DNS/TLS and a reverse proxy; test `/health`, authenticated render, object retrieval, restart and resource exhaustion.
6. Only then set the Worker secondary renderer URL and token as Cloudflare secrets/vars.

Always Free compute is subject to OCI eligibility, region capacity, account limits and service terms. This package does not guarantee always-on service, automatic failover or zero cost. The Worker must retain Cloudflare as the primary and fail closed if both renderers are unavailable.

## GitHub-driven deployment

After the VM exists, add these repository Actions secrets:

- `OCI_HOST`: VM public IPv4 address or DNS name.
- `OCI_USER`: default Ubuntu image user (commonly `ubuntu`).
- `OCI_SSH_PRIVATE_KEY`: private key matching the VM's authorized public key.
- `OCI_SSH_KNOWN_HOSTS`: verified `known_hosts` entry for the VM; obtain the host key fingerprint from a trusted OCI console path and verify it before storing this value.
- `OCI_GHCR_TOKEN`: GitHub PAT with `read:packages` to pull the renderer image.
- `OCI_RENDERER_ENV`: complete newline-separated environment file containing `RENDERER_DOMAIN`, `BROWSER_DOMAIN`, `RENDERER_BEARER_TOKEN`, `BROWSER_BEARER_TOKEN`, `BROWSER_ALLOWED_HOSTS`, `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`.
- `RENDERER_DOMAIN` and `BROWSER_DOMAIN`: separate DNS names pointing to the OCI VM; create both DNS A records before deployment.

Run **Actions → Deploy Jopearl renderer to Oracle Cloud VM → Run workflow**. The job copies Compose/Caddy configuration, installs the secret env file, pulls the image, starts the services and verifies HTTPS health. After that, set Cloudflare Worker vars `MEDIA_RENDER_SECONDARY_URL=https://<RENDERER_DOMAIN>` and `MEDIA_VIDEO_ENABLED=true`, and secret `MEDIA_RENDER_TOKEN` to the same bearer token. Keep video rendering disabled until the HTTPS health check, authenticated render, private R2 download and failover test all pass. OCR routing is available independently once the renderer URL and token are configured.
