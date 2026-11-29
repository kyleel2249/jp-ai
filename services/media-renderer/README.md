# Jopearl isolated FFmpeg renderer

A separate, non-Cloudflare media worker intended for an Oracle Cloud Always Free VM or another Docker host. It runs one render at a time, as a non-root user, in a temporary directory, with bounded downloads, render duration, dimensions and subprocess timeout. It accepts only HTTPS source hosts explicitly listed in `ALLOWED_SOURCE_HOSTS`; redirects are rejected. The API is bearer-token protected.

## Required configuration

- `RENDERER_BEARER_TOKEN`: long random secret (at least 32 bytes).
- `R2_ENDPOINT`: Cloudflare R2 S3 endpoint, e.g. `https://<account-id>.r2.cloudflarestorage.com`.
- `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: dedicated R2 credentials scoped to the media bucket.
- `ALLOWED_SOURCE_HOSTS`: exact R2/custom media host suffixes used for short-lived signed source URLs.

Never expose the renderer publicly without TLS. Put it behind a reverse proxy with HTTPS and firewall port 8080 to localhost/private ingress. Do not place secrets in Git. Do not use user-controlled URLs or public arbitrary hosts. The first version transcodes one source clip; it is not a generative video model or a multi-clip editor.

## Local/Docker validation

```sh
docker build -t jopearl-media-renderer .
docker run --rm -p 8080:8080 --env-file .env jopearl-media-renderer
curl -fsS http://127.0.0.1:8080/health
```

## API

`POST /v1/render` with bearer auth and JSON `{ "source_url": "short-lived signed HTTPS URL", "output_key": "users/<opaque-id>/renders/<job-id>.mp4", "duration_seconds": 30, "width": 1280, "height": 720 }`. Returns the R2 object key, not a public URL. A separate authenticated API must mint private download URLs.
