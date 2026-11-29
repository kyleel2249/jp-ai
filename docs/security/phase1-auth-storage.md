# Phase 1 authentication and conversation storage

## Authentication

Android signs in through Firebase Authentication, obtains a Firebase ID token, and sends it as an HTTPS Bearer token. The backend verifies the token against the configured Firebase project and derives ownership only from verified claims.

Initial provider: Email/Password. Enable it in Firebase Console → Authentication → Sign-in method. Keep Firebase on Spark and do not enable phone/SMS authentication.

Public-certificate verification needs no downloaded service-account JSON key. Revocation checking is not enabled in this free hosting baseline; do not use it to authorize high-risk actions.

## Conversation API

- GET /api/v1/conversations?limit=30 — list the signed-in user's conversations.
- POST /api/v1/conversations — create a conversation with a title.
- GET /api/v1/conversations/{id} — read up to 500 messages.
- POST /api/v1/conversations/{id}/messages — append a user or assistant message.
- DELETE /api/v1/conversations/{id} — delete a conversation and its messages.

Every query filters by Firebase UID. Foreign or unknown conversation IDs return 404. The API does not accept an owner UID from the client.

## Database

Apply migrations using Alembic. Hosted DATABASE_URL must use TLS, a dedicated least-privilege account, and a provider whose free plan prevents paid overages. Set backups/export before storing irreplaceable data.

## Current limitations

The Android authentication UI and API synchronization still need to be wired and tested in the APK. A hosted API/database provider is not provisioned; do not configure an invented endpoint. Firebase Console provider enablement and production signing remain operator steps.
