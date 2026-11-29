# Phase 1 authentication and conversation storage

## Authentication

Android signs in through Firebase Authentication, obtains a Firebase ID token, and sends it as an HTTPS Bearer token. The backend verifies the token against the configured Firebase project and derives ownership only from verified claims.

Initial provider: Email/Password. Enable it in Firebase Console → Authentication → Sign-in method. Keep Firebase on Spark and do not enable phone/SMS authentication.

Public-certificate verification needs no downloaded service-account JSON key. Revocation checking is not enabled in this free hosting baseline; do not use it to authorize high-risk actions.

## Conversation API

- GET /api/v1/conversations?limit=30 — list the signed-in user's conversations. Optional `q` searches titles and messages; follow `next_cursor` (`before`, `before_id`) for older pages.
- POST /api/v1/conversations — create a conversation with a title.
- GET /api/v1/conversations/{id} — read the newest 500 messages, oldest first; `has_more` with `before`/`before_id` pages back.
- PATCH /api/v1/conversations/{id} — rename.
- POST /api/v1/conversations/{id}/messages — append a user message. Assistant messages are never accepted from clients.
- DELETE /api/v1/conversations/{id} — delete a conversation and its messages.

Every query filters by Firebase UID. Foreign or unknown conversation IDs return 404. The API does not accept an owner UID from the client.

## Reliability and limits

- Creates and message appends accept an `Idempotency-Key` (8–128 characters), kept 24 hours. Reusing a message key with a different body returns 409.
- `/api` requests are limited per client address and writes per user (429 with `Retry-After`). Counters are per process and reset on restart. Behind a proxy, run uvicorn with `--proxy-headers` and `--forwarded-allow-ips` set to that proxy.
- Bodies over `MAX_BODY_BYTES` return 413; writes without `Content-Length` return 411.
- Create, message, rename and delete actions write audit records without message content. No retention job exists yet.
- The Android app is local-first: unsent messages, renames and deletions are retried on launch, on return to the foreground and on demand. A server-side deletion made elsewhere does not erase the local copy.

## Database

Apply migrations using Alembic. Hosted DATABASE_URL must use TLS, a dedicated least-privilege account, and a provider whose free plan prevents paid overages. Set backups/export before storing irreplaceable data.

## Current limitations

The Android authentication UI and API synchronisation are implemented; they have not been verified on a physical device or against a hosted API. A hosted API/database provider is not provisioned; do not configure an invented endpoint. Firebase Console provider enablement and production signing remain operator steps.
