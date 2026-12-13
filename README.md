# SkillSwap

SkillSwap is a skill exchange marketplace. The application is being built incrementally; see [the progress tracker](context/progress-tracker.md) for the current scope and verified status.

## Local development

Use Node.js 24 LTS and npm. Install dependencies with `npm ci`, then run `npm run dev` and open http://localhost:3000. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm`.

Copy `.env.example` to `.env.local` when configuring the relevant services. Do not commit credentials. To exercise the authentication APIs locally, set `APP_URL=http://127.0.0.1:3000`, set `JWT_SECRET` to a secret of at least 32 bytes, and run `npm run dev:auth`. This starts a loopback-only proxy on port 3000 and a Next.js server on port 3001. The proxy signs the client IP for rate limiting; requests directly to the Next.js port cannot use the authentication APIs. The regular `npm run dev` command does not provide a trusted client IP, so those APIs fail closed there. All mutation requests must include the configured same-origin `Origin` header.

Registration and security-email requests queue messages in the database. The protected `/api/v1/internal/jobs` endpoint processes up to five security messages per request. For local delivery, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, an approved `SMTP_FROM`, and a `CRON_SECRET` of at least 32 bytes. Start `npm run dev:auth`, then explicitly run `npm run email:process`. This sends eligible queued emails; the manual runner only accepts a local `APP_URL`. Port 465 uses implicit TLS; other ports require STARTTLS. SMTP acceptance does not prove inbox delivery. Nothing schedules the job automatically. SMTP does not guarantee provider-side deduplication: an uncertain timeout or expired lease can result in a duplicate, even though retries use a stable Message-ID. Confirm provider settings and scheduling before relying on delivery. On Vercel, authentication uses the platform's `x-vercel-forwarded-for` header; verify the deployment's proxy setup before enabling public access.

## Database foundation

Install and start PostgreSQL locally. Create separate empty databases named `skill_swap_dev` and `skill_swap_dev_test`; the same local PostgreSQL account must be able to connect to both and apply migrations to the test database. Set only `DATABASE_URL` in `.env.local`, for example `postgresql://USER:PASSWORD@localhost:5432/skill_swap_dev`. Percent-encode special characters in usernames and passwords. Do not paste credentials into chat or commit them.

The application requires TLS via `sslmode` for non-local hosts and limits each local Prisma pool to five connections. For Neon, configure the pooled application connection and verify its TLS and connection limits. Prisma recommends a direct connection for migrations: when production migration is explicitly authorized, supply that direct URL temporarily to the migration process instead of changing or adding a persistent application variable. Neon connectivity and production migration settings have not yet been verified.

`npm install` generates Prisma Client; `npm run db:validate` validates the schema and `npm run db:generate` regenerates the client. The initial migration has been applied to both the isolated local test database and the local development database with approval. Apply future migrations only after explicit approval and only to the intended database; never run a reset on development or production data. After approval, `npm run db:migrate:test` derives the local test database name by appending `_test` to the development database name and applies the migration there; `npm run db:migrate:dev` targets the local development database. Both commands reject remote targets. Integration tests require the test migration and clean up their own fixtures. These commands do not create or reset databases.

`prisma/seed-catalog.ts` provides an idempotent catalog seed helper for explicitly supplied data; no seed is run automatically and the full synthetic demo seed remains planned for unit 13. The helper's idempotence is covered by the database integration test.

To create a local administrator explicitly, set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `JWT_SECRET` in the environment or `.env.local`, then run `npm run seed:admin`. The command only connects to a local PostgreSQL database and is disabled when `NODE_ENV=production`. It creates an unverified account named Administrator and queues a verification email; process that email as described above. An existing admin is left unchanged, and an existing member is never promoted. Remove the seed credentials from the environment when finished. This local command does not seed a remote or production database.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` before advancing to another unit of work.
