# Phase 1: decisions made during the build, and items left for later

Collected from the build ledger on 21 December 2026, branch `redesign`. Each ruling says what was decided, why, and what it costs if it was wrong.

## Owner decisions

- OWNER DECISION (21 Dec): offline back-dating → server-side last sync (not HR flag). Owner approved deploying to TEST project only + Task 12. Found: aced-attendance-test project does not exist; Netlify CLI session expired → ask owner.
- OWNER DECISION (21 Dec): teammates see names of who is away (teamAway as implemented) — spec §6.1 'dots only' to be updated.

## Rulings I made

- | T9→T10 | T9 says invite email uses T10 sendTemplate, but T10 runs after T9 | CONFLICT → Ruling R1 |
- | T9 | admin-import.mjs imports TS core | Ruling R2 |
- | T9→T11 | profile writes: ProfileSetup.completeProfile writes firstName,lastName,department,position,gender on own profile; T11 table allows self phone+gender only | CONFLICT → Ruling R3 |
- | T1→T11 | test:rules needs Java 17; Java not installed on this machine | Ruling R4 |
- Ruling R1: T9 createInvite returns {id, link} and stores the invite but sends no email; T10 adds sendTemplate('invite') and wires createInvite to send it. — avoids forward dependency — cost if wrong: one small extra edit in T10.
- Ruling R2: rename admin-import.mjs → admin-import.mts so esbuild bundles the TS core. — same URL path — cost: none.
- Ruling R3: T11 allows a user to update their own EXISTING profile's firstName, lastName, phone, department, position, gender (never email, status, reportingManager, archived; never create). — spec anti-goal: no lost function (ProfileSetup) — cost if wrong: a user could rename themselves, which they can today.
- Ruling R4: at T11, install a portable Temurin JDK 17 under C:\Users\hp\tools\jdk17 (no system install, no PATH change; JAVA_HOME set per command). — rules tests are the proof of the lock-down — cost: ~190 MB download, delete folder to undo.
- Task 2: report DONE_WITH_CONCERNS (c4b3b7a). Ruling R5: canApproveLeaveFor → HR or line manager, never self/admin — spec §3 table — cost: none (unused helper). Ruling R6: HR-ish UI gates switch to canDecideCorrections/isHR; admin keeps settings/directory/roles — spec §3 — cost: small UI edits replaced in phase 3. Concerns 3,4 accepted. Implementer resumed.
- Task 5: dispatched (base 7408643, sonnet). Rulings carried: earlyOut status path; offline 'out' uses acceptOffline; 'in' via transaction on clockIn then sibling-field update (no overlapping paths).
- Task 5: review (11c1719) Needs fixes — Important #1 partial write after clockIn transaction → fix round 1 dispatched (resume implementer). Ruling R7: `in` on a declared (wfh/client) record → already_clocked_in — consistent with wfh/client guards — cost: none (UI hides clock on declared days).
- Task 5: ESCALATION for owner (spec-level): offline lastSyncAt/deviceTime are client-supplied → someone in the geofence can back-date an offline stamp and pass the rule; only trace is stampedBy:'device'. Ruling R8: phase 1 keeps the plan's rule; raise with owner at phase end — options: server-recorded last-sync, and HR register surfaces device-stamped records. Cost if wrong: back-dated lateness possible until decided.
- Task 6: review (cf7ee79) Needs fixes — Critical: transaction fns abort on null-first call (real RTDB) → withdraw/approve/reject would always conflict. Fix round 1 dispatched (resume implementer). Ruling R9: memoryStore.transaction simulates RTDB null-first call (fn(null) then fn(real); undefined on null-call aborts) so tests catch this class; leave.ts fns return null on null cur — spec: reliability — cost: small test-store change. Emulator transaction test deferred to Task 11 (R4) → carry into T11 brief.
- Task 7: review (7abcf65) Needs fixes — Important 1 correction approve claim-then-write not atomic + record overwrite clobbers; Important 2 past-day early-out undecidable, UI swallows error. Fix round 1 dispatched (resume). Ruling R10: record write via transaction on records node merging patch; order so retry repairs; approve/reject exclusive — reliability — cost: small. Ruling R11: early-out decide/cancel accept optional past-or-today date; request stays server-today; queue shows messageFor — cost: none.
- Task 8: review (ea8da2d) Needs fixes — Important: appraisee can self-score via HR cover / self-PM / self-line-manager / HR+exec. Fix round 1 dispatched (resume). Ruling R12: actingRole returns null for non-employee roles when caller.uid===cur.uid; create rejects pmUid===uid; reportingManager===uid still creates — spec: fairness/anti-self-scoring — cost: top person's manager stage needs HR handling later. Ruling R13: legacy appraisal missing kpis/qualitative must not TypeError (global constraint) — folded in.
- Task 9: dispatched (base 3adbecf, sonnet). Rulings carried: R1, R2 (admin-import.mts returns links, no accounts), R14 (ProfileSetup → 'ask your admin' screen; completeProfile removed), claim release on createUser failure, timingSafeEqual.
- Task 10: dispatched (base 67c9e14, sonnet). Rulings: R15 invite keeps link + emailed flag (fallback while email unconfigured) — cost: bearer link visible to admin; R16 admin cannot give themselves HR (set own hr / grantCover self → bad_request) — spec: admin has no HR power — cost: an admin who is also HR needs another admin to grant; R17 null-safe rate limit; notify caller must be linked to item; T2 deferred notify.ts approvers fixed here.
- Task 10: review (d3f66d5) Needs fixes — Important: admin can self-grant executive (→ seesPrivate). Fix round 1 dispatched (resume). Ruling R16b: self-set can't turn on hr or executive not already held.
- Task 11: report DONE_WITH_CONCERNS (6ed7312). Concern 1 (.exists guard on roleGrants until) accepted. Concerns 4 (admin loses corrections/earlyOut read) and 5 (HR reads leaveEntitlements) accepted — spec: HR owns these. Ruling R18: setArchived/deleteEmployee/setLeaveEntitlements move to new server/admin.ts ('admin' ServerFn), admin-only, audited, no self archive/delete; browser writes to leaveEntitlements become none; client logAudit removed — cost: one new function. Implementer resumed.
- Task 11: review (77fdd4b) Needs fixes — Important 1 admin self-assigns as line manager → reads reasons/appraisals; Important 2 archived/deleted manager keeps manager reads. Fix round 1 dispatched (resume). Ruling R19: reportingManager changes only via server admin.setManager (audited; manager must exist, not archived, ≠ uid, ≠ caller); rules freeze reportingManager for admin browser writes — cost: Directory manager edit becomes a server call. Ruling R20: manager clauses require reader profile exists & not archived.
- Task 11: fix round 2 dispatched. Ruling R19b: shared manager-check helper in setManager + createInvite/importInvites; audit records manager; accept drops manager archived since invite; saveProfile calls setManager first.
- Final review: With fixes — C1 + I2..I9 + minors. Rulings F1–F9, M1–M2 in final-findings.md. ONE fix wave dispatched (opus).

## Final-review rulings (F1–F9, M1–M2)

- RULING F1: loadCaller treats a missing roles node as {} (clocksIn({}) is true). Test it. role-review loops over usersPublic and lists "(no roles node)" people. Also add an optional dry-run-by-default backfill (`scripts/backfill-roles.mts`, --apply) writing {employee:true} where roles are missing; never run it.
- RULING F2: every role clause (hr, admin, executive, cover) in rules also requires the reader's profile exists and archived !== true (same snippet as R20). admin.archive (archived:true) also disables the Auth user and revokes refresh tokens; archived:false re-enables (injected auth seam; tests with a fake). roles.grantCover refuses archived/missing targets (bad_request). Emulator tests: archived HR cannot read leaveReasons; archived admin cannot write settings.
- RULING F3: createInvite refuses roles.hr or roles.executive (bad_request) — private roles are granted only via roles.set after joining (audited, R16 applies). Return `link` only when emailed === false. Put roles in the invite.created audit detail. Update the import modal/UI wording accordingly.
- RULING F4: (a) admin.setManager also updates lineManagerUid on that person's appraisals whose stage is before or at 'manager' (not complete), and moves teamAway entries for their live leaves from the old to the new manager (closes T6 deferred minor). (b) HR may act for a stage whose assignee (pm or line manager) is archived or missing — HR acts in that role, self-check (R12) still applies, audited with a `coveredFor` note. Tests for both.
- RULING F5: one shared `hasActiveLineManager` (pure, in src/domain, given the profile map / store reads) used by LeavePage, leave.ts, earlyOut.ts, notify.ts. Also hide HR early-out Approve/Reject where the server would refuse (Corrections.tsx:141) using the same helper.
- RULING F6: write docs/setup/release.md for the owner (plain English): order = (a) set production env vars per context; (b) Netlify deploy (frontend+functions together); (c) immediately `npx firebase deploy --only database --project default`; (d) backfill-privacy dry run then --apply; (e) backfill-roles dry run then --apply if needed; (f) role-review read-only; with why each order matters and a rollback note (redeploy previous rules + previous Netlify deploy). Make the scripts runnable with plain `node` (the e2e script already runs that way) — fix import extensions; correct the header comments.
- RULING F7: server: if process.env.CONTEXT is set and !== 'production' and the service account project_id === 'aced-attendance' → refuse to start (throw a clear config error, logged; handler returns 500 'server'). Client: vite.config / config.ts — when building with CONTEXT !== 'production' (Netlify sets CONTEXT at build; expose via define), do not fall back to the production config: require VITE_FB_* or run with Firebase disabled. Fix the comments and .env.example. One `siteUrl()` in server/lib used by invite.ts and mail.ts (DEPLOY_PRIME_URL || URL || localhost). Tests for the server guard and siteUrl.
- RULING F8: notifs write requires profile exists and not archived, plus `.validate` restricting to the read-flag shape the UI writes (check NotificationsPage/db.ts). Emulator tests. Add to release.md: turn off "Email/Password → allow new users to sign up"? (Firebase: Authentication → Settings → User actions → uncheck "Enable create (sign-up)") — invites create users with the Admin SDK so this is safe; document it as a step.
- RULING F9: use canDecideCorrections for the listener and counts; CorrectionQueue surfaces errors with messageFor; a correction with status approved + applying shows a "Finish applying" button calling decide approve again (R10 resume).
- M1. Shared validDate in server/lib used by leave.ts, correction.ts, earlyOut.ts (malformed date → bad_request, never 500).
- M2. Directory email field read-only (EmployeeDirectory.tsx ~231); save order already setManager-first — make a failed profile save show messageFor.
- M3. Remove the stale ledger concern (Task 9 reportingManager validation) — nothing to code.

## Deferred minor items

- Task 3: minor (deferred): transaction fn may be called with stale/null first in RTDB — cores must be pure (doc comment)
- Task 3: minor (deferred): verifyIdToken without checkRevoked (archived check covers deactivation)
- Task 3: minor (deferred): Bearer parse case-sensitive/no trim (fails safe)
- Task 3: minor (deferred): 'server' not in ErrorCode — T4 messageFor must handle; 405 returns bad_request
- Task 3: minor (deferred): loadSettings/loadLeaveTypes return shared default objects — return copies
- Task 3: minor (deferred): memoryStore write('') root edge case
- Task 3: minor (deferred): handler/adminStore untested (could inject verifyToken)
- Task 3: minor (deferred): memoryStore undefined/null checks don't recurse into arrays (no arrays in schema)
- Task 4: minor (deferred): server error string cast to ErrorCode unchecked (falls back to generic copy)
- Task 4: minor (deferred): non-network TypeError (e.g. circular body) reported as offline
- Task 5: minor (deferred): offline rule tests lack at<lastSyncAt and exact-boundary cases; extra paths (offline out, wfh/client on clocked day, out on closed) untested
- Task 5: minor (deferred): absurd finite numbers (1e300) and null body → 500 instead of flagged/bad_request
- Task 5: minor (deferred): offline out can precede clockIn; stampedBy not updated on out; flagged out overwrites in's review
- Task 5: minor (deferred): wfh/client get-then-set can wipe concurrent clock-in (pre-existing)
- Task 5: minor (deferred): out path is get-then-write (non-transactional)
- Task 6: minor (deferred): teamAway stale under old manager after manager change — record awayManager on request; roles task should rebuild index
- Task 6: minor (deferred): teamAway clear runs after transaction (race with new apply same dates)
- Task 6: minor (deferred): decide checks status before authorization (status/existence leak, low)
- Task 6: minor (deferred): leave type matched by id OR name, first match wins
- Task 6: minor (deferred): backfill one large multi-path update; uses current manager
- Task 6: minor (deferred): LeavePage apply shows generic error instead of messageFor(code)
- Task 7: minor (deferred): createdAt date-only on request vs ISO on record (pre-existing mix)
- Task 7: minor (deferred): no earlyOut cancel audit when node vanishes between get and transaction
- Task 7: minor (deferred): leave.ts validDate RangeError on malformed date → 500 (fix in T6 area)
- Task 7: minor (deferred): concurrent resume may double-write correction.approved audit
- Task 7: minor (deferred): resume re-applies corr clock fields over a legit edit made between failure and retry
- Task 7: minor (deferred): early-out queue help text says "today"; validDate/targetDate duplicated
- Task 8: minor (deferred): not_found before auth leaks appraisal existence (ids guessable)
- Task 8: minor (deferred): domain appraisal.ts imports ApiError from server/lib/errors (inverted dep)
- Task 8: minor (deferred): scores can't be cleared (undefined dropped by JSON)
- Task 8: minor (deferred): no test that hr-stage save sets grade without advancing
- Task 8: minor (deferred): qualTotals / kpi total (appraisal.ts:116,123) unguarded on legacy records → client render crash risk
- Task 8: minor (deferred): UI appraisalEditFlags/canActOnAppraisalNow lack self-check (server rejects; UX only)
- Task 9: minor (deferred): orphan Auth user if createUser succeeds but response lost, or final profile update fails → needs console repair; consider deleteUser + release on final-update failure
- Task 9: minor (deferred): no duplicate-invite / existing-account check at invite time (should be conflict)
- Task 9: minor (deferred): invite response returns bearer link — drop once T10 sends email
- Task 9: minor (deferred): reportingManager not validated against usersPublic
- Task 9: minor (deferred): token stays in /join URL until success — strip on mount / no-referrer
- Task 9: minor (deferred): tests lack domain suffix cases, role-value filtering, extra accept fields
- Task 9: minor (deferred): importInvites swallows non-ApiError without logging
- Task 10: minor (deferred): early-out notify refId uses device date → silent not_found near midnight; requestEarlyOut should return server date
- Task 10: minor (deferred): mail subject lacks CR/LF stripping; recipient check endsWith only — use strict single-address regex
- Task 10: minor (deferred): notify link check broad (any HR for leave/early-out, any exec for appraisals); no per-item dedupe
- Task 10: minor (deferred): last-admin race (mutual demotion)
- Task 10: minor (deferred): grantCover doesn't check archived target; revokeCover audits no-op
- Task 10: minor (deferred): no test sendTemplate refuses off-domain address
- Task 10: minor (deferred): no regression test for admin-with-active-cover self-setting hr
- Task 11: minor (deferred): Directory email field editable → whole save fails w/ misleading message; make read-only
- Task 11: minor (deferred): bell/Notifications use useAllCorrections(isAdmin) → admin listener denied silently, HR never counted; use canDecideCorrections
- Task 11: minor (deferred): adminStore emulator test copies updater, doesn't assert null-first call or committed on missing node
- Task 11: minor (deferred): deleteEmployee leaves teamAway/appraisalIndex/reportingManager links dangling (pre-existing)
- Task 11: minor (deferred): notifs/$uid has no .validate
- Task 11: minor (deferred): setManager no-op when unchanged skips caller check (pre-fix data only)
- Task 11: minor (deferred): createInvite silently ignores non-string reportingManager; saveProfile non-atomic
- Task 5b: minor (deferred): clockSync deviceId keys unbounded, no sync rate limit
- Task 5b: minor (deferred): offline deviceTime lacks MAX_TIME check → 500 on 1e300 (pre-existing)
- Final: minor (deferred): CONTEXT may be absent at function runtime → server guard silently off; confirm on first preview (production key must 500); fallback context.deploy.context
- Final: minor (deferred): e2e needs no RESEND key (link only returned when not emailed)
- Final: minor (deferred): appraisals pmUid / appraisalIndex reads lack active-profile check (mostly covered by archive revoking tokens)
- Final: minor (deferred): deleteEmployee leaves Auth login enabled
- Final: minor (deferred): local build without CONTEXT falls back to production (manual netlify deploy risk)
- Final: minor (deferred): HR can cover both PM and manager stages then sign off (owner question)
- Final: minor (deferred): notify doesn't email HR when appraisal stuck with archived assignee
- Final: minor (deferred): approval badge counts HR's own pending correction

## Still open for the owner

- Release blocker: run `scripts/backfill-privacy.mts` (dry run, then `--apply`) on production, as in `docs/setup/release.md`.
- On the first preview deploy, confirm the server refuses the production key (answers 500).
- Single-HR company: HR's own leave and time fixes need another HR person or temporary cover.
- Can one HR person cover both the PM and manager stages of an appraisal and then sign it off? Decide if that is acceptable.
