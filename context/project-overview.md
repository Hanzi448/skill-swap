# SkillSwap
## Overview
Skill Exchange & Professional Services Marketplace for students, freelancers and early-career professionals. Exchange skills without money through reciprocal discovery, negotiation and scheduled sessions. Academic group: The Swap Syndicate; Web Technologies, Section A, HITMS; instructor Engr. Shohaira Mughal. Group members: Zainab Rehan (24BSSW037), Khizar Ghouri (24BSSW015), Hanzala (24BSSW043), Syed Mujtaba Ali (24BSSW069). Hanzala alone develops and approves changes. Submission: 17 December 2026.
## Goals
1. Deliver all original FR-1–20 with a responsive, accessible premium marketplace.
2. Explain every matching score and prevent concurrent double bookings.
3. Demonstrate a real persisted end-to-end exchange, moderation and notifications locally and on Vercel.
## Core user flow
Register, verify email, onboard, publish offer/request, browse and match, propose/counter, accept, agree on a session, attend externally, both confirm, review. Report misuse at any point; admin resolves reports.
## Features and traceability
| Original requirement | Deliverable |
|---|---|
| FR-1 | Register/login/logout |
| FR-2–4 | Skills with proficiency, portfolio, weekly availability and location preferences |
| FR-5–7 | Offer/request CRUD and filtered member/post search |
| FR-8–9 | Reciprocal score and explanation |
| FR-10–11 | Proposal and immutable counter history |
| FR-12–13 | Scheduling and transactional clash prevention |
| FR-14–15 | Mutual completion and one review per participant |
| FR-16–17 | Email/in-app events and read state |
| FR-18–19 | Reports, moderation, categories, suspension/reactivation |
| FR-20 | Server validation, roles and ownership |
## Scope
Core requirements first. Approved enhancements: verification/reset, refresh sessions, profile/post/portfolio images, bookmarks, custom skill approval, onboarding, public discovery, expiration/withdrawal, rescheduling, reminders, notification preferences, review windows, audit logs, appeals and admin analytics. Google login optional, defer unless approved for implementation. No payments, wallets, credits, native apps, chat, built-in calls, ML, legal dispute resolution or external calendar integration. English only.
## Success criteria
All core FRs pass integration and browser tests; no unauthorized access, leaked contact data or overlapping confirmed bookings; real email delivery tested; responsive light/dark UI; typical search/page requests target 2 seconds under documented demo load; deployment smoke test and repeatable seed/demo. Do not claim production readiness or completion without evidence.
## Source and precedence
Original 15-page proposal (17 Nov 2026), especially FRs pages 5–6, ERD page 12 and wireframes pages 10–11. User decisions override stack, deployment and team allocation. Next.js replaces Express/vanilla frontend; Prisma replaces mysql2 direct access; SMTP replaces the initially selected Resend adapter at Hanzala's request. Instructor acceptance of stack change is not verified.
