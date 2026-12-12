# Progress Tracker
Update after every meaningful implementation change.
## Current Phase
Application foundation initialized. An existing Git repository contains the context package. Deadline 17 Dec 2026.
## Current Goal
Implement registration, authentication and the email outbox foundation (unit 03).
## Completed
- Context package committed in the existing Git repository before implementation.
- 01: Next.js 16.5.1 / React 19.3.1 / TypeScript / Tailwind 4.3.3 foundation, shadcn configuration, basic responsive shell, scripts, environment example and CI workflow added. Impeccable installed project-locally at Hanzala's request.
- 02: Prisma/PostgreSQL foundation, initial migration, isolated local test database, database constraints and catalog seed mechanism verified.
## In Progress
- 03: Authentication foundation started; rate-limit thresholds are awaiting Hanzala's decision.
## Next Up
Execute first unchecked unit only per open-ended session. Each unit includes relevant tests, lint/typecheck/build and tracker update.
- [x] 01 Initialize Next.js TypeScript repo, Tailwind/shadcn, scripts, env example, basic shell and CI configuration; no remote creation/push.
- [x] 02 Configure Prisma/PostgreSQL, core schema migrations and isolated test DB; verify constraints and seed mechanism.
- [ ] 03 Registration/login/logout, verification/reset, refresh, rate limits and secure admin seed; email adapter/outbox foundation.
- [ ] 04 Profile/onboarding, skills/categories, portfolio links and availability.
- [ ] 05 Marketplace CRUD, public discovery/search and bookmarks.
- [ ] 06 Reciprocal matching and explanations.
- [ ] 07 Proposal negotiation/history and expiry.
- [ ] 08 Session scheduling, locking, rescheduling, cancellation and mutual completion.
- [ ] 09 Reviews and publication rules.
- [ ] 10 Notifications, email outbox retries, preferences and reminders.
- [ ] 11 Reports, admin moderation, audit, appeals and analytics.
- [ ] 12 Media enhancements after provider approval; verify all approved enhancement gaps.
- [ ] 13 UI polish, responsive/accessibility audit, full synthetic demo seed and E2E/security/performance checks.
- [ ] 14 Vercel deployment preparation, production migration plan and smoke test after explicit authorization.
- [ ] 15 Final demo/viva notes, acceptance evidence and unresolved limitations.
## Open Questions
- Authentication rate-limit policy: attempts per email/IP and time window for login, registration, verification and password-reset requests; Hanzala has been asked.
- Neon connection limits, production TLS and direct migration connection details.
- Resend verified sender/domain and credentials; production scheduler cadence/plan.
- Object storage provider for image enhancements; no fake uploads.
- Instructor approval for stack change and sole-developer arrangement not verified.
- GitHub repository URL, exact runtime/package versions and Vercel project not established.
- Google OAuth optional and deferred; no implementation without explicit approval.
- Impeccable's engine launcher could not create its user-cache directory in the sandbox; its written design guidance was used directly. Enable its engine later for automated detector and capture commands.
## Architecture Decisions
11 Dec 2026: Next.js full-stack, TypeScript, Prisma/MySQL, Resend, private GitHub, localhost + Vercel, premium dual theme; Hanzala sole developer. Core FRs before enhancements. On-demand matching; ordered row locks for scheduling; transactional outbox for email. Additional implementation defaults documented in business-rules.md and architecture.md.
12 Dec 2026: Hanzala chose PostgreSQL locally and Neon PostgreSQL in production, replacing the prior MySQL choice. The application uses one DATABASE_URL per environment; database tests stay isolated.
## Session Notes
Suggested schedule: 12 Dec setup/auth; 13 Dec profiles/marketplace; 14 Dec matching/proposals; 15 Dec sessions/reviews/notifications/moderation; 16 Dec polish/tests/deploy; 17 Dec demo. Aggressive target, not a guarantee; report scope/time blockers rather than skip tests.
12 Dec 2026, unit 01: `npm run lint`, `npm run typecheck`, and `npm run build` passed on Node 24.11.1; the build needed network access to fetch Geist fonts. `npm run test`, `npm run test:integration`, and `npm run test:e2e` passed with no test files present. Playwright/Edge smoke checks returned HTTP 200 with no horizontal overflow at 1440px light and 360px dark; visual review passed for this shell. CI has not run remotely. Full WCAG, cross-browser, persistent theme selection, and feature tests are future work. ESLint 9.39.5 was selected to satisfy Next's plugin peer dependencies; npm marks this version unsupported, so revisit when those plugins support the current ESLint release.
12 Dec 2026, unit 02 in progress: Prisma 7.10.0 schema validation and client generation passed; initial MySQL migration and CHECK constraints drafted, but no database migration was applied. Lint, typecheck, two URL safety unit tests and build passed; E2E completed with no tests. Integration tests fail at setup because DATABASE_URL and TEST_DATABASE_URL are missing; migration application requires explicit approval. MySQL constraints, indexes/EXPLAIN, remote TLS configuration and catalog seed idempotence remain unverified. The full synthetic demo seed remains in unit 13. Do not mark unit 02 complete until the migration and checks are verified on separate nonproduction databases.
12 Dec 2026, unit 02 PostgreSQL conversion: the unapplied MySQL draft was replaced with a PostgreSQL schema and migration. Prisma schema validation and client generation, lint, typecheck, two URL safety unit tests and build passed; E2E completed with no tests. PostgreSQL integration tests stop at setup because DATABASE_URL is missing and no local PostgreSQL installation was found in the usual location. The migration, checks, EXPLAIN index plans and catalog seed helper remain unverified against PostgreSQL; no migration was applied. Tests derive a distinct local _test database from the single application DATABASE_URL and reject remote targets. Await local PostgreSQL setup, DATABASE_URL and explicit approval to apply the draft migration to the isolated test database. Neon connectivity and direct migration settings remain unverified.
12 Dec 2026, unit 02 connection check: the configured local PostgreSQL 18 server is reachable; both skill_swap_dev and skill_swap_dev_test have zero public tables. The test database is separate from the development database. Awaiting explicit approval before applying the draft migration to skill_swap_dev_test; no database migration has been run.
12 Dec 2026, unit 02 test verification: with Hanzala's approval, applied the initial migration to the isolated local skill_swap_dev_test database. All six PostgreSQL integration tests passed, including CHECK/unique/foreign-key constraints, EXPLAIN index plans and catalog seed idempotence. The local skill_swap_dev database has not been migrated; awaiting separate explicit approval. Neon connectivity, production TLS and direct migration settings remain unverified.
12 Dec 2026, unit 02 completed: with Hanzala's separate approval, applied the initial migration to local skill_swap_dev; Prisma migration status reports the schema up to date. Schema validation, lint, typecheck, two unit tests, six isolated PostgreSQL integration tests and build passed. E2E completed with no test files. Neon connectivity, production TLS and direct migration settings remain unverified; the full synthetic demo seed remains in unit 13.
12 Dec 2026, unit 03 in progress: added server-only password/opaque-token and access-JWT primitives, strict authentication input schemas and unit tests. Twelve unit tests, six existing PostgreSQL integration tests, lint, typecheck and build passed. Authentication endpoints, refresh rotation, persistent rate limiting, email delivery/outbox, admin seed and UI remain to be implemented and verified; no new endpoints are exposed. Awaiting the rate-limit policy decision above. npm audit reports five high-severity findings in the existing Prisma 7.10.0 dependency tree; its suggested fix changes Prisma versions and has not been applied.
12 Dec 2026, unit 03 continued: added server-only, database-backed refresh-session rotation and family replay revocation; token verification and password-reset consumption with session revocation; an atomic fixed-window rate-limit counter that requires an explicit policy; and transactional security-token/outbox queueing with encrypted token payloads. The security email sender, outbox worker, registration/login/refresh/logout endpoints, cookies/CSRF enforcement, admin seed and UI remain unimplemented. Public routes must not be exposed until the rate-limit policy is decided and enforced. Security email payloads depend on JWT_SECRET remaining available until queued messages are processed; a key-rotation strategy is needed before changing that secret with pending messages. No live emails were sent and no migration was applied. Twelve unit tests, thirteen isolated PostgreSQL integration tests, lint, typecheck and build passed; E2E ran with no tests. Unit 03 remains in progress.
