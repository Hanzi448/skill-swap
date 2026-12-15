# Database Schema
Logical Prisma/PostgreSQL contract; implement migrations only in authorized units. Use UUID string IDs, UTC timestamps with millisecond precision, UTF-8, createdAt/updatedAt where mutable. Required unless marked optional. Foreign keys restrict deletion of historical records; cascade only ephemeral dependent records when safe. Normalize email and skill names; use unique indexes. Enums follow business-rules.md.
| Model | Fields (besides id/timestamps) | Constraints/indexes |
|---|---|---|
| Member | email, passwordHash, name, bio?, avatarKey?, role MEMBER/ADMIN, status ACTIVE/SUSPENDED/DELETED, verifiedAt?, suspendedUntil?, timezone, location?, remoteOk, onsiteOk | unique email; status/role |
| AuthSession | memberId, familyId, tokenHash, expiresAt, revokedAt?, replacedById? | unique tokenHash; member/family |
| AuthToken | memberId, purpose VERIFY/RESET, tokenHash, expiresAt, usedAt? | unique tokenHash |
| RateLimit | keyHash, windowStart, count, expiresAt | unique keyHash/windowStart |
| SkillCategory | name, active | unique name |
| Skill | categoryId, name, status PENDING/APPROVED/REJECTED, requestedById? | unique category/name; status |
| MemberSkill | memberId, skillId, kind OFFERED/WANTED, proficiency | unique member/skill/kind; skill/kind |
| PortfolioItem | memberId, title, description, link, imageKey? | member |
| MediaAsset | publicId, memberId, status STAGED/ACTIVE/DELETE_PENDING/DELETING, cleanupAt, leaseUntil?, attempts | publicId unique; member/status cleanup indexes; restrict member deletion until assets are cleaned |
| Availability | memberId, weekday 0–6 (Monday=0), startMinute, endMinute | unique member/day/start/end; 0<=start<end<=1440 |
| ServicePost | memberId, skillId, kind, title, scope, durationMinutes, mode, location?, imageKey?, status OPEN/CLOSED/HIDDEN/DELETED, expiresAt? | skill/status, member/status, expiry |
| Bookmark | memberId, postId | unique member/post |
| Proposal | memberAId, memberBId, postId?, status, currentRevisionId?, expiresAt, acceptedAt? | participant/status, expiry; distinct members |
| ProposalRevision | proposalId, sequence, authorId, offeredSkillId, requestedSkillId, scope, durationMinutes, mode, createdAt | unique proposal/sequence; immutable; offered/requested relative to author |
| Session | proposalId, memberAId, memberBId, startAt, endAt, mode, meetingLink?, location?, proposedById, status, confirmedAAt?, confirmedBAt?, completedAt?, version | unique proposal; participant/status/start/end indexes for each participant |
| RescheduleRequest | sessionId, proposedById, startAt, endAt, meetingLink?, location?, status PENDING/ACCEPTED/REJECTED/WITHDRAWN, baseVersion | session/status; one pending enforced under lock |
| Review | sessionId, reviewerId, revieweeId, rating, comment?, hiddenAt? | unique session/reviewer; reviewee |
| Notification | memberId, eventKey, type, message, entityId?, readAt? | unique member/eventKey; member/readAt/createdAt |
| EmailOutbox | memberId, eventKey, template, payload JSON, status PENDING/PROCESSING/SENT/FAILED, attempts, nextAttemptAt, leaseUntil?, providerId?, lastError? | unique member/eventKey; status/nextAttemptAt |
| NotificationPreference | memberId, reminderEmail, reviewEmail | unique member |
| Report | reporterId, targetMemberId?, targetPostId?, targetReviewId?, appealActionId?, reason, details, status OPEN/RESOLVED/DISMISSED, resolvedById?, resolvedAt?, resolution? | status/createdAt; exactly one target (appeal uses action) |
| AuditLog | actorId, action, targetType, targetId, reason, metadata JSON, createdAt | actor/time, target/time; append-only |
## Integrity
Member references throughout; proposal current revision must belong to root; initialize root and revision in one transaction. Session participants equal proposal participants; end > start; duration from accepted revision. Completion timestamps separate from scheduling approval (confirmed status indicates both agreed; confirmedAAt/BAt are completion confirmations). Review reviewer/reviewee must be opposite participants. Enforce rating and duration bounds and report target XOR with DB checks where supported plus service validation. All booking paths lock ordered member rows; use current reads/READ COMMITTED after locks. Lock proposal/session rows consistently after member locks where both needed. Use transaction retries for deadlocks; never rely on unique start time alone. No matches table: compute on demand. Media metadata may use dedicated model if approved provider requires it.
## Seeds and migration
Synthetic 30 members, 50 skills, 100 posts, varied availability, proposals/sessions/reviews/reports; demo admin and two known member accounts via local seed credentials, never production defaults. Deterministic idempotent seed, no production seed without explicit approval. Test fixtures separate. Migration history checked in; no reset/drop outside isolated test DB. Verify indexes with EXPLAIN for search and overlap queries.
