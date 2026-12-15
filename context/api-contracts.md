# API Contracts
All routes under /api/v1; JSON except approved media upload. Public (P), verified member (M), admin (A), authenticated account (U). Actor derived from session, never request body. DTOs omit secrets and private contact fields. Success {data, meta?}; error {error:{code,message,fieldErrors?}}. 200 reads/updates, 201 creates, 204 deletes/logout; 400 validation, 401 unauthenticated, 403 forbidden, 404 missing/inaccessible, 409 conflict/stale state, 429 rate limit, 500 generic. Pagination page=1, limit=20 max 100; stable sort and total. ISO UTC timestamps, integer minutes, UUID IDs. Validate unknown fields, lengths (name/title 120, scope/bio/comment/details 2000, URL 2048), http/https links only; no HTML input. Mutations require same-origin checks. No caching private responses.
| Method/path | Access | Input and result |
|---|---|---|
| POST /auth/register | P | name,email,password; generic verification response |
| POST /auth/login | P | email,password; cookies + safe account |
| POST /auth/refresh, /auth/logout | U or valid refresh cookie | rotate/revoke; no tokens in JSON |
| POST /auth/verify, /auth/resend-verification | P | token or email; generic response |
| POST /auth/forgot-password, /auth/reset-password | P | email or token/newPassword |
| GET/PATCH /me | U | safe profile including avatarUrl; editable name,bio,timezone,location,preferences |
| PUT/DELETE /me/avatar, /me/portfolio/:id/image | U | raw JPEG/PNG/WebP body on PUT, maximum 2 MiB; imageUrl or null |
| PUT/DELETE /posts/:id/image | M | owner only; raw JPEG/PNG/WebP body on PUT, maximum 2 MiB; imageUrl or null |
| DELETE /me | U | reauth; soft delete, revoke sessions; reject active exchanges |
| GET /members, /members/:id | P | filtered public DTO; contact only authorized counterpart |
| GET/POST /me/skills; DELETE /me/skills/:id | U | skillId,kind,proficiency; upsert or remove |
| GET/POST /me/portfolio; PATCH/DELETE /me/portfolio/:id | U | title,description,link,imageKey? |
| GET/PUT /me/availability | U | complete slot array; normalize/validate |
| GET /skills, /categories | P | approved catalog |
| POST /skills/requests | M | name,categoryId |
| GET/POST /posts | P/M | filters or skillId,kind,title,scope,durationMinutes,mode,location?,expiry?,imageKey? |
| GET /me/posts | M | own posts, including closed and hidden, excluding deleted; paginated |
| GET/PATCH/DELETE /posts/:id | P/M | public detail or owner edit/soft delete |
| POST /posts/:id/close | M | owner closes |
| GET /search | P | q,skillId,categoryId,mode,location,availability,kind,page,limit; member/post results |
| GET /bookmarks; PUT/DELETE /bookmarks/:postId | M | own bookmarks |
| GET /matches, /matches/:memberId | M | score, skill/availability breakdown, explanations |
| GET/POST /proposals | M | inbox/outbox or recipientId,postId?,offeredSkillId,requestedSkillId,scope,durationMinutes,mode |
| GET /proposals/:id | M | participants only; revisions/history |
| POST /proposals/:id/actions | M | action ACCEPT/REJECT/COUNTER/WITHDRAW/CANCEL, expectedRevisionId, counter terms if applicable |
| GET/POST /sessions | M | own sessions or proposalId,startAt,meetingLink/location |
| GET /sessions/:id | M | participant detail |
| POST /sessions/:id/actions | M | CONFIRM/CANCEL/COMPLETE, expectedVersion |
| POST /sessions/:id/reschedules | M | startAt,meetingLink/location,expectedVersion |
| POST /sessions/:id/reschedules/:requestId/actions | M | ACCEPT/REJECT/WITHDRAW,expectedVersion |
| POST /sessions/:id/reviews | M | rating,comment; derive reviewee |
| PATCH /reviews/:id | M | rating/comment within window |
| GET /members/:id/reviews | P | published nonhidden reviews |
| GET /notifications; PATCH /notifications/:id | U | own list; read flag |
| POST /notifications/read-all | U | mark own read |
| GET/PATCH /me/notification-preferences | U | reminderEmail,reviewEmail |
| POST /reports; GET /reports/mine | M | target type/id,reason,details; own report status |
| GET /admin/overview, /admin/reports, /admin/members, /admin/audit | A | paginated real data/counts |
| POST /admin/reports/:id/actions | A | resolve/dismiss,reason, optional moderation action |
| POST /admin/members/:id/actions | A | suspend/reactivate,reason,until? |
| POST /admin/content/actions | A | target type/id,hide/unhide,reason |
| POST /admin/categories; PATCH /admin/categories/:id | A | name,active |
| POST /admin/skills/:id/actions | A | approve/reject,reason |
| GET /internal/jobs | cron secret | bounded outbox/reminder/expiry processing; no public access |
| GET /internal/media-cleanup | cron secret | bounded image cleanup without sending email; no public access |
## Contract details
Each slash-separated path above is a separate route; methods/access correspond to order where mixed. Login requires verified status for member features, not for verification/settings. Refresh/logout authenticate refresh cookie independently of expired access JWT. Proposal counter terms use counter author perspective. All participant actions check current revision/version in transaction; return updated safe DTO. Session creation idempotent by proposal unique key; duplicate completion/read operations safe. Search availability accepts weekday/time window and timezone; validate mode/location, cap query length. Match score only for signed-in verified viewer; public search omits it. Cloudinary keys are assigned on the server, not accepted from clients. Upload routes enforce ownership, same-origin requests, a 2 MiB byte limit, image headers and a per-account upload limit; Cloudinary performs decoding. Replaced or removed asset deletion is queued and retried by the protected job. The media implementation and migration remain under verification. Admin cannot suspend/delete last active admin. Job endpoint bearer CRON_SECRET, no user cookie authorization; local runner uses same services. Use stable identifiers for retried email events and conditional writes for state transitions; SMTP cannot guarantee provider-side deduplication. API tests cover every protected endpoint's anonymous/wrong-owner/role cases.

Marketplace search accepts `weekday` (Monday=0), `startMinute`, `endMinute`, and IANA `timezone` together; it finds overlaps during the seven UTC calendar days starting at the current UTC midnight. `/search` returns separate paginated member and post results. Public member detail paginates skills and portfolio independently with `skillsPage` and `portfolioPage` (20 items each). Post creation and edits accept `expiresAt` as an ISO timestamp or null; images are managed through the separate upload routes.

Match list accepts optional `mode` (REMOTE/ONSITE), `location` (case-insensitive substring), `page`, and `limit`. It ranks all active other members by score descending and member ID ascending before pagination, without excluding scores under 40. The detail endpoint supplies the score breakdown and shared UTC intervals.

Proposal counters send their author-relative terms in a `terms` object alongside `action` and `expectedRevisionId`. Proposal reads show pending proposals as expired at the seven-day deadline even before the bounded expiry job persists that state. Creation requires both members to have verified, complete profiles; a linked post must be open, unexpired, and owned by the recipient. Proposal events and their email delivery records are queued atomically.

Session collection reads accept optional `from` and `to` ISO instants together and return sessions whose starts fall in the half-open interval, ordered by start and ID. Creation and rescheduling require `meetingLink` for remote sessions or `location` for in-person sessions; timestamps are ISO instants and duration comes from the accepted revision. Only the other participant can confirm an initial time or accept/reject a reschedule. Pending reschedules leave the original booking in place; availability and conflicts are checked again when the other member confirms. Completion confirmations are idempotent and require the session end. Session DTOs contain the pending reschedule, if any; events and their email delivery records are queued atomically. The interface uses the device's local timezone for display and date entry.

Notification reads return pagination metadata and an unread count. `PATCH /notifications/:id` accepts `{ "read": true | false }`; preference updates accept either or both optional-email booleans. Missing preference records mean both optional emails are enabled. Reminder events are keyed by session, version, recipient and lead time; the job queues due reminders for confirmed sessions and rechecks the current version and start time before email delivery. The scheduler's cadence determines actual delivery time. The job processes at most two security and two exchange emails per invocation; SMTP can still duplicate a message after an ambiguous timeout.

Report creation accepts `targetType` (`MEMBER`, `POST`, `REVIEW` or `APPEAL`), `targetId`, `reason` and `details`. Ordinary report targets must be publicly accessible; a content appeal uses the audit-action ID and is limited to the affected post owner or review author. Moderation notifications link to the affected member's appeal form. Admin report actions use `RESOLVE` or `DISMISS` with a reason and may include `moderation: { action, until? }`: `HIDE`/`UNHIDE` apply to reported or appealed content and `SUSPEND`/`REACTIVATE` to the reported or appealed member. The report transition, moderation change, audit entries and applicable notification commit together. The same moderation actions are available as separate audited operations. Admin category and skill lists include inactive categories and pending requests. `GET /admin/exchanges` and `POST /admin/exchanges/:id/actions` support explicit administrator cancellation of outstanding exchanges, including when a participant is suspended.

Suspended accounts use `POST /appeals/login`, `GET/POST /appeals` and `POST /appeals/logout` for restricted in-app suspension appeals. The login shares the regular login rate-limit buckets and issues a separate 15-minute appeal-only session; it does not authorize normal member endpoints. An unverified suspended account may use this restricted access. The appeal list is scoped to the caller and paginated; reactivation revokes the restricted session. Temporary suspension end dates are informational until an administrator manually reactivates the member.

`GET /sessions/:id/reviews` is a verified-participant-only read of the caller's own review and current submission/edit eligibility; it does not reveal the other participant's unpublished review. Review submission and editing windows are half-open: they close exactly 14 days after completion and 24 hours after submission, respectively. Public review reads accept `page` and `limit`, include the average over all published nonhidden reviews in `meta.averageRating` (null when empty), and become visible on read when both participants have submitted or the 14-day deadline is reached. Submission queues an in-app event and email outbox item atomically; the optional review-email preference is checked at delivery.
