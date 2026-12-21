# Phase 4: new features

Branch `redesign`. Nothing is pushed or deployed without the owner's yes.
References: the design doc sections 6.1 to 6.5; approved mockups `aced-v2` (watchlist, nudge), `aced-last` (command bar, Monday email), `aced-signin` (reminders step).
Each slice ends like phase 3: unit tests, type check, build, bundle check, axe and width pass at 360 and 1360 px in both looks where a screen changes, one local commit.

Already done in phase 3: exports (slice 7), executive overview (slice 5), no-signal Today (slice 1).

| # | Slice | What |
|---|---|---|
| 1 | **HR's offline flag, server part** | The server keeps the tap time, the arrival time and the last sync on the record. An accepted offline clock that arrives more than 30 min after the tap (a setting) also goes to HR's "Times to check", with the reason. |
| 2 | **Watchlist** | `domain/watchlist.ts`: rule-based flags (not in after the late line, and how often this month; two people on one device within 10 min; late on 4 of the same weekday in 5 weeks; over 10 h on site on 4 days in a week; offline clock that failed the check). Thresholds in `settings/watchlist`. On HR's overview, each flag with its reason and one action. Dismiss is server-written and audited. |
| 3 | **Push, nudges and reminders** | Web push with Firebase Cloud Messaging, loaded only when used. `pushTokens/{uid}/{id}` written by the server. Decisions on requests go by push, email stays the fallback. **Nudge** on the manager's "Not in, no leave" list and for HR: one per person per day, logged. The joining step "Shall we remind you?" and a reminders switch on the Notifications page. Scheduled `reminders`: one push at the late line minus 15 min to people due in with no record and no leave. |
| 4 | **Command bar** | Ctrl/Cmd+K and a Commands button for HR and admin, as in `aced-last`: each sees only what their roles allow. Approve everything waiting and nudge everyone not in both show the list and ask first. |
| 5 | **Scheduled emails** | `digest` on Mondays at 7 am Lagos: the executive email, numbers only. `team-week` on Fridays: a short summary to each line manager (numbers, plus names of their own team only). `expire-cover`: tidies ended HR cover. All scheduled functions share one guard so a retry never sends twice. |

## Decided while building
- The old "Times to check" list on HR's overview is now part of the watchlist, with the times the server saw.
- Reminders, nudges and decisions go by push where the person has turned notifications on, otherwise by email. A nudge is one a person a day, from their line manager or HR.
- The command bar's person card for HR shows today's status with a Nudge when they're not in; for admin, a person opens in People.
- The Friday email is sent at 6 pm Lagos so the whole Friday counts.

## My calls (tell the owner)
- Reminder time: 15 min before the late line (so it moves with the late time), working days only, never on leave, holidays or home days. A second reminder an hour after work goes to anyone still clocked in.
- The live timer becomes one quiet notification on clock-in ("Clocked in at 7:56"), removed on clock-out. A ticking timer needs a native app.
- Push needs the owner's setup step 4 (`VITE_FB_VAPID_KEY`) and step 5 (scheduled functions) in `docs/setup/environments.md`. Until then, everything falls back to email and the code is tested with fakes.
