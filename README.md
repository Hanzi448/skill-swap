# SkillSwap

SkillSwap is a skill exchange marketplace. The application is being built incrementally; see [the progress tracker](context/progress-tracker.md) for the current scope and verified status.

## Local development

Use Node.js 24 LTS and npm. Install dependencies with `npm ci`, then run `npm run dev` and open http://localhost:3000. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm`.

Copy `.env.example` to `.env.local` when configuring the relevant services. Do not commit credentials. The foundation does not yet use a database or email service.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` before advancing to another unit of work.
