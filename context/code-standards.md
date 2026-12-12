# Code Standards
## General
Small single-purpose modules; fix root causes; no speculative abstractions, duplicated domain rules, fake endpoints or silent catches. Use conventional commits (suggest only). English names/docs.
## TypeScript
Strict mode, no implicit any; validate unknown input with Zod; use explicit DTOs and discriminated unions; exhaustive status handling. No unsafe casts to bypass checks.
## Next.js
Server components by default; use client only for interactivity. Route handlers delegate to services. Mark server-only modules; never import secrets into client code. Use installed-version docs. No unapproved upgrades.
## Styling
Use semantic CSS tokens and shadcn primitives; follow ui-context.md. No hardcoded colors in feature components. Accessible forms, focus and keyboard behavior.
## API routes
Follow api-contracts.md; parse before business logic, enforce auth/ownership, consistent error envelopes, no stack traces. Parameterized Prisma operations; raw SQL only parameterized for locks. Pagination and bounded inputs.
## Data and storage
Use migrations, foreign keys, unique constraints and transactions. Never edit applied migrations. UTC timestamps, integer minutes, normalized email, soft-delete where history required. External media only. No secrets or personal data in logs.
## File organization
Follow architecture.md. Keep domain logic independent of React and HTTP. Tests adjacent or under tests by domain. Generated UI primitives and third-party internals protected; approved additions via CLI.
## Verification
Configure npm scripts lint, typecheck, test, test:integration, test:e2e, build. Vitest for pure rules and real PostgreSQL integration; Playwright for browser flows; Postman collection for viva. Use isolated test DB, refuse destructive test operations on other DBs. Test invalid input, role/ownership, CSRF, XSS, SQL injection, token expiry/reuse, suspension, concurrent scheduling and email retries. Record actual command results; blocked checks remain blocked. Build must pass before advancing.
