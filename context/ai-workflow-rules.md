# AI Workflow Rules
## Approach
Spec-driven incremental development; Hanzala is sole developer. Read AGENTS.md and tracker each session. Inspect git status and existing code before editing.
## Scoping rules
One first Next Up unit per open-ended session; no unrelated changes. Explicit multi-unit requests allowed, verify and update tracker after each. Never auto-continue.
## When to split work
Split unrelated domains, infrastructure vs feature changes, unclear contracts, or changes that cannot be verified quickly. A vertical slice may include its UI/API/data/tests when required for end-to-end verification.
## Handling missing requirements
Do not invent behavior. Record open question in tracker, ask Hanzala and stop affected work; independent explicitly authorized work may proceed. Resolve contradictions in context before coding.
## Protected files
Do not modify third-party internals, generated UI primitives, applied migrations, secrets, production configuration or unrelated user edits without approval. No destructive git commands. Never commit/push/merge/deploy; suggest commit message only.
## Keeping docs in sync
Update relevant context only for approved changes; record rationale/date. Update tracker with completed/in-progress/next items, tests and blockers. Never mark unverified work complete.
## Before moving to next unit
Verify scope end to end, architecture invariants, lint/typecheck/tests/build, tracker accuracy. Report files changed, commands/results, blockers, next item and conventional commit suggestion. If checks cannot run, report exact reason and leave unit incomplete. Consult design-taste-frontend for UI; report if absent. No background work or hidden continuation.
