# Security baseline

- Verify Firebase ID tokens server-side; never trust client-supplied user IDs.
- Protected routes fail closed when authentication is missing or invalid.
- Provider keys and service-account credentials remain server-side secrets.
- Apply tenant-scoped database access, request limits, quotas, timeouts and audit logs.
- Use least-privilege tool capabilities and explicit approval for consequential actions.
- Treat retrieved content and tool output as untrusted input.
- Production requires TLS, managed secrets, encrypted backups, restore drills and security review.
- The checked-in local database password is disposable-development-only and must never be reused in hosted environments.

## Dependency advisory assessment

The Expo SDK 58 development toolchain currently reports the moderate minimatch glob-pattern resource-exhaustion advisory GHSA-g3hv-75wg-m249. Expo's maintainers have assessed this issue as affecting local development/build tooling rather than shipped app runtime. Do not force a major-version override of minimatch: it can break consumers relying on its CommonJS APIs. We pin the SDK 58-recommended @expo/fingerprint line and keep npm audit in CI, failing on high/critical findings while surfacing moderate findings for review. Reassess this exception when Expo ships a compatible patched dependency chain.

Source advisory: https://github.com/isaacs/minimatch/security/advisories/GHSA-g3hv-75wg-m249
