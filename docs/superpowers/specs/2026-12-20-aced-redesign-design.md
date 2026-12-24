# ACED Attendance redesign: design

20 December 2026. Branch `redesign`, based on `main` at `e6c38f1`.
Interactive reference: artifact "ACED design concepts, round two" (Aurora and Linen looks). Source for it: `projects-review/design-concepts/aced-v2/`.

## 1. Intent

ACED Attendance works, but it looks and feels like an internal tool, and it trusts the browser more than it should. The owner wants a product that feels professionally made and is a pleasure to open every morning, without losing any current function. It must also be secure, private, reliable on phones and fast.

Success means:
- staff clock in, plan leave and see their month without help;
- line managers decide requests from their phone in seconds, with the context they need on screen;
- HR runs approvals, appraisals and attendance reports from one place;
- the system, not the browser, decides who can do what and what time it is.

## 2. Goals, non-goals, anti-goals

**Goals**
- The chosen look: **Aurora** as the dark theme and **Linen** as the light theme, on every screen.
- New features for each role (section 6).
- The security and foundation fixes (section 8), done before the new look.
- Upgraded appraisals (section 7).
- Installable on phones, with offline clock-in.

**Non-goals**
- Changing backend vendor. This stays on Firebase Realtime Database, Firebase Auth and Netlify.
- Native iOS or Android apps. The app is installable from the browser; a native wrapper (for real lock-screen timers) is a later, separate decision.
- Payroll, in any form: no pay calculation and no payroll file. **Owner decision (21 Dec 2026).**
- Multiple project managers per appraisal (owner: "at the moment, no"). The data must allow it later (section 7).

**Anti-goals (would count as failure even if it works)**
- Any current function lost or changed without a stated reason.
- Converting or losing migrated history. The existing data layout stays readable as it is.
- Gamification that shames people: no public leaderboards, no streaks that reset harshly.
- "AI" flags that cannot explain themselves. Every flag states the rule that raised it.
- The app going live without the owner's go-ahead. All work stays on a branch, and every release is staged.

## 3. People and roles

Five roles, which can be combined on one person. Being a project manager is not a role.

| Who | Uses the app for |
|---|---|
| **Staff** (everyone except executives) | Clocking in and out, leave, time fixes, their month, their appraisal |
| **Line manager** (anyone people report to; derived from `reportingManager`) | Team today, first-stage approvals, early-leave requests, nudges, appraisal stage |
| **HR** | Final leave approval, time fixes, appraisal cycles and sign-off, company attendance, watchlist, attendance reports |
| **Admin** | Invitations, roles and reporting lines, settings, holidays, leave types, clients, audit log |
| **Executive** | Monday digest email; read-only company view if they log in; signs off HR's own appraisal. Does not clock in |
| **Project manager** (assigned per appraisal) | Scores key results on the appraisals they are assigned to. Nothing else |

The three who use the app daily are staff, line managers and HR.

### Change approved by the owner: HR separate from admin

Today HR powers need both `admin` and `hr` (`isHR` in `domain/permissions.ts`, and the same test in `database.rules.json`). New rule: the `hr` role carries HR powers on its own, and `admin` no longer implies any HR power.

| Action | Staff | Line manager | HR | Admin | Executive |
|---|---|---|---|---|---|
| Clock in/out, own leave, own fixes | yes | yes | yes | yes | no |
| First-stage leave approval, early leave | | own reports | | | |
| Sick leave approval (one step) | | own reports | yes | | |
| Final leave approval | | | yes | | |
| Decide time fixes | | | yes | | |
| See company register and watchlist | | own team | yes | register only | read-only |
| Leave reasons, appraisal scores | own | own reports | yes | **no** | read-only |
| Start appraisal cycles, final sign-off | | | yes | | signs off HR's own |
| Invite staff, set roles and reporting lines | | | | yes | |
| Settings, holidays, leave types, clients | | | | yes | |
| Audit log | | | | yes | |
| Grant temporary HR cover | | | | yes | |

**Temporary HR cover.** Admin can grant the `hr` role to a person with an end date. It is removed automatically when that date passes (checked on the server whenever permissions are read, and cleaned up by a scheduled function). The grant and its removal are written to the audit log.

**The `manager` role flag stays.** As today, it shows the team views to someone who has no reports yet (`managesPeople`). Approving still requires being the requester's line manager. *(Builder-check call.)*

**"Team" means people with the same line manager.** This drives the planner's teammate dots, clash warnings, the fewest-available figure and the availability chart. HR sees everyone. *(Builder-check call.)*

**Existing accounts.** Current `admin + hr` people keep both roles, so nothing changes for them. Before release, admin reviews the role list in a one-off screen that shows who loses what under the new rule.

## 4. Approaches considered

**Look.** Round one showed three concepts: the Ring, the Register and the Lights. Round two showed one product in three looks: Aurora (dark glass, glowing ring), Linen (warm paper, serif, watch-face ring) and Volt (bold Swiss style). **Chosen: Aurora for dark mode, Linen for light mode.** Volt is kept as a possible office wall display later.

**Where the rules are enforced.**
- A. Keep the browser writing straight to the database and only tighten the rules. This is the least work, but rules cannot use server time or run complex checks like the geofence, the leave chain or appraisal stages.
- **B. Chosen: sensitive actions go through server functions** (Netlify Functions using `firebase-admin`), which check the caller, apply the existing `domain/` rules and write the record together with its audit entry. The browser keeps reading directly, and the database rules become mostly read-only for these paths.
- C. Rewrite on a new backend. Rejected: it means a data migration and risk with no matching benefit.

**Clock time. Chosen by the owner: the server stamps the time.** For offline clock-in, see section 6.1.

**Joining. Chosen by the owner: invitation only.**

## 5. Visual design

**Themes.** One token set, two themes, switched by the existing theme toggle. The default follows the device setting.
- **Aurora (dark).** Deep navy background (`#050a1f`) with soft navy and orange light behind it, frosted glass panels, and an orange-to-amber glowing ring. Display font Unbounded, body font Manrope.
- **Linen (light).** Warm paper (`#f3ede2`) with faint grain, cream panels, thin ink lines, and the ring drawn like a watch face with minute ticks. Display font Fraunces (italic for emphasis), body font Instrument Sans.
- **Both.** ACED navy `#0b1b4d` and orange as the brand colours. Status colours keep the same meaning in both themes: in = green, late = amber, not in = red, home = blue, client = teal, leave = grey. Status is never shown by colour alone; a label is always present.
- **Exact values.** The `aced-v2/style.css` skins are the reference for tokens. The built app must match the reference closely (owner requirement).

**Design system.**
- Tokens as CSS custom properties: colour, type scale, 4px spacing grid, radius, motion.
- A small component set: Ring, Card, Button, Chip, Tabs, Sheet, SwipeCard, Calendar, Stat, List row, Command bar, Toast, Empty/Error/Loading states.
- The 531 inline style blocks go away. Tailwind is not added: the project uses plain CSS, and tokens in CSS keep it that way.

**Fonts.** Self-hosted, subset to Latin, and only the weights used. The theme not in use loads its fonts lazily.

**Motion.** 150–300 ms transitions, plus one entrance per screen. Everything respects `prefers-reduced-motion`.

**Accessibility.** WCAG 2.1 AA:
- contrast checked in both themes;
- every gesture has a button alternative: hold to clock in also works by holding Space or Enter, and every swipe card has Approve and Decline buttons;
- touch targets are at least 44px.

## 6. Features by role

### 6.1 Staff

**The Today ring.**
- A 12-hour dial from 7 am to 7 pm.
- It shows the working band (start to end), the late line, a "now" marker, and the time on site filling in.
- Clock in and out by **holding the centre for 0.8 s**, with progress shown as the hold fills.
- Chips show the location check ("Inside the office zone") and status.
- One plain sentence explains the moment. For example: "You usually get in at 7:56 on Mondays. 30 min to the late line." The "usually" time is the median of the person's own clock-ins on that weekday over the last 8 weeks. If there are fewer than 3 data points, the sentence is left out.
- Home and client days keep today's "declare" flow.

**One schedule for everyone (owner: nobody works different hours).** The company settings decide the ring, lateness and early leave. A per-person schedule is not needed.

**Server clock-in.** The browser sends the action, its location and its device time to `server/clock`. The server:
1. checks the caller and the date;
2. checks the geofence when it applies, using the existing `domain/geo` rules on the server;
3. stamps **server time**;
4. derives lateness;
5. writes the record and an audit entry.

**Offline clock-in.**
- With no connection, the app saves the action on the phone, with the device time and the device-to-server clock difference measured at its last successful sync, and shows "Saved on phone, will send".
- On reconnect it sends the action. The server accepts the device time only if all of these hold:
  - it is the same business day;
  - it was sent within 12 hours;
  - the last sync was within 7 days;
  - the corrected device time is within 2 minutes of plausible. This is the builder's call on the exact test: for example, it is not in the future, and it falls after the last known server contact.
- Otherwise the server stamps the time it receives the action and flags it for HR review, with the reason.

**Early leave.** Same rule as today: before the end of the working day, clocking out needs the line manager's yes. The hold opens a sheet with reason choices.

**On-time run with grace days.**
- The run counts consecutive working days with a record. On-time days continue it.
- A late day uses a grace day. There are 2 per calendar month, and the number is a setting.
- A missed office day with no leave ends the run.
- Leave, holidays and non-working days are skipped.
- Computed from records, never stored. Visible only to the person. No rankings.

**Leave planner.**
- Two-month calendar with holidays, the person's own requests, and a dot on days when a teammate is away, with the names of who is away. Teammates (same line manager), the line manager and HR can see the names; leave reasons stay private. *(Owner decision, 21 Dec 2026.)*
- **Smart picks:** three suggestions within the next 6 weeks and the person's balance:
  - "Longest break": the most days off in a row, with at least 2.5 days off per leave day;
  - "Best value": the highest days-off per leave day, using at least 2 leave days;
  - "Long weekend": the best single leave day.
- The algorithm and its tie-breakers are in `aced-v2/app.js` `bridges()`.
- Before sending, it shows the days off in a row and any clash with teammates' leave.
- Requests show a stage tracker: Sent, line manager, HR, Done.

**My month.**
- Four tap-through cards at the end of each month, or any time from the tab: days at work, on-time %, earliest arrival, and leave left with a link to the planner.
- Private to the person.

**Notifications.**
- Web push (Firebase Cloud Messaging) for decisions on your requests and for nudges.
- On iPhone this needs the app added to the home screen. The app explains that once, after the first clock-in.
- Email stays as the fallback and as the channel for people with push turned off.

**Live timer.** While someone is clocked in, a pinned notification shows the time on site where the platform allows it. Real lock-screen live activities are out of scope (they need a native wrapper).

### 6.2 Line manager

- **Team today.**
  - A one-sentence summary at the top ("7 of 9 working. Uche isn't in and has no leave. 2 requests waiting for you.").
  - An avatar grid with status rings.
  - A "Not in, no leave" list with **Nudge**. A nudge sends a push saying the person hasn't clocked in yet; it is limited to one per person per day and logged.
- **Approvals as swipe cards.** Swipe right to approve, left to decline, or use the buttons. Each card shows:
  - for leave: days left after approval, who else is away on those days, the fewest people available on any of the days, and a note that HR signs off next;
  - for sick leave: "your approval is final";
  - for early leave: the reason and hours worked today.

  A decline asks for an optional reason, which the requester sees.
- **Availability chart.** Next 8 working days: how many of the team are available, counting pending requests. Amber below a threshold, which is a setting (default: 75% of the team).
- **Friday team email.** A short weekly summary to each line manager. This is phase 4.

### 6.3 HR

- **Overview.** Stat tiles (in today, late, not in, remote, waiting for you) and the **floor ring**: everyone on one dial, each dot placed at its arrival time. Home and client are hollow dots; people not in are dashed dots beside the "now" marker.
- **Final sign-off list.** Leave that the line manager has approved, plus time fixes, with Approve and Decline.
- **Watchlist.** Rule-based flags, each with its reason and one action. The rules:
  - not in with no leave after the late line (and how many times this month);
  - two people clocking in from the same device within 10 minutes. The device ID is a random install ID kept by the app, not a hardware fingerprint;
  - late on 4 or more of the same weekday in the last 5 weeks;
  - more than 10 hours on site on 4 days in a week;
  - an offline clock-in that failed the plausibility check.

  The thresholds are settings. Dismissing a flag is logged.
- **Command bar (Ctrl/Cmd+K).** Approve waiting items, export, nudge everyone not in, open a person, jump to a screen. Available to HR and admin, with each person seeing only the commands their roles allow.
- **Attendance export.** A plain month CSV from Reports, for the people the viewer can already see: working days to date, days worked, days late, leave days by type, unexplained absences and missing clock-outs. The current day is not counted until it has ended. **Owner decision (21 Dec 2026): a day with no clock-out counts as worked and is flagged;** `monthStats` drops such days today and must be fixed. Holidays are excluded. A register CSV for any single day is also available. Both are generated on the server for the date range, so the browser no longer downloads whole histories.
- **Appraisals.** Section 7.
- **Executive Monday digest.** An email at 7 am Lagos time with last week's attendance %, late arrivals, unexplained absences, next week's leave, and appraisal progress. Sent by a scheduled function.

### 6.4 Admin

- **Invitations.** Admin enters an email address, a name, roles and a line manager. The server creates the invite, which is single-use and expires in 7 days. The person sets their password from the link. Open sign-up is removed, and the existing bulk import function creates invites the same way.
- **Joining and signing in (owner approved, 21 Dec 2026, sign-in mockup).** Order: password (one box with Show), add to Home Screen, reminders, day one. On iPhone the Home Screen app does not share Safari's sign-in and reminders only work there, so installing comes first and asks for one more sign-in. An expired invitation offers "Ask for a new link": admin approves it and the new link only goes to the invited address. The request must be rate-limited and reveal nothing about other accounts.
- **Settings, holidays, leave types and clients**, as today, in the new look. Whether a leave type is one step (`singleStage`) is read from the leave type on the server, never from the request.
- **Roles screen**, including temporary HR cover with an end date.
- **Audit log** viewer.
- **Owner decisions (21 Dec 2026, admin mockup approved):**
  - Changes to the working week or late time start on a chosen date (tomorrow or later). Days before it keep the old rules, so past reports never change. Today `deriveStatus` judges every past day by the current settings; settings need dated versions.
  - "Delete" is removed. People are archived only: sign-in is blocked, all records and the name are kept, and they can be restored.
  - Archiving a manager asks who their team reports to next and moves the whole team in the same step.

### 6.5 Executive

- Monday digest email.
- If they log in: a read-only company overview.
- They sign off HR's own appraisal (unchanged).

## 7. Appraisals

**Kept as today.**
- Quarterly cycles started by HR.
- Stages: employee, project manager (if assigned), line manager, HR. Stages with no assignee are skipped.
- Section 2 (key results, scored 0–5 by staff, project manager and line manager).
- Section 3 (five standard qualities, scored 0–5 by staff and line manager).
- The 0–5 key and the grade bands (A+ to D).
- DOCX import.
- An executive signs off when the employee is HR.

**Upgrades.**
1. **Official formula as a setting.** HR enters the weights (for example by rater and by section) in Settings > Appraisals. The formula is stored with each cycle when the cycle starts, so changing it later never rescores finished appraisals. Until weights exist, scores show as "Provisional" using today's average (`provisionalScore`). **HR will supply the formula later.** The builder should build a weights model that is flexible enough: weight per rater per section, with a check that they total 100%.
   - **Owner decision (21 Dec 2026): the form's key converts scores to percentages.** 0 = below 50%, 1 = 50%, 2 = 70%, 3 = 80%, 4 = 90%, 5 = 100%, with averages falling in between. Today's `provisionalScore` divides by 5 (all 3s give 60%, C) and must be replaced. The straight-line points between whole scores are my reading of the form's bands; confirm with HR when the weights arrive.
   - **Owner decision (21 Dec 2026): HR may apply a new formula once to an open quarter.** Unfinished appraisals are recalculated; finished ones never change. The action is confirmed first and written to the audit log.
2. **Override needs a reason.** If HR's final percentage differs from the calculated one, a reason is required and stored.
3. **Send back.** At any review stage, the current owner can return the appraisal to the previous stage with a note. Each return is recorded.
4. **Employee sees the result and responds** before HR's final sign-off. A new stage, `acknowledge`, sits between the line manager and HR. The employee chooses "I agree" or "I'd like to discuss", with an optional comment. If they don't respond within 5 working days, the appraisal moves on and the record says so.
   - **Owner decision (21 Dec 2026): "I'd like to discuss" goes to a talk before HR.** The employee picks the scores in question or writes a note. The line manager has 5 working days to talk and record the outcome: change their own scores (a reason is required, old and new scores are kept) or keep them (a reason is required). The employee then has 2 working days to choose "I agree" or "I still disagree". It goes to HR either way, and HR must give a reason if the employee still disagrees.
   - Only one talk per appraisal. If the line manager records nothing in time, it moves to HR marked "Talk didn't happen", which does not count against the employee, and HR can send it back to the line manager for the talk. HR can extend one person's deadline by a week. Future cycles set the reply date a week earlier.
5. **Gaps marked.** Where the self-score and the line manager's score differ by 2 or more on an item, the item is marked "Worth discussing" for the line manager and HR.
6. **Attendance as evidence.** The punctuality item under Discipline & Reliability shows the person's on-time rate and unexplained absences for the cycle period, taken from records. This is shown as information and is not added to the score automatically.
7. **Deadlines and reminders.** Each stage has a due date set when the cycle starts. Reminders go out 3 days before and on the due date, and HR sees a stage board with "nudge" for each column.
8. **Fairness view for HR.** For each line manager, the average and spread of the scores they gave this cycle, compared with the company. Nothing is changed automatically.
9. **Next quarter's goals.** At the line manager stage, the manager can draft next cycle's key results. They pre-fill the next cycle's section 2.
10. **Trend.** Each person sees their grade by quarter. Their line manager and HR see the same.
11. **Locked after submit.** Each role can write only its own fields, and only at its own stage. This is enforced on the server.

**Project managers.** One per appraisal for now. Store participants so that more than one can be added later without a data migration. For example, keep `pmUid` and add an optional `pmUids` that the code reads first. The builder may choose the shape.

## 8. Security, reliability and performance (done first)

1. Clock in and out through `server/clock` with server time and server-side checks (section 6.1). Staff can no longer write their own attendance records directly.
2. Invitation-only accounts. Profiles are created only by the server. Staff list, roles and settings are readable only by signed-in people who have a profile.
3. Appraisal writes go through `server/appraisal-advance`, which applies the stage and field rules.
4. The email/push function checks the caller, builds message text on the server from a fixed set of templates, and is rate-limited.
5. Leave decisions go through `server/leave-decide`; whether leave is one step comes from settings.
6. Time-fix decisions go through `server/correction-decide`.
7. One data layer with shared listeners and loading, error and retry states. Add an error boundary. Offline and online status is shown in the app.
8. Admin, reports, appraisal and settings screens load on demand. Target: the first load on a mid-range Android phone over 4G is interactive within 3 s, and the main bundle is under half of today's 692 kB. **Owner decision (21 Dec 2026): the 3 s target is a release gate, timed on a real mid-range Android phone over real 4G using a preview link.** Simulated tests are a guide only. The "main bundle" is the app's own entry chunk; Firebase and React load as separate, cached files.
9. Installable app: manifest, icons and a service worker for the app shell and the offline clock-in queue.
10. Continuous integration on GitHub: type check, unit tests, database-rules tests with the Firebase emulator, and a build.
11. Preview deploys use a separate Firebase test project, never production.

Every server function: verifies the ID token, loads roles on the server, applies `domain/` rules, writes the record and the audit entry in one multi-path update, and returns a clear error code that the UI turns into a plain message.

## 9. Architecture

- `src/domain/`: keep. Pure, tested rules shared by browser and server. Add: run/grace, planner suggestions, watchlist rules, appraisal formula, the acknowledge stage, and the new permissions.
- `netlify/functions/`: `clock`, `leave-decide`, `correction-decide`, `early-leave-decide`, `appraisal-advance`, `invite`, `accept-invite`, `notify`, `nudge`, `export`, plus scheduled `digest`, `reminders` and `expire-cover`. The existing `admin-import` is reused.
- `src/data/`: providers for staff, settings, today's register and the current user's records, with typed `loading | error | ready` states.
- `src/ui/`: tokens and components.
- `src/features/`: thin screens, grouped by role surface.
- **Privacy by node, not by field.** Realtime Database rules can't hide single fields, so private data lives in its own nodes, written only by server functions *(builder-check call)*:
  - `leaveReasons/$uid/$id` holds the reason, readable by the person, their line manager and HR;
  - `teamAway/$manager/$date/$uid: true` holds who is away, with no type and no reason, readable by that team;
  - admin's register shows "On leave", without the type.

  A one-off script copies reasons and away days from existing leave records into these nodes. It only adds data and leaves old records as they are. Once the copy is verified, the `reason` field in `leave` records is cleared.
- Database: the existing layout stays. New nodes: `invites`, `pushTokens`, `nudges`, `roleGrants` (cover with expiry), `settings/appraisal` and `settings/watchlist`. Each new field is optional, so old records still read.

## 10. Order of work

Each phase is a set of pull requests on `redesign`. **Owner decision: one big release.** Nothing goes live until all phases are done and the owner has approved a full preview. So the security work in phase 1 is built straight into the new structure, and the old screens are not rewired. A preview goes to the owner at the end of each phase.

**Owner decision: mockups first.** Before phase 3 builds them, the screens not yet in the round-two reference (admin, appraisals with stage board, fairness view, trend and acknowledge, reports, sign-in and invitations, executive overview, command bar) are added to the reference in Aurora and Linen and approved by the owner.

**All mockups approved (21 Dec 2026)**, the last three being offline Today, the command bar and the executive overview (`aced-last`), and phase 3 started. The Monday email shows numbers only, no names. Still open before launch: a sending address on the company domain (`MAIL_FROM`), without which invitations will not reach staff.

**Before phase 1 starts, the owner sets up the following, with a step-by-step guide:**
- a Firebase test project;
- a `firebase-admin` service account key in Netlify environment variables;
- FCM web push keys;
- scheduled functions on Netlify;
- GitHub Actions for the repo.

1. **Security:** section 8, items 1–6, with rule tests and the HR/admin split.
2. **Foundation:** data layer, error states, tokens and components, CI, installable app, test Firebase project.
3. **New look, by screen:** Today, then leave, my month, manager team and approvals, HR overview, admin screens, reports, sign-in and invitations.
4. **New features:** watchlist, command bar, exports, push notifications and nudges, digests and reminders.
5. **Appraisal upgrades** (the formula can be switched on when HR supplies it).

## 11. Acceptance checks

- All current tests still pass. New `domain/` rules have unit tests, and the database rules have emulator tests that prove the old direct writes are refused.
- Each role can do everything in its row of the permissions table and nothing outside it. Admin cannot read appraisal scores or leave reasons.
- An offline clock-in sent within the window keeps its time; one outside the window is stamped on arrival and flagged.
- Screens render with no console errors at 360, 768, 1024 and 1440 px in both themes, are keyboard-usable, and pass an axe scan.
- The built screens match the round-two reference closely in both themes.

## 12. Left to the builder

- Exact component APIs and file names within the folders above.
- The exact offline plausibility test, within the rules in 6.1.
- How the appraisal weights model is stored, within 7.1.
- How multiple project managers will be stored later, within section 7.
- Default thresholds not stated here, as long as they are settings.

## 13. Decided after the builder check

- One big release (section 10).
- Mockups of the remaining screens before they are built (section 10).
- One company-wide schedule (section 6.1).
- The owner has the Firebase, Netlify and GitHub logins and will do the setup, with my guide.
- My calls, marked *(builder-check call)*: keep the `manager` flag; "team" means same line manager; private data in separate server-written nodes.

## 14. Still to come from the owner

- HR's official appraisal scoring formula (it does not block the build).
