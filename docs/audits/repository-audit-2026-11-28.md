# Repository audit — 2026-11-28

## Scope

Reviewed the complete tracked source tree on branch `phase1-free-auth-storage` (67 tracked entries at audit start): Android app/config/plugin/workflows, backend application and database layer, migrations, tests, Docker/Compose, Terraform, documentation, and the npm lockfile structure. The 226 KB npm lockfile was parsed for lockfile version, root dependency declarations, package entries and git-based dependencies. Generated native Android output and credentials are intentionally excluded from Git.

## Executive assessment

Jopearl AI is a sound early foundation, not yet a complete or production-ready AI assistant. The Android UI is a welcome screen. Authentication UI/session persistence, Android-to-API conversation sync, provider routing, agents, tools, memory retrieval, multimodal features, compliant hosted persistence, and production signing are not implemented. Documentation must not imply these capabilities are live.

The strict $0 rule is a hard architecture constraint. No billing account, paid cloud runtime, paid managed database, or auto-upgrade path may be introduced. Firebase Spark and public-repository GitHub Actions are the currently selected no-cost foundation. No production API/database is deployed.

## Findings and actions

| Area | Finding | Root cause / impact | Resolution |
|---|---|---|---|
| Android branding | Launcher and splash configuration referenced PNGs generated only inside CI. | The SVG favicon is not directly suitable as the native Android icon/splash asset. | CI now converts the shared SVG into the required PNG assets before Expo prebuild; Expo config applies launcher/adaptive icon and splash plugin. Release APK still requires successful build verification. |
| Splash dependency | Expo splash plugin was not in the app's declared dependencies or lockfile. | CI installed it dynamically, so local clean installs could not reliably resolve the plugin. | CI installs the SDK-compatible Expo module before config validation/build. A committed dependency/lockfile update remains a follow-up reproducibility improvement. |
| Android CI | Expo export failed while resolving the splash plugin. | Plugin package was missing at export/prebuild time. | Added SDK-matched installation to Android CI and APK workflow. Subsequent Android App CI passed through export on commit `16e1498`; latest changes are being retested. |
| Conversation input | Mobile clients could submit messages with role `assistant`. | API allowed user and assistant roles in the same public write endpoint. | Public message input now accepts only `user`; assistant output must come from trusted server-side orchestration. Regression tests added. |
| Conversation titles | Whitespace-only titles passed minimum-length validation then were stripped to empty. | Validation ran before normalization. | Added title normalization and explicit blank-title rejection with tests. |
| Conversation ordering | Appending a message did not update the parent conversation timestamp. | The message insert did not touch `conversations.updated_at`. | Parent activity timestamp is updated atomically with message insertion. |
| Profile creation | Simultaneous first conversation requests could race to insert the same user profile. | Read-then-insert profile creation was not concurrency-safe. | Replaced with PostgreSQL upsert on Firebase UID. Backend CI is validating this change. |
| Cloud cost safety | Active Terraform definitions could provision Cloud Run, Cloud SQL, Memorystore, Artifact Registry, Secret Manager, networking and storage. | The initial cloud architecture predated the permanent $0 restriction; a README warning alone was not a hard guard. | Removed executable Terraform resource files, replaced deployment instructions with a DO NOT APPLY policy, and changed infrastructure CI to fail if active `.tf` files reappear. Policy CI passed. |
| Firebase setup docs | Secret instructions mentioned a Base64 encoder while saying raw JSON was accepted. | Conflicting operator instructions. | Clarified that the complete raw `google-services.json` should be pasted directly into the named GitHub Actions secret. |
| Phase status docs | Phase 1 checklist described paid infrastructure provisioning as if it remained an intended action. | Documentation had not been reconciled with the strict $0 policy. | Rewrote Phase 1 status to distinguish implemented foundations from unimplemented app, AI, hosting and release capabilities. |

## Security review

- Firebase ID tokens are verified server-side; ownership is derived from verified UID claims.
- Conversation list/detail/delete operations are scoped to the authenticated UID; unknown or foreign conversation IDs return 404.
- Public message creation now accepts only user-role content; assistant messages must be created by trusted backend logic.
- Firebase token revocation checks are intentionally disabled because the current verifier uses public signing certificates without service-account credentials. This leaves a bounded revocation window until token expiry; do not authorize high-risk actions with this baseline.
- PostgreSQL schema has owner foreign keys and tenant-aware indexes, but database-level row-level security, retention/deletion automation, rate limiting and production restore drills remain pre-release requirements.
- Local Compose credentials are development-only and must never be reused in a hosted environment.
- No Firebase service-account key, model-provider secret, production database credential or signing key should be committed.

## CI and verification status

- Backend CI passed before the latest API hardening changes; a fresh run is in progress.
- Android App CI passed on commit `16e1498`, including TypeScript checks and Expo Android export. A fresh run is in progress after the latest audit fixes.
- Infrastructure Policy CI passed after removal of executable Terraform files; a fresh run is in progress after documentation updates.
- Android release APK build is pending. Do not claim launcher/splash branding is delivered in an installable APK until the current release build completes and its archive is inspected.
- No physical-device installation test has been performed.

## Recommended next implementation sequence

1. Complete and verify Android release APK generation, including Firebase Google Services configuration and native launcher/splash resources.
2. Commit `expo-splash-screen` as a direct app dependency with a matching lockfile entry so local and CI installs are deterministic.
3. Implement Firebase Email/Password sign-up, sign-in, sign-out, password reset and persistent React Native auth state.
4. Implement safe Firebase ID-token handoff to the FastAPI API and authenticated conversation sync.
5. Select a no-card/no-overage hosting and database provider only after official terms are rechecked; otherwise keep cloud sync explicitly disabled.
6. Add API rate limits, database RLS or equivalent least-privilege tenant enforcement, retention/export controls and stronger cross-tenant integration tests.
7. Build model-provider adapters with explicit per-provider usage caps and fail-closed behaviour at zero budget; then add orchestration and specialist agents.
8. Add protected production signing only after the user can safely preserve the keystore and credentials.

## $0 guardrail

Never attach billing or use pay-as-you-go services. If a free quota is exhausted, pause the affected feature and explain why. Do not silently upgrade, bill, or claim unlimited free inference/storage.

## Follow-up audit — 2026-11-29

Re-ran every suite from a clean clone: backend (pytest, ruff), Cloudflare Worker (tsc, node tests), Android (tsc, node tests, `npm ci`), plus YAML validation of all workflows/compose files and a secret-pattern scan of tracked files (none found).

| Area | Finding | Cause | Resolution |
|---|---|---|---|
| Backend test | `test_conversation_create_validates_title` returned 503 instead of 422. | Route dependencies (database session) resolve before body validation; the test predated the DB dependency and ran with no database configured. | Test now overrides `get_db_session` with a stub so the validation path is exercised. Behaviour of the API is unchanged. |
| Android lockfile | `npm ci` failed: `expo-document-picker`, `expo-file-system`, `expo-image-manipulator`, `expo-sharing` missing from `package-lock.json`. | Dependencies were added to `package.json` without refreshing the lock. | Lockfile regenerated; `npm ci`, typecheck (clean) and 38 tests pass. |
| Worker lockfile | `workers/` had no committed lockfile (CI generated one each run). | Non-reproducible installs. | `package-lock.json` committed; generated files (`worker-configuration.d.ts`, `.test-dist`, `*.egg-info`) added to `.gitignore`. |
| Browser worker | Expired sessions closed only the browser context, leaking Chromium and Playwright processes. | `owned()` cleanup differed from the create/close paths. | One `dispose()` helper releases context, browser and Playwright (each step best-effort) and is used everywhere. |
| Browser worker | URL guard called blocking `socket.getaddrinfo` on the event loop, including for every sub-request. | Sync helper used inside async handlers and the Playwright route guard. | `safe_url_async()` runs the check in a worker thread. |
| Browser worker | Non-numeric scroll distance caused HTTP 500. | Unvalidated `int()`. | Returns 422 `scroll_distance_must_be_integer`. |
| Browser worker CI | Image was built and pushed with no tests. | No test job existed. | Added 12 unit tests (URL guard, allowlist, private-DNS blocking, session cleanup, owner isolation) and a CI step that runs them before the build. |
| Media renderer | Unused `time` import. | Dead import. | Removed. |

### Known limitations (not changed)
- The browser worker validates DNS before navigation, but Chromium resolves again, so a DNS-rebinding window remains; run it on an isolated network without access to internal services.
- Session creation holds a global lock during browser launch and first navigation (up to ~20 s), which serialises session creation.
- `services/*` contain remaining stylistic ruff findings and are not covered by repository lint CI.
- Media renderer checks only the host allowlist (redirects disabled); it does not re-check resolved IPs.
