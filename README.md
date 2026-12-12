# SkillSwap

SkillSwap is a skill exchange marketplace. The application is being built incrementally; see [the progress tracker](context/progress-tracker.md) for the current scope and verified status.

## Local development

Use Node.js 24 LTS and npm. Install dependencies with `npm ci`, then run `npm run dev` and open http://localhost:3000. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm`.

Copy `.env.example` to `.env.local` when configuring the relevant services. Do not commit credentials. The application does not yet use email.

## Database foundation (in progress)

Install and start PostgreSQL locally. Create separate empty databases named `skill_swap_dev` and `skill_swap_dev_test`; the same local PostgreSQL account must be able to connect to both and apply migrations to the test database. Set only `DATABASE_URL` in `.env.local`, for example `postgresql://USER:PASSWORD@localhost:5432/skill_swap_dev`. Percent-encode special characters in usernames and passwords. Do not paste credentials into chat or commit them.

The application requires TLS via `sslmode` for non-local hosts and limits each local Prisma pool to five connections. For Neon, configure the pooled application connection and verify its TLS and connection limits. Prisma recommends a direct connection for migrations: when production migration is explicitly authorized, supply that direct URL temporarily to the migration process instead of changing or adding a persistent application variable. Neon connectivity and production migration settings have not yet been verified.

`npm install` generates Prisma Client; `npm run db:validate` validates the schema and `npm run db:generate` regenerates the client. The initial migration has been applied and tested on the isolated local test database; the local development database is awaiting migration approval. Apply migrations only after explicit approval and only to the intended database; never run a reset on development or production data. After approval, `npm run db:migrate:test` derives the local test database name by appending `_test` to the development database name and applies the migration there; `npm run db:migrate:dev` targets the local development database. Both commands reject remote targets. Integration tests require the test migration and roll their fixtures back. These commands do not create or reset databases.

`prisma/seed-catalog.ts` provides an idempotent catalog seed helper for explicitly supplied data; no seed is run automatically and the full synthetic demo seed remains planned for unit 13. The helper's idempotence is covered by the database integration test.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` before advancing to another unit of work.
