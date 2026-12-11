# AGENTS.md

Entry point for every session — read this first, always.

## Read order (every session, including resumed ones)

1. `context/progress-tracker.md` — **source of truth for what to do today.**
   Never infer next steps from `context/project-overview.md` — the tracker
   says exactly what's done and what's next.
2. `context/project-overview.md`, `context/architecture.md`, `context/code-standards.md`,
   `context/ui-context.md` — product, stack, conventions, design.
3. `context/ai-workflow-rules.md` — how work is scoped and split.

4. Read `context/business-rules.md`, `context/database-schema.md` and `context/api-contracts.md` before any affected implementation.

If the repo and the tracker disagree, stop and reconcile before
doing new work.

## The one rule that matters

**One unit of work per session. Never the whole project.**

On any open-ended request ("implement it," "build the project,"
"continue"):

1. Take the **first item** under "Next Up" in `context/progress-tracker.md`.
2. Implement only that item.
3. Stop. Update `context/progress-tracker.md`.
4. Report back — don't auto-continue into the next item.
5. Provide a suggested commit message for the change, in a code
   block, so it can be copied and used to commit/push manually.
   **Never run `git commit` or `git push` — only provide the
   message text.** Use conventional-commits style
   (`feat:`, `fix:`, `chore:`, `docs:`) with a short summary line
   and, if useful, a one/two-line body noting which
   `context/progress-tracker.md` item this completes.

Exception: if the user explicitly names multiple items ("do 1
through 3"), do those — but still verify and update the tracker
after each one, not once at the end.

## Authority

Hanzala is the sole developer and final authority. No module allocations apply. Never commit, push, merge, deploy, purchase services, or change production data automatically. Never expose secrets. Do not overwrite existing user changes.

## Non-negotiables

See `context/architecture.md` → Invariants. Never violate them.

## UI and UX work

Consult the installed `design-taste-frontend` skill when building UI or UX,
applying its guidance where relevant alongside the project design context. If unavailable, report this and follow ui-context.md.

## Missing requirements

Don't invent product behavior. Add it to "Open Questions" in
`context/progress-tracker.md` and ask, per `context/ai-workflow-rules.md`.

## Next.js version awareness

Before writing framework code, inspect the installed version and its bundled documentation if available; otherwise consult matching official documentation. Preserve any genuine CLI-generated agent blocks when initializing the project. Never assume a particular version or upgrade without approval.
<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
