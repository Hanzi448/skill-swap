# Architecture Context
## Stack
| Layer | Technology | Role |
|---|---|---|
| Framework | Next.js App Router + TypeScript | Full-stack, REST route handlers |
| UI | Tailwind, shadcn/ui, Lucide, Motion | Responsive design |
| Auth | JWT, bcrypt, HttpOnly cookies | Access and rotating refresh sessions |
| Database | PostgreSQL, Prisma | Relational persistence; local PostgreSQL and Neon in production |
| Validation | Zod | Server boundary schemas |
| Email | SMTP | Transactional email over TLS |
| Tests | Vitest, Playwright, Postman | Unit/integration/E2E/manual |
| Hosting | Localhost and Vercel | Node runtime, external PostgreSQL |
## System boundaries
`src/app/` pages/layouts and `api/v1/` route handlers; `src/features/` domain UI and services; `src/components/ui/` primitives; `src/lib/server/` auth, database, email, jobs; `src/lib/validation/` schemas; `prisma/` migrations and seed; `tests/` unit/integration/e2e. Server components call services directly, not internal HTTP. Client components use typed API wrappers. No separate Express service.
## Storage model
PostgreSQL stores relational records, token hashes, notification outbox and audit trail. Images use Cloudinary (approved 15 Dec 2026), not local Vercel disk; store URL/key and metadata only. Until configured, image enhancement remains blocked, not faked. Portfolio links are core. Matching is computed on demand; no stale matches table required.

Image uploads reserve a `MediaAsset` record before contacting Cloudinary. Attaching an uploaded image and queuing its predecessor for deletion happen in one database transaction; abandoned reservations are eligible for delayed cleanup. The protected job leases and retries cleanup in bounded batches. The scheduler cadence, provider timeout ambiguity and Cloudinary cache invalidation affect how soon physical deletion completes. No user-supplied Cloudinary keys are accepted.
## Auth and access model
Access JWT 15 minutes; opaque refresh token 7 days, hashed at rest and rotated transactionally. Cookies HttpOnly, Secure in production, SameSite=Lax, scoped paths; check Origin on mutations, including auth. Validate signature, issuer, audience, expiry, an active refresh-session family and current account status/role on protected requests. Revoke refresh family on reuse, logout, suspension or password reset. Seed admin only via explicit secure env; no public admin registration. bcrypt cost 12 subject to measured runtime; enforce 8-character minimum and bcrypt 72-byte maximum. Verification/reset tokens random, hashed, single-use, expiry 24h/30min. Generic auth errors and persistent rate limiting. Never return password/token hashes. Contact details visible only to accepted counterpart while agreement remains active or completed; no public email.
## Invariants
1. All mutations validate actor, ownership, status and input on server. No client-only authorization.
2. Scheduling locks both member rows in ascending ID order inside one PostgreSQL transaction, checks current confirmed intervals, then writes; every booking/reschedule/cancel path uses same lock protocol. Retry deadlocks boundedly.
3. Proposal revisions immutable; only current revision actionable. Completion requires both participants after end time. Reviews unique per session/reviewer.
4. Domain change and in-app event/outbox write atomic; email sent after commit, never within transaction. No long-running request jobs.
5. No secrets in source, logs or client bundle; no production data in tests. No destructive migration without approval.
6. No mock data in production flows; no hidden feature failures. UTC instants, IANA timezone for recurring availability.
## Environment and deployment
Use npm lockfile, supported Node LTS compatible with chosen Next/Prisma versions; pin actual versions during initialization. Windows-compatible commands. Required env: DATABASE_URL, JWT_SECRET, APP_URL, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, CRON_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD (seed only); optional storage credentials after provider decision. Document .env.example without values. Separate dev/test/preview/prod DBs; derive an isolated local test database from the development connection without adding a second persistent URL. Use TLS for remote DB, reuse Prisma client per process, and bound pool size to provider limits. Run migrations explicitly with approval, not on every serverless invocation. Neon production migrations may need a direct connection provided temporarily instead of the pooled application URL. Vercel Node runtime for Prisma/bcrypt; dynamic private pages, no shared caching of user data. Protected cron endpoint processes bounded outbox/reminder batches; verify plan cadence and configure external scheduler if needed. Local manual job runner for testing. Backup/restore using provider tooling or PostgreSQL tools; test restore on nonproduction. Verify sender, production env, migration, smoke tests before release. No automatic deploy.

PostgreSQL application, seed and isolated test connections explicitly set their session timezone to UTC. This is required for correct timestamp binding with the installed Prisma PostgreSQL adapter; verify the setting on the actual production connection as part of unit 14. Do not reinterpret or rewrite existing timestamps without first assessing their origin.
