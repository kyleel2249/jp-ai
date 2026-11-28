# Jopearl AI — strict $0 hosting architecture

## Non-negotiable billing policy

Jopearl AI must operate without a billing account, card-backed usage, pay-as-you-go resources, automatic paid upgrades, or surprise charges. Do not attach billing to Firebase. Do not deploy Google Cloud Run, Cloud SQL, Memorystore, Secret Manager, Artifact Registry, or other services requiring a billing-enabled Google Cloud project.

Use only no-cost plans that do not automatically charge when quotas are exceeded. If terms change, a payment method is required, or paid overages become possible, disable that integration until reviewed.

## Phase 1 topology

- Android: Expo / React Native.
- Identity: Firebase Authentication on Spark; Email/Password only initially. Do not use phone/SMS.
- API: FastAPI container; a no-card host must be verified before deployment. No production URL is assumed.
- Database: PostgreSQL-compatible free database only after card, pause/expiry, backup, data region and quota terms are verified. No provider is currently provisioned.
- CI: GitHub Actions on this public repository.
- Cache: no external Redis requirement in the minimum free deployment.
- Files: defer remote object storage until a no-billing provider is verified; do not claim attachment bytes are durable.

## Persistence

The API provides user-scoped conversations and messages in PostgreSQL. Run Alembic migrations before enabling the API. Hosted DATABASE_URL must use TLS. Use a dedicated least-privilege database user and never place credentials in Android or Git.

Free databases may pause, expire, or impose strict storage/compute limits. Export/back up data within the provider's free plan. A free tier is not an SLA. If storage is unavailable, stop writes and report an error; never silently switch to volatile memory and claim persistence.

## API security

- Verify Firebase ID-token signature, issuer, audience, expiry and subject on every protected request.
- Scope every conversation and message query by verified Firebase UID.
- Return 404 for records not owned by the caller.
- Never accept client-supplied UID as ownership authority.
- Bound message size and restrict roles.
- Keep provider keys and database credentials server-side.
- Use HTTPS and narrow CORS origins.
- Current verifier uses public signing certificates and no service-account key. Revocation checks are not enabled; revisit before high-risk actions.

## Hosting gate

Before production, confirm from official provider terms: no card, no paid overages, no automatic upgrade, explicit retention, acceptable data region, known sleep/cold-start behavior, and free backups/export. If any condition fails, do not deploy. Keep backend testable and cloud sync disabled until compliant hosting is available.

## Signing

Current release workflow signs with a generated debug key and is test-installable only. Production/update signing needs a dedicated upload keystore and passwords stored as protected GitHub Actions secrets. Never commit keystore or passwords. Preserve package ID com.jpai.platform and keep the keystore securely offline.
