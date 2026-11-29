# Oracle Cloud Always Free secondary compute

This is a deployment package, not a provisioned Oracle tenancy. Create an Always Free eligible Ampere A1 VM in your OCI home region (availability and capacity vary; Oracle may have no capacity). Apply cloud-init, configure SSH keys and security lists, then deploy the renderer through Docker. The Compose file binds the app to loopback; terminate TLS with a reverse proxy and keep port 8080 private.

1. Create the VM in the OCI Console and attach a minimal security list (SSH from your IP, HTTPS only).
2. Copy `cloud-init.yaml` as cloud-init user data.
3. Install the repository's renderer files under `/opt/jopearl-media-renderer`, build/pull the image and create a root-readable `.env` file.
4. Configure R2 credentials with least privilege, source-host allowlist and a random renderer bearer token. Never commit `.env`.
5. Configure DNS/TLS and a reverse proxy; test `/health`, authenticated render, object retrieval, restart and resource exhaustion.
6. Only then set the Worker secondary renderer URL and token as Cloudflare secrets/vars.

Always Free compute is subject to OCI eligibility, region capacity, account limits and service terms. This package does not guarantee always-on service, automatic failover or zero cost. The Worker must retain Cloudflare as the primary and fail closed if both renderers are unavailable.
