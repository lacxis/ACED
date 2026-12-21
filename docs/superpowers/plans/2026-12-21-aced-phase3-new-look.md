# Phase 3: the new look, screen by screen

Branch `redesign`. Nothing is pushed or deployed without the owner's yes.
References: approved mockups in `projects-review/design-concepts/` (`aced-v2`, `aced-last`, `aced-reports`, `aced-admin`, `aced-signin`, `aced-appraisals`). Rules: the design doc, sections 5 and 6.

Each slice ends with: unit tests, type check, build, bundle check, an axe and width pass at 360 and 1360 px in both looks, and one local commit. Old screens stay usable until their slice replaces them, so no function is lost on the way.

| # | Slice | Replaces |
|---|---|---|
| 1 | Shell (sidebar, bottom tabs, More), Aurora and Linen on every page, **Today** with offline states, on-time run | `ClockCard`, the staff part of `EmployeeDashboard` |
| 2 | **Leave** planner: two-month calendar, smart picks, clash check, tracker | `LeavePage` (staff part) |
| 3 | **My month**: four cards, history, time fixes | month and history cards, `MyCorrections` |
| 4 | **Manager**: team today, approval cards, availability | `Register` for managers, `EarlyOutQueue`, leave approvals |
| 5 | **HR overview** (floor ring, final sign-off, offline check list) and **executive overview** | `CompanyPulse`, `CorrectionQueue` |
| 6 | **Admin**: People, Access, Settings with dated rule changes, Activity; archive only; team handover | `EmployeeDirectory`, `SettingsPage` |
| 7 | **Reports**: month grid, day register, server export; `monthStats` counts days with no clock-out | `ReportsPage` |
| 8 | **Sign-in and joining**: 14 moments, ask for a new link | `LoginPage`, `JoinPage`, `ProfileSetup` |

Phase 4 (command bar, watchlist, push, nudges, Monday email) and phase 5 (appraisals) follow.

## Decided while building
- The Monday email shows numbers only, unless the owner says otherwise.
- A short press on the ring shows a plain "Clock in" button, so nobody has to be able to hold.
- A home day with no confirmation neither adds to nor ends the on-time run; the design only says a missed *office* day ends it.
- A clock that could not be sent before the day ended stays on the Today screen until the person asks for a fix or dismisses it.
