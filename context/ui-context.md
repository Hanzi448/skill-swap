# UI Context
## Theme
Premium minimalist professional marketplace; light, dark and system themes, persisted preference without hydration flash. Indigo accent, restrained shadows, generous whitespace, no excessive gradients/glass or decorative dashboards. Tagline: Exchange Skills. Unlock Opportunities.
For frontend and UX work, use the Impeccable skill and its guidance alongside the project design context and required design-taste-frontend skill (Hanzala, 12 Dec 2026).
## Colors
| Role/token | Light | Dark |
|---|---|---|
| --bg-base | #F8FAFC | #0B1020 |
| --bg-surface | #FFFFFF | #151C2D |
| --text-primary | #111827 | #F1F5F9 |
| --text-muted | #475569 | #A8B4C7 |
| --accent-primary | #4338CA | #A5B4FC |
| --border-default | #CBD5E1 | #334155 |
| --state-error | #B91C1C | #FCA5A5 |
| --state-success | #166534 | #86EFAC |
Use semantic foreground-on-accent tokens (white light, dark navy dark), warning and focus tokens; verify contrast, never rely on color alone.
## Typography
Geist Sans and Geist Mono via framework fonts; 14–16px body, 12–14px metadata, 24–32px page titles, 40–56px landing headline. 4px spacing base. Small controls rounded-md, cards rounded-xl, overlays rounded-xl. Lucide 16px inline, 20px buttons. Motion subtle 150–250ms, respect reduced motion.
## Component library
shadcn/ui + Tailwind; reuse primitives, accessible labels, dialogs, toast and skeletons. Consult design-taste-frontend if installed.
## Layout patterns and pages
Public header, landing with how-it-works and CTA, marketplace/search, public member/post detail, login/register/verify/reset. Authenticated responsive sidebar (mobile drawer): dashboard, profile/onboarding, availability editor, my posts/create/edit, bookmarks, matches, proposals inbox/detail/history, session calendar/detail, reviews, notifications, settings. Admin: overview metrics, report queue/detail, member management, categories/custom skill approval, audit trail. Public profile never exposes private contacts. Match cards show score and explanation; proposal timeline shows active revision and allowed actions; calendar supports week/month, timezone and clash feedback; completion shows each participant state. Dashboard uses real counts/upcoming sessions. All lists support empty/loading/error states and pagination; forms preserve input on failure. Confirm destructive actions. No fake stats or dead controls.
## Accessibility and responsive acceptance
WCAG 2.2 AA target, semantic headings, visible focus, keyboard navigation, accessible dialogs, status announcements, text alternatives, contrast checks in both themes. Test 360/768/1440px, Chrome/Edge/Firefox, no horizontal overflow; touch targets preferably 44px. Keep UI English only.
