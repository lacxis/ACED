# Phase 5: appraisal upgrades

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** the appraisal upgrades in section 7 of the design doc, built to the approved `aced-appraisals` mockup.

**Architecture:** scoring and the stage machine stay pure functions in `src/domain/appraisal.ts` (split into `appraisal-score.ts` and `appraisal-flow.ts` if it passes about 400 lines). Every write goes through `server/appraisal.ts`; the database rules keep appraisals server-written. A new `appraisalCycles/{cycleId}` node holds what is fixed when a cycle starts. One new scheduled function moves appraisals on when a reply or a talk is overdue, and sends reminders.

**Tech stack:** as phases 3 and 4 (React, TypeScript, Vite, Firebase RTDB, Netlify functions, vitest, rule tests on the emulator, Playwright e2e on `aced-attendance-test`).

**Spec:** `docs/superpowers/specs/2026-12-20-aced-redesign-design.md` section 7, plus the owner's decisions of 21 Dec 2026 recorded there. Mockup: `projects-review/design-concepts/aced-appraisals` (approved 21 Dec 2026).

Branch `redesign`. Nothing is pushed or deployed without the owner's yes. Each slice ends like phases 3 and 4: unit tests, rule tests where rules change, type check, build, bundle check, axe and width pass at 360 and 1360 px in both looks where a screen changes, one local commit.

## Global constraints
- The form's key converts scores: 0 = below 50%, 1 = 50%, 2 = 70%, 3 = 80%, 4 = 90%, 5 = 100%; averages fall on the straight line between. Grade bands as `gradeForPercent`.
- A finished appraisal is never rescored, by a new formula or anything else.
- Admin never reads scores (design doc, section 3). HR powers come from the `hr` role alone.
- Only one talk per appraisal. Reply window 5 working days; talk 5 working days; second reply 2 working days. Working days use `isWorkingDay` with the company holidays.
- Every stage change, send-back, override, extension and formula use is written to the audit log.
- Old appraisals (stages employee, pm, manager, hr, complete, with no cycle record) keep working.

## Review focus
1. An appraisal that is partly scored when HR applies a new formula: recalculated once, the finished ones in the same quarter unchanged.
2. A rater who is missing (no project manager): their weight is shared out over the raters who exist, so the total stays 100%.
3. Deadlines that fall on a weekend or holiday move to the next working day; the scheduled function run twice in a row moves nothing twice.
4. Send-back from HR to the line manager after the employee has already agreed: the employee is asked again, since the scores may change.
5. An employee who is also a line manager or HR never acts on their own appraisal at any new stage.

---

| # | Slice | What |
|---|---|---|
| 1 | **Scoring** | `keyPercent(avg)` for the form's key, and `scoreAppraisal(a, formula?)` returning `{ percent, grade, provisional }`. Without a formula: the key applied to the average of every score given (replaces `provisionalScore`, which divided by 5). With one: per section and rater, average the scores, convert by the key, weight them; a missing rater's weight is shared out over the others. Formula shape `{ weights: { section: 'kpi' \| 'qual', rater: 'staff' \| 'pm' \| 'manager', pct: number }[] }`, checked to total 100. Settings > Appraisals for HR: enter weights, see the total, "Try it on" a past appraisal (mockup's "Scoring formula"). Server-validated and audited. |
| 2 | **Cycles** | `appraisalCycles/{cycleId}`: name, period, formula copied when the cycle starts (or none), due date per stage, reply-by date, `formulaAppliedAt`. Starting a cycle creates the appraisals for the chosen people and pre-fills section 2 from last cycle's drafted goals. **Apply the formula once** to an open cycle: confirm screen listing what changes; unfinished appraisals recalculated, finished ones untouched; refused a second time. |
| 3 | **Stages** | New stages after the line manager: `acknowledge` (employee: "I agree" or "I'd like to discuss", picking items or writing a note), `talk` (line manager records the outcome: changed scores with a reason, old and new kept, or kept with a reason), `reply` (employee: "I agree" or "I still disagree"), then `hr`. Send back to the previous stage with a note at any review stage, kept in `history`. HR's final percentage differing from the calculated one needs a reason. HR can send back for the talk, and extend one person's deadline by a week once. Write map per role and stage on the server, as today. |
| 4 | **Deadlines** | Scheduled `appraisal-deadlines` (daily, Lagos morning, with the phase 4 guard so a retry never repeats): no reply in 5 working days moves on, marked "No reply"; no talk recorded moves to HR marked "Talk didn't happen"; no second reply moves on. Reminders 3 days before and on each due date, by push or email as in phase 4. |
| 5 | **Screens: employee and line manager** | Following the mockup: the stage track ("2 of 5 stages finished"), self-review, "Not your turn yet" / "You've submitted", the result with "Are you happy with this?", the talk and "Your reply". Line manager: scoring with "Worth discussing" where self and manager differ by 2 or more, "Attendance this quarter" on the punctuality item (on-time rate and unexplained absences, information only), "Goals for next quarter", and "After you've talked". "Grade by quarter" for the person, their manager and HR. |
| 6 | **Screens: HR** | Stage board with a column per stage and Nudge per column (one a person a day, as phase 4); sign-off queue with the final result, the override reason box and the employee's answer; "How each manager scores" (each manager's average and spread against the company, nothing changed automatically); the cycle start and apply-formula screens from slices 1 and 2. Executive signs off HR's own appraisal, as today. |
| 7 | **Rules, e2e and wrap-up** | Rule tests proving every new node is server-written and admin cannot read scores. E2e on the test project: a full quarter with a discussion, a send-back and an override, in both looks. Release notes, the owner's decisions list, and the go-live checklist in `docs/setup/release.md` updated. |

## My calls (tell the owner)
- A 0 score counts as 40% on the straight line (the form only says "below 50%"). To confirm with HR with the weights.
- Until HR's weights arrive, results show "Provisional" and use the form's key on a plain average, so all 3s give 80%, B+.
- "Worth discussing" compares the employee's score with the line manager's only, not the project manager's.
- The next cycle's due dates default to 2 weeks per stage from the start date; HR can change them when starting the cycle.
