# Jopearl interactive browser worker

Separate Playwright/Chromium service for guarded interactive sessions and human handoff. It is protected by a shared bearer token, scopes sessions to an authenticated Jopearl user ID supplied only by the Worker API, limits two sessions per user, uses HTTPS host allowlists, blocks redirects only at navigation via the route guard, disables downloads and service workers, and expires sessions after a short TTL. Sensitive/submit-like clicks pause for explicit handoff approval.

The first version keeps live browser contexts in process memory; sessions are lost on container restart and are not durable across VM failover. Do not use it for banking, payments, trading, credential entry, or other high-impact actions. Never allow broad public-domain access; configure a narrow `BROWSER_ALLOWED_HOSTS` list.

Required env: `BROWSER_BEARER_TOKEN`, `BROWSER_ALLOWED_HOSTS`. Deploy behind Caddy and never expose port 8081 directly.
