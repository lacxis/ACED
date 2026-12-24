# ACED Phase 1: Setup and Security Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every sensitive write (clock, leave, time fixes, early leave, appraisals, roles, invitations, notifications) to server functions that check the caller and apply the `domain/` rules. Separate HR from admin. Make joining invitation-only. Lock the database rules down to match, with emulator tests that prove it.

**Architecture:** Each action has a pure core in `server/<name>.ts`, `core(store, caller, input)`, unit-tested against an in-memory `Store`. A thin Netlify Functions v2 wrapper in `netlify/functions/<name>.mts` verifies the ID token, builds the `Caller` and calls the core. The browser keeps reading the database directly. The existing `src/services/db.ts` write functions keep their names but call `callServer(...)`, so today's screens keep working until phase 3 replaces them. This only swaps the implementation behind existing names, so no screen is rewired.

**Tech Stack:** React 18 + TypeScript + Vite 5, Firebase Realtime Database + Auth (client SDK 10, `firebase-admin` 12), Netlify Functions v2 (esbuild bundler), Vitest 2, `@firebase/rules-unit-testing` with the Firebase database emulator, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-20-aced-redesign-design.md` (sections 3, 6.1, 6.4, 7 item 11, 8 items 1–6, 9, 10). Read it alongside this plan.

This is plan 1 of 5. Later plans: 2 Foundation, 3 New look (mockups gate first), 4 New features, 5 Appraisal upgrades.

## Global Constraints

- Nothing is pushed or deployed without the owner's go-ahead. Work happens on branch `redesign`, and the release ships as one big release after all phases.
- The existing data layout stays readable: migrated history must not be converted. New fields are optional, and new nodes are additive.
- Business timezone `Africa/Lagos`. Use `businessDate()` and `businessTime()` from `src/domain/time.ts` with the **server's** `Date`.
- Settings come from `settings` in the database, falling back to `DEFAULT_SETTINGS` (`src/domain/schedule.ts`) and `DEFAULT_LEAVE_TYPES` (`src/domain/leave.ts`).
- The `hr` role carries HR powers on its own. `admin` implies no HR power. The `manager` flag stays and shows team views. Approving needs real line-manager status (`reportingManager`).
- Temporary HR cover: `roleGrants/$uid/hr/until` (ms epoch). It counts while `until > now`.
- Admin must not read leave reasons (`leaveReasons`) or appraisals.
- "Team" means people with the same `reportingManager`.
- Offline clock-in acceptance rule (spec 6.1, values fixed in Task 5).
- All 72 existing tests keep passing, `npx tsc --noEmit` stays clean, and `npm run build` succeeds.
- Error codes returned by the server are exactly the `ErrorCode` union in Task 3. The UI turns them into plain English through `messageFor`.

## Review Focus

1. **A phone whose clock is wrong (an hour fast, or set to tomorrow) clocking in online.** Server time and date must be used and the device time ignored completely. Task 5 test `online in ignores device clock`: input carries no device time, and a body with a stray `time` field is ignored.
2. **Two taps (or two devices) clocking in at once.** The second must get `already_clocked_in`, not overwrite the first time. Task 5 uses a transaction on the record's `clockIn`. Test `second in is refused`.
3. **A line manager approving their own leave** (a manager whose `reportingManager` is themselves, or HR deciding HR's own leave). It must be refused. Task 6 test `nobody approves their own request`.
4. **An HR cover grant that has just expired.** HR power must stop immediately in both the server and the rules, without waiting for cleanup. Task 2 test `expired grant gives nothing`, and Task 11 rules test `expired cover cannot read leaveReasons`.
5. **An invite link used twice, or after 7 days.** The second use and the late use must fail with `invite_invalid` / `invite_expired` without creating a second account. Task 9 tests.

---

## File structure

```
docs/setup/environments.md            owner's setup guide (Task 1)
.github/workflows/ci.yml              type check, tests, rules tests, build (Task 1)
firebase.json, .firebaserc            emulator + test project config (Task 1)
vitest.rules.config.ts                rules-test runner config (Task 1)
server/lib/store.ts                   Store interface + adminStore(db) (Task 3)
server/lib/store.memory.ts            memoryStore(seed) for tests (Task 3)
server/lib/errors.ts                  ErrorCode, ApiError (Task 3)
server/lib/caller.ts                  Caller, loadCaller(store, uid) (Task 3)
server/lib/audit.ts                   auditUpdate(...) (Task 3)
server/lib/handler.ts                 handle(core) -> Netlify v2 handler (Task 3)
server/lib/settings.ts                loadSettings(store), loadLeaveTypes(store) (Task 3)
server/clock.ts      (+ .test.ts)     Task 5
server/leave.ts      (+ .test.ts)     Task 6
server/correction.ts (+ .test.ts)     Task 7
server/earlyOut.ts   (+ .test.ts)     Task 7
server/appraisal.ts  (+ .test.ts)     Task 8
server/invite.ts     (+ .test.ts)     Task 9
server/roles.ts      (+ .test.ts)     Task 10
server/notify.ts     (+ .test.ts)     Task 10
netlify/functions/{clock,leave,correction,early-out,appraisal,invite,accept-invite,roles,notify}.mts
src/services/api.ts  (+ .test.ts)     callServer, ServerError, messageFor (Task 4)
src/domain/permissions.ts             HR split, effectiveRoles (Task 2)
src/domain/appraisal.ts               applyAppraisalPatch (Task 8)
src/domain/offline.ts (+ .test.ts)    offline acceptance rule (Task 5)
src/features/auth/JoinPage.tsx        invitation sign-up (Task 9)
database.rules.json                   locked-down rules (Task 11)
rules/database.rules.test.ts          emulator tests (Task 11)
scripts/backfill-privacy.mjs          leaveReasons/teamAway backfill (Task 6)
scripts/role-review.mjs               who gains or loses what under the HR split (Task 2)
```

Removed: `netlify/functions/notify.mjs` is replaced by `notify.mts`. `admin-import.mjs` is changed to create invites (Task 9).

---

### Task 1: Owner setup guide, emulator tooling and CI

**Files:**
- Create: `docs/setup/environments.md`, `firebase.json`, `.firebaserc`, `vitest.rules.config.ts`, `.github/workflows/ci.yml`
- Modify: `package.json`, `netlify.toml`, `vite.config.ts`

**Interfaces:**
- Produces: npm scripts `test` (unit, unchanged), `test:rules` (emulator), `typecheck`. The test Firebase project id is `aced-attendance-test`.

- [ ] **Step 1: Write `docs/setup/environments.md`.** Plain, numbered steps for the owner, with what each one is for:
  1. **Firebase test project.** In the Firebase console, add a project named `aced-attendance-test`. Enable Authentication with Email/Password, create a Realtime Database (europe-west1, locked mode), and register a web app. Copy its config values.
  2. **Service account.** Project settings, then Service accounts, then Generate new private key. Do this for both the test and the production projects. Never commit the file.
  3. **Netlify environment variables.** In Site configuration, then Environment variables, set these with different values per deploy context:
     - **Production:** `FIREBASE_SERVICE_ACCOUNT` (production JSON on one line) and `FIREBASE_DB_URL`.
     - **Deploy previews and branch deploys:** the test-project JSON and URL, plus all `VITE_FB_*` keys from step 1, so previews never touch production data.
     - **All contexts:** keep `RESEND_API_KEY`, `MAIL_FROM` and `ALLOWED_EMAIL_DOMAIN`.
  4. **Web push keys (used in phase 4).** Project settings, then Cloud Messaging, then Web Push certificates, then Generate key pair. Save the result as `VITE_FB_VAPID_KEY` per context.
  5. **Scheduled functions (used in phase 4).** Confirm the Functions tab lists scheduled functions on the site's plan.
  6. **GitHub.** Actions are on by default. Under Settings, then Branches, protect `main` so the `ci` check must pass. No secrets are needed: CI uses the emulator only.
  7. **Local rules tests.** Install Java 17+ (for example Temurin), then run `npm run test:rules`.
- [ ] **Step 2: Add dev dependencies** `firebase-tools@^13` and `@firebase/rules-unit-testing@^3`. Add scripts:
  - `"typecheck": "tsc --noEmit"`
  - `"test:rules": "firebase emulators:exec --only database --project aced-rules-test \"vitest run --config vitest.rules.config.ts\""`
- [ ] **Step 3: Configure the emulator and tests.**
  - `firebase.json`: `{ "database": { "rules": "database.rules.json" }, "emulators": { "database": { "port": 9000 } } }`.
  - `.firebaserc`: default `aced-attendance`, alias `test` → `aced-attendance-test`.
  - `vitest.rules.config.ts`: includes `rules/**/*.test.ts` only.
  - `vite.config.ts`: add `test: { exclude: ['rules/**', 'node_modules/**'] }`.
- [ ] **Step 4: `netlify.toml`.** Add `[functions] node_bundler = "esbuild"` and `directory = "netlify/functions"`.
- [ ] **Step 5: `.github/workflows/ci.yml`.**
  - Job `ci`: on push and pull_request, ubuntu-latest, Node 20, Java 17 (`actions/setup-java`, temurin).
  - Steps: `npm ci`, `npm run typecheck`, `npm test -- --run`, `npm run test:rules`, `npm run build`.
- [ ] **Step 6: Verify.** Run `npm test -- --run`. Expected: 72 passed. Run `npm run typecheck`. Expected: no output. (`test:rules` has no tests yet; it is verified in Task 11.)
- [ ] **Step 7: Commit:** `chore: emulator tooling, CI and owner setup guide`.

### Task 2: HR separate from admin, and temporary HR cover

**Files:**
- Modify: `src/domain/permissions.ts`, `src/domain/permissions.test.ts`, `src/domain/leave.ts`, `src/domain/leave.test.ts`, `src/features/leave/LeavePage.tsx` (caller of `leaveApprovalAction`), `src/types/index.ts`
- Create: `scripts/role-review.mjs`

**Interfaces:**
- Produces:
  - `type RoleGrants = Partial<Record<Role, { until: number }>>` (in `src/types`).
  - `effectiveRoles(roles: RoleSet, grants: RoleGrants | undefined, nowMs: number): RoleSet`. A grant adds the role while `until > nowMs`.
  - `isHR(roles) => !!roles.hr`.
  - `seesCompanyWide(roles) => !!roles.admin || !!roles.hr || !!roles.executive`.
  - `seesPrivate(roles) => !!roles.hr || !!roles.executive`. This covers leave reasons and appraisals; executives are read-only.
  - `canDecideCorrections(roles) => !!roles.hr`.
  - `leaveApprovalAction(r, a: { isHR: boolean; isLineManager: boolean; hasLineManager: boolean; isOwner: boolean })`. The `isAdmin` field is removed; one-step leave is approved by the line manager or HR; `isOwner` always returns `null`.

- [ ] **Step 1: Write failing tests** in `permissions.test.ts`:
  - `hr alone is HR`: `isHR({hr:true})` is true, and `isHR({admin:true})` is false.
  - `admin alone sees no private data`: `seesPrivate({admin:true})` is false.
  - `active grant adds hr`: `effectiveRoles({employee:true}, {hr:{until:2000}}, 1000).hr` is true.
  - `expired grant gives nothing`: `effectiveRoles({employee:true}, {hr:{until:1000}}, 1000).hr` is falsy.
- [ ] **Step 2: Write failing tests** in `leave.test.ts`:
  - `admin alone cannot give final approval`: `{status:'manager_approved'}` with `{isHR:false,isLineManager:false,hasLineManager:true,isOwner:false}` returns null.
  - `HR approves one-step leave`: `{status:'pending',singleStage:true}` with isHR true returns 'final'.
  - `nobody approves their own request`: isOwner true with isHR and isLineManager true returns null.
- [ ] **Step 3: Run** `npx vitest run src/domain`. Expected: the new tests fail.
- [ ] **Step 4: Implement** the signatures above. Update every caller that the type checker finds (`LeavePage.tsx` passes `isOwner: r.uid === me.uid`).
- [ ] **Step 5: Run** `npx vitest run && npx tsc --noEmit`. Expected: all pass, clean.
- [ ] **Step 6: Write `scripts/role-review.mjs`.**
  - It takes the service-account path and DB URL as arguments, reads `roles` and `usersPublic`, and prints a table: name, current roles, what changes.
  - What changes: "admin-only: loses final leave approval, time-fix decisions, appraisal access"; "hr-only: gains HR powers"; "admin+hr: no change".
  - It is read-only, with no writes.
- [ ] **Step 7: Commit:** `feat(domain): HR role separate from admin, temporary HR cover`.

### Task 3: Server foundation

**Files:** Create `server/lib/{store,store.memory,errors,caller,audit,handler,settings}.ts` and `server/lib/lib.test.ts`.

**Interfaces:**
- Produces:
  - `interface Store { get<T>(path: string): Promise<T | null>; update(updates: Record<string, unknown>): Promise<void>; transaction<T>(path: string, fn: (cur: T | null) => T | undefined): Promise<{ committed: boolean; value: T | null }>; newId(): string; now(): Date }`.
  - `adminStore(db: admin.database.Database, clock?: () => Date): Store`.
  - `memoryStore(seed?: object, now?: Date): Store & { dump(): object }`. Multi-path `update` with `null` deleting. `transaction` aborts when `fn` returns `undefined`.
  - `type ErrorCode = 'unauthenticated' | 'forbidden' | 'bad_request' | 'not_found' | 'conflict' | 'not_working_day' | 'outside_geofence' | 'location_required' | 'already_clocked_in' | 'not_clocked_in' | 'early_out_needed' | 'stage_mismatch' | 'field_not_allowed' | 'invite_invalid' | 'invite_expired' | 'rate_limited'`.
  - `class ApiError extends Error { constructor(public code: ErrorCode, public status: number) }`. Statuses: unauthenticated 401, forbidden 403, not_found 404, rate_limited 429, all others 400 or 409 (conflict, already_clocked_in).
  - `interface Caller { uid: string; roles: RoleSet; name: string; reportingManager?: string; gender?: 'male' | 'female' }`.
  - `loadCaller(store: Store, uid: string): Promise<Caller>`. It reads `roles/$uid`, `roleGrants/$uid` and `usersPublic/$uid`, and applies `effectiveRoles` with `store.now()`. A missing profile or an archived user is `forbidden`.
  - `auditUpdate(store: Store, actor: string, action: string, detail: Record<string, unknown>): Record<string, unknown>`. It returns `{ ['audit/'+id]: { actor, action, at: store.now().getTime(), detail } }`, to be merged into the same `update`.
  - `handle<I, O>(core: (store: Store, caller: Caller, input: I) => Promise<O>, opts?: { anonymous?: boolean }): (req: Request) => Promise<Response>`. It handles POST only, the `Authorization: Bearer <idToken>` header, JSON body, and returns `{ ok: true, data }` or `{ ok: false, error: code }`. Unknown errors are logged and returned as 500 `{ error: 'server' }`.
  - `loadSettings(store): Promise<AttendanceSettings>` and `loadLeaveTypes(store): Promise<LeaveType[]>`, with defaults from `domain/`.

- [ ] **Step 1: Write failing tests** in `server/lib/lib.test.ts`:
  - `memoryStore multi-path update and delete`.
  - `transaction aborts on undefined`.
  - `loadCaller applies active cover`.
  - `loadCaller refuses archived user with forbidden`.
  - `auditUpdate uses store clock`.
- [ ] **Step 2: Run** `npx vitest run server/lib`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the modules. `adminStore` initialises `firebase-admin` once from `FIREBASE_SERVICE_ACCOUNT` / `FIREBASE_DB_URL`, as `admin-import.mjs` does today, and maps `transaction` to `ref.transaction`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(server): store, caller, audit and handler foundation`.

### Task 4: Client server-call helper

**Files:** Create `src/services/api.ts` and `src/services/api.test.ts`.

**Interfaces:**
- Produces:
  - `type ServerFn = 'clock' | 'leave' | 'correction' | 'early-out' | 'appraisal' | 'invite' | 'accept-invite' | 'roles' | 'notify'`.
  - `callServer<T>(fn: ServerFn, body: unknown, opts?: { anonymous?: boolean }): Promise<T>`. It POSTs to `/.netlify/functions/<fn>` with the current user's ID token and throws `ServerError`.
  - `class ServerError extends Error { code: ErrorCode | 'server' | 'offline' }`. `TypeError` from `fetch` becomes `'offline'`.
  - `messageFor(code): string`. The exact copy:
    - `outside_geofence`: "You're outside the office zone, so you can't clock in at the office."
    - `location_required`: "Allow location access to clock in at the office."
    - `already_clocked_in`: "You're already clocked in."
    - `not_clocked_in`: "You haven't clocked in today."
    - `early_out_needed`: "Ask your line manager before leaving early."
    - `not_working_day`: "Today isn't a working day."
    - `forbidden`: "You don't have permission to do that."
    - `invite_invalid`: "This invitation link isn't valid. Ask your admin for a new one."
    - `invite_expired`: "This invitation has expired. Ask your admin for a new one."
    - `rate_limited`: "Too many requests. Try again in a few minutes."
    - `offline`: "No connection. Check your signal and try again."
    - Anything else: "Something went wrong. Try again."
- [ ] **Step 1: Failing tests** with a stubbed `fetch`:
  - `sends bearer token and body`.
  - `maps error body to ServerError code`.
  - `network failure becomes offline`.
  - `messageFor outside_geofence returns exact copy`.
- [ ] **Step 2: Run**, then **implement**, then **run**. Expected: PASS.
- [ ] **Step 3: Commit:** `feat(client): callServer helper with plain-English errors`.

### Task 5: Clock-in on the server, with the offline rule

**Files:**
- Create: `src/domain/offline.ts`, `src/domain/offline.test.ts`, `server/clock.ts`, `server/clock.test.ts`, `netlify/functions/clock.mts`
- Modify: `src/types/index.ts` (`AttendanceRecord` gains optional `stampedBy?: 'server' | 'device'`, `review?: { reason: 'offline_unverified'; at: number }`, `deviceId?: string`), `src/services/db.ts` (`clockIn`, `clockOut`, `confirmWfh`, `declareClient` call `callServer('clock', …)`; signatures unchanged, and the `time` argument is ignored and deprecated in a comment)

**Interfaces:**
- Produces:
  - `type OfflineStamp = { deviceTime: number; offsetMs: number; lastSyncAt: number }` (all ms epoch; `offsetMs` = server − device at the last sync).
  - `acceptOffline(s: OfflineStamp, nowMs: number): { accept: true; at: number } | { accept: false }`.
  - `type ClockInput = { action: 'in'; location: 'office'; position?: Position; offline?: OfflineStamp; deviceId?: string } | { action: 'out'; offline?: OfflineStamp } | { action: 'wfh' } | { action: 'client'; dates: string[]; clientId: string }`.
  - `clock(store, caller, input): Promise<{ date: string; time: string; flagged: boolean }>`.

`acceptOffline` rule (the spec leaves the exact test to the builder; these values are now fixed): `at = deviceTime + offsetMs`. Accept only if all of these hold:
- `businessDate(new Date(at)) === businessDate(new Date(nowMs))`;
- `nowMs - at <= 12 h`;
- `at <= nowMs + 60_000`;
- `at >= lastSyncAt`;
- `nowMs - lastSyncAt <= 7 days`.

- [ ] **Step 1: Failing tests** in `offline.test.ts`:
  - `accepts same-day stamp sent 3 h later`.
  - `rejects stamp from yesterday`.
  - `rejects stamp in the future`.
  - `rejects stamp older than 12 h`.
  - `rejects when last sync is 8 days old`.
  - `applies offset`: device clock 10 min slow and `offsetMs` = +600000 gives `at` equal to the true time.
- [ ] **Step 2: Failing tests** in `clock.test.ts`, using `memoryStore` with settings `DEFAULT_SETTINGS` and geofence `{enabled:true, lat:6.43, lng:3.42, radiusM:150}`, at server time Mon 2026-12-21 07:58 Lagos:
  - `online in ignores device clock`: a body with `time: '06:00'` and no `offline` still records 07:58.
  - `online in uses server date and time`: record `records/u1/2026-12-21` has `clockIn: '07:58'` (the `businessTime` format), `stampedBy: 'server'`, `source: 'self'`, and an audit entry `clock.in`.
  - `office in outside geofence fails outside_geofence`.
  - `office in without position fails location_required`.
  - `second in is refused`: `already_clocked_in`.
  - `in on a holiday fails not_working_day`: server date 2026-12-25.
  - `out before workEnd without approved earlyOut fails early_out_needed`.
  - `out before workEnd with approved earlyOut succeeds`.
  - `out without in fails not_clocked_in`.
  - `offline in from 3 h ago keeps device time, stampedBy device`.
  - `offline in from yesterday evening is stamped on arrival and flagged`: today's date, server time, `review.reason 'offline_unverified'`, and `flagged: true`.
  - `client declares only working days between today and today+30`: other dates give `bad_request`.
  - `executive cannot clock`: `forbidden`.
- [ ] **Step 3: Run**. Expected: FAIL.
- [ ] **Step 4: Implement** `acceptOffline`, then `clock`. The gating mirrors today's `ClockCard.tsx`:
  - working day only;
  - office needs a position within the geofence when it is enabled (`evaluateGeofence`);
  - before `settings.workEnd`, clocking out needs `earlyOut/$uid/$date.status === 'approved'`.

  `in` uses `store.transaction` on `records/$uid/$date/clockIn` so that it is set only when it was null. `wfh` and `client` write `declared: true` records as `confirmWfh` and `declareClient` do today. Every write merges `auditUpdate`.
- [ ] **Step 5: Write `netlify/functions/clock.mts`:** `export default handle(clock)`.
- [ ] **Step 6: Switch `db.ts`** clock functions to `callServer('clock', …)`. `ClockCard.tsx` still passes `getPosition()` output for office. Add `position` to the `clockIn` call there; this is the only screen edit allowed in this plan.
- [ ] **Step 7: Run** `npx vitest run && npx tsc --noEmit`. Expected: PASS, clean.
- [ ] **Step 8: Commit:** `feat(server): server-stamped clock-in with offline acceptance rule`.

### Task 6: Leave on the server, private reasons, team-away index

**Files:**
- Create: `server/leave.ts`, `server/leave.test.ts`, `netlify/functions/leave.mts`, `scripts/backfill-privacy.mjs`
- Modify: `src/services/db.ts` (`applyLeave`, `cancelLeave`, `managerApproveLeave`, `adminApproveLeave`, `rejectLeave` call `callServer('leave', …)`), `src/services/hooks.ts` (add `useLeaveReason(uid, id)` reading `leaveReasons/$uid/$id`)

**Interfaces:**
- Produces:
  - `type LeaveInput = { action: 'apply'; typeId: string; startDate: string; endDate: string; reason?: string } | { action: 'withdraw'; id: string } | { action: 'approve' | 'reject'; ownerUid: string; id: string; note?: string }`.
  - `leave(store, caller, input): Promise<{ id: string; status: LeaveStatus }>`.
  - New nodes:
    - `leaveReasons/$uid/$id: { reason: string }`.
    - `teamAway/$managerUid/$date/$uid: true`, for each working day of a live (pending, manager_approved or approved) request whose owner has a `reportingManager`.

- [ ] **Step 1: Failing tests:**
  - `apply computes days and singleStage from settings`. The request's `singleStage` field is ignored if sent.
  - `apply refuses overlap with own live leave`: `conflict`.
  - `apply refuses a type not available to caller's gender`: `bad_request`.
  - `apply stores reason only in leaveReasons`: `leaves/u1/<id>` has no `reason`.
  - `apply writes teamAway for each working day`.
  - `line manager approve moves to manager_approved`.
  - `HR approve of manager_approved gives approved`.
  - `admin-only cannot approve`: `forbidden`.
  - `nobody approves their own request`: `forbidden`.
  - `reject removes teamAway`.
  - `withdraw only while pending or manager_approved`.
- [ ] **Step 2: Run**, then **implement**, then **run**. Use `workingDaysBetween`, `overlaps`, `leaveTypesFor` and `leaveApprovalAction` from `domain/leave`. Names for `managerApprovedBy` and `approvedBy` come from `caller.name`.
- [ ] **Step 3: Write the wrapper**, switch `db.ts`, and show the reason via `useLeaveReason` where `LeavePage` shows reasons today.
- [ ] **Step 4: Write `scripts/backfill-privacy.mjs`.**
  - Arguments: service-account path, DB URL, `--apply`. Default is a dry run that prints counts.
  - With `--apply` it copies each `leaves/$uid/$id/reason` to `leaveReasons`, writes `teamAway` for live requests, and then, in a second pass after verifying both copies exist, sets `leaves/.../reason` to null.
- [ ] **Step 5: Run** all tests and the type check. Expected: PASS.
- [ ] **Step 6: Commit:** `feat(server): leave decisions on the server, private reasons, team-away index`.

### Task 7: Time fixes and early leave on the server

**Files:**
- Create: `server/correction.ts`, `server/earlyOut.ts` and their tests, `netlify/functions/correction.mts`, `netlify/functions/early-out.mts`
- Modify: `src/services/db.ts` (`requestCorrection`, `cancelCorrection`, `decideCorrection`, `requestEarlyOut`, `cancelEarlyOut`, `decideEarlyOut`)

**Interfaces:**
- Produces:
  - `type CorrectionInput = { action: 'request'; date: string; clockIn?: string | null; clockOut?: string | null; workLocation?: WorkLocation; reason: string } | { action: 'cancel'; id: string } | { action: 'decide'; ownerUid: string; id: string; approve: boolean }`.
  - `type EarlyOutInput = { action: 'request'; reason: string } | { action: 'cancel' } | { action: 'decide'; ownerUid: string; approve: boolean }`. The early-out date is always the server's `businessDate`.
- [ ] **Step 1: Failing tests:**
  - `correction decide is HR only`: admin-only and line manager get `forbidden`.
  - `approved correction writes record with source correction and audit in one update`.
  - `correction request for a future date fails bad_request`.
  - `reason longer than 300 chars fails bad_request`.
  - `early-out decided by line manager`.
  - `early-out falls to HR when requester has no line manager`.
  - `early-out request after workEnd fails bad_request`.
- [ ] **Step 2: Run**, then **implement**, then **run**. The approved-correction record patch is the same as today's `decideCorrection` in `db.ts` (lines 240–282).
- [ ] **Step 3: Write the wrappers**, switch `db.ts`, then run tests and the type check. Expected: PASS.
- [ ] **Step 4: Commit:** `feat(server): time fixes and early leave decided on the server`.

### Task 8: Appraisals locked by stage and field

**Files:**
- Create: `server/appraisal.ts`, `server/appraisal.test.ts`, `netlify/functions/appraisal.mts`
- Modify: `src/domain/appraisal.ts`, `src/domain/appraisal.test.ts`, `src/services/db.ts` (`createAppraisal`, `saveAppraisal`, `advanceAppraisal`)

**Interfaces:**
- Produces:
  - `applyAppraisalPatch(current: Appraisal, patch: Partial<Appraisal>, role: 'employee' | 'pm' | 'manager' | 'hr'): Appraisal`. It throws `field_not_allowed` for any field the role may not write at its stage.
  - Write map, exact:
    - **employee:** `position`, `qualification`, `yearsInPosition`, `employeeComment`, `kpis[i].staff`, `qualitative[s].items[j].staff`.
    - **pm:** `kpis[i].pm`.
    - **manager:** `kpis[i].manager`, `qualitative[s].items[j].manager`, `strengths`, `improvements`, `lineManagerRecommendation`.
    - **hr:** `finalScore`, `hrSignOff`. `finalGrade` is computed by the server with `gradeForPercent`.
    - `kra`, `kpi`, `target`, the participants and `stage` are never patchable; they are set only by `create`.
  - `type AppraisalInput = { action: 'create'; appraisal: Appraisal } | { action: 'save'; uid: string; id: string; patch: Partial<Appraisal> } | { action: 'advance'; uid: string; id: string; patch: Partial<Appraisal> }`. The server computes `advance`'s target stage with `nextAppraisalStage`; the client no longer sends `toStage`.
  - The acting role comes from `appraisalEditFlags`, with `isHr = isHR(caller.roles)`.
- [ ] **Step 1: Failing tests:**
  - `employee cannot write manager scores`.
  - `nobody edits after advancing`: employee save at stage 'pm' gives `stage_mismatch`.
  - `kpi text is not patchable`.
  - `hr final sets grade from percent`.
  - `HR appraisee is signed off by executive, not HR`.
  - `create is HR only`.
- [ ] **Step 2: Run**, then **implement**, then **run**. Keep `appraisalIndex` updates in `create`, as today.
- [ ] **Step 3: Write the wrapper** and switch `db.ts`. In `AppraisalForm.tsx`, the `advanceAppraisal(...)` callers drop the `toStage` argument; this is a signature change only.
- [ ] **Step 4: Run** all tests and the type check. **Commit:** `feat(server): appraisals locked by stage and field`.

### Task 9: Invitation-only joining

**Files:**
- Create: `server/invite.ts`, `server/invite.test.ts`, `netlify/functions/invite.mts`, `netlify/functions/accept-invite.mts`, `src/features/auth/JoinPage.tsx`
- Modify: `src/context/AuthContext.tsx` (remove `signUp` and `createUserWithEmailAndPassword`), `src/features/auth/LoginPage.tsx` (remove the sign-up form, add the line "New here? Ask your admin for an invitation."), the router (route `/join` to `JoinPage`, public), `netlify/functions/admin-import.mjs` (create invites instead of accounts)

**Interfaces:**
- Produces:
  - `type InviteInput = { email: string; firstName: string; lastName: string; roles: RoleSet; reportingManager?: string; department?: string; position?: string }`.
  - `createInvite(store, caller, input): Promise<{ id: string; link: string }>`. Admin only. The email domain must equal `ALLOWED_EMAIL_DOMAIN` (default `acedconsulting.com`).
    - It stores `invites/$id: { emailLower, firstName, lastName, roles, reportingManager?, department?, position?, tokenHash, expiresAt, createdBy, usedAt?: number }`, with `tokenHash = sha256(token)` and `expiresAt = now + 7 days`.
    - The token is 32 random bytes as base64url.
    - The link is `${URL}/join?i=${id}&t=${token}`. The invite email is sent with the Task 10 notify template `invite`.
  - `acceptInvite(store, auth: { createUser(email, password, displayName): Promise<string> }, input: { id: string; token: string; password: string }): Promise<{ email: string }>`. Anonymous. Password at least 8 characters.
    - Inside a `store.transaction` on `invites/$id/usedAt`, it checks the hash, expiry and that the invite is unused.
    - It then creates the auth user and writes `usersPublic/$uid`, `roles/$uid` and an audit entry `invite.accepted`.
- [ ] **Step 1: Failing tests:**
  - `admin only`: HR-only gets `forbidden`.
  - `other domain refused`.
  - `accept creates profile and roles`.
  - `wrong token gives invite_invalid`.
  - `used twice gives invite_invalid and creates one user`.
  - `after 7 days gives invite_expired`.
- [ ] **Step 2: Run**, then **implement**, then **run**.
- [ ] **Step 3: Write `JoinPage`.**
  - It reads `i` and `t`, asks for a password twice, calls `callServer('accept-invite', …, {anonymous:true})`, then signs in with the email returned.
  - It uses today's login styles; the redesign comes in phase 3.
- [ ] **Step 4: Remove open sign-up** from `AuthContext` and `LoginPage`. Change `admin-import.mjs` to call the shared `createInvite` core for each row.
- [ ] **Step 5: Run** all tests and the type check. **Commit:** `feat: invitation-only joining`.

### Task 10: Roles, cover and notifications on the server

**Files:**
- Create: `server/roles.ts`, `server/notify.ts` and their tests, `netlify/functions/roles.mts`, `netlify/functions/notify.mts`
- Delete: `netlify/functions/notify.mjs`
- Modify: `src/services/db.ts` (`setRoles`), `src/services/notify.ts` (send `{ kind, refUid, refId }` only)

**Interfaces:**
- Produces:
  - `type RolesInput = { action: 'set'; uid: string; roles: RoleSet } | { action: 'grantCover'; uid: string; until: number } | { action: 'revokeCover'; uid: string }`. Admin only.
    - `grantCover` requires `until` to be later than now and at most 90 days ahead.
    - An admin cannot remove their own `admin` flag (`bad_request`).
    - Every action is audited.
  - `type NotifyInput = { kind: 'leave' | 'correction' | 'earlyout' | 'appraisal'; refUid: string; refId: string }`.
    - The server loads the referenced item and works out the recipients itself:
      - `leave`: the line manager at stage pending, HR at manager_approved;
      - `correction`: HR;
      - `earlyout`: the line manager, or HR if there is none;
      - `appraisal`: the current stage owner.
    - It builds subject and body from fixed templates (today's HTML), using only stored names and dates.
    - Rate limit: 20 calls per caller per hour, in `rateLimits/$uid/{windowStart,count}`.
    - The internal `sendTemplate(to, template, vars)` is also used by `createInvite` (template `invite`).
- [ ] **Step 1: Failing tests:**
  - `HR-only cannot set roles`.
  - `cover until in the past refused`.
  - `admin cannot drop own admin`.
  - `notify picks line manager for pending leave`.
  - `notify ignores caller-supplied text`: the body contains only the template.
  - `21st call in an hour gives rate_limited`.
  - `caller with no link to the item gets forbidden`.
- [ ] **Step 2: Run**, then **implement** (Resend call is injected so tests don't send), then **run**.
- [ ] **Step 3: Write the wrappers**, switch the client, delete `notify.mjs`, then run tests and the type check. **Commit:** `feat(server): roles, HR cover and notifications checked on the server`.

### Task 11: Lock down the database rules

**Files:** Modify `database.rules.json`. Create `rules/database.rules.test.ts`.

**Interfaces:**
- Consumes: the node layout from Tasks 5–10.
- Rule expressions (write them once as repeated expressions; the rules file has no functions):
  - HR: `root.child('roles').child(auth.uid).child('hr').val() === true || root.child('roleGrants').child(auth.uid).child('hr').child('until').val() > now`.
  - Signed-in with a profile: `auth != null && root.child('usersPublic').child(auth.uid).exists()`.

Target rules:

| Path | Read | Write from the browser |
|---|---|---|
| `usersPublic` | profile holder | self may update `phone` and `gender` only, and only when the profile exists; admin may update the others (the Directory screen) |
| `roles`, `roleGrants` | profile holder | none |
| `records/$uid` | self, line manager, admin, HR, executive | **none** |
| `leaves/$uid` | self, line manager, admin, HR, executive | **none** |
| `leaveReasons/$uid` | self, line manager, HR, executive (**not admin**) | none |
| `teamAway/$mgr` | the manager, members whose `reportingManager` is `$mgr`, HR | none |
| `corrections`, `earlyOut` | as today, with HR in place of admin+hr | **none** |
| `appraisals`, `appraisalIndex` | as today, with HR = the expression above (**admin-only loses access**) | **none** |
| `invites`, `rateLimits` | none | none |
| `settings`, `announcements` | profile holder | admin |
| `leaveEntitlements` | as today | admin |
| `notifs/$uid` | self | self (mark read) |
| `audit` | admin | **none** (server only) |

- [ ] **Step 1: Write failing emulator tests** using `initializeTestEnvironment({ projectId: 'aced-rules-test', database: { rules, host: '127.0.0.1', port: 9000 } })`, seeded with `withSecurityRulesDisabled`:
  - `staff cannot write own record`.
  - `staff cannot write leave directly`.
  - `admin-only cannot read leaveReasons`.
  - `hr-only can read leaveReasons`.
  - `active cover can read leaveReasons`.
  - `expired cover cannot read leaveReasons`.
  - `admin-only cannot read appraisals`.
  - `user without profile cannot read usersPublic`.
  - `self cannot change own reportingManager or roles`.
  - `teammate can read teamAway of own manager, outsider cannot`.
  - `nobody can read invites`.
  - `audit cannot be written from the browser`.
- [ ] **Step 2: Run** `npm run test:rules`. Expected: FAIL against the old rules.
- [ ] **Step 3: Rewrite `database.rules.json`** to the table above.
- [ ] **Step 4: Run** `npm run test:rules`. Expected: all PASS. Then run `npx vitest run && npx tsc --noEmit && npm run build`. Expected: PASS, clean, build OK.
- [ ] **Step 5: Commit:** `feat(rules): browser is read-mostly; HR, admin and privacy enforced in rules`.

### Task 12: End-to-end check on the test project

**Files:** Create `docs/setup/phase1-check.md`, a checklist with results.

- [ ] **Step 1:** With the owner's test project set up (Task 1 guide), deploy the rules to it with `npx firebase deploy --only database --project test`. Ask the owner first, because this changes the test project.
- [ ] **Step 2: Run** `netlify dev` with the test-project env vars and work through the checklist:
  - an admin invites a user, who joins through the link, signs in and clocks in (time stamped by the server);
  - they apply for leave, the line manager approves, HR approves;
  - an admin-only account cannot see the leave reason;
  - the user's appraisal locks after submit;
  - early leave and a time fix go through;
  - a second clock-in tap gets the plain message.

  Record pass or fail for each line in `phase1-check.md`.
- [ ] **Step 3: Commit:** `docs: phase 1 end-to-end check results`.
