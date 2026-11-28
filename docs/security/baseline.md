# Security baseline

- Verify Firebase ID tokens server-side; never trust client-supplied user IDs.
- Protected routes fail closed when authentication is missing or invalid.
- Provider keys and service-account credentials remain server-side secrets.
- Apply tenant-scoped database access, request limits, quotas, timeouts and audit logs.
- Use least-privilege tool capabilities and explicit approval for consequential actions.
- Treat retrieved content and tool output as untrusted input.
- Production requires TLS, managed secrets, encrypted backups, restore drills and security review.
- The checked-in local database password is disposable-development-only and must never be reused in hosted environments.
