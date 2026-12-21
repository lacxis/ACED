# Phase 1 end-to-end check (Task 12)

- **Date:** 2026-12-21 (Lagos)
- **Environment:** Firebase project `aced-attendance-test` only. Functions run locally with `netlify functions:serve --port 8888 --offline` (server code from branch `redesign`). Database rules as deployed to the test project. No email: `RESEND_API_KEY` unset, so invites return `emailed:false` plus the link.
- **Result:** 32 of 32 script checks passed on two consecutive runs (the second run proves the script is re-runnable). No app defects found.
- Test setup: the script sets `settings/attendance` to a 500 m geofence, all days as working days and `workEnd` 23:59, then restores the previous settings afterwards.

| Task 12 check | Result | Note |
|---|---|---|
| Seed settings, admin, HR, manager, admin-only users | PASS | Idempotent: users reused, passwords reset each run |
| Admin invites staff with a reporting manager → link | PASS | `emailed:false`, link returned |
| Wrong invite token refused; link single-use | PASS | `invite_invalid` both times |
| accept-invite (anonymous) → staff signs in | PASS | Profile has `reportingManager` and `employee` role |
| Clock in at office inside geofence | PASS | Record time equals server time, `stampedBy: server` |
| Clock in outside geofence | PASS | `outside_geofence` |
| Second clock in | PASS | `already_clocked_in` (HTTP 409); `messageFor` copy is "You're already clocked in." (read from `src/services/api.ts`) |
| Leave: staff applies, manager approves, HR approves | PASS | pending → manager_approved → approved |
| Admin-only cannot read `leaveReasons/<staff>/<id>` | PASS | Permission denied |
| HR can read the reason | PASS | |
| Reason absent from `leaves/<staff>/<id>` | PASS | Admin-only can read the leave row, which has no reason |
| Appraisal: HR creates, staff saves and submits | PASS | Stage moves to `pm` |
| Staff edit after submit refused | PASS | `stage_mismatch` |
| Admin-only cannot read `appraisals/<staff>`; HR can | PASS | |
| Early leave: clock out refused without approval | PASS | `early_out_needed` |
| Early leave: staff request, self-approve refused, manager approves, clock out works | PASS | Seeded `workEnd` 23:59 so the request is allowed at test time |
| Time fix: staff requests, manager (non-HR) refused, HR approves | PASS | Record updated, `source: correction` |

Nothing was NOT TESTED.

## Re-run

1. Start the functions with the test project's env (run in one shell; read the key without echoing it):
   ```
   export FIREBASE_SERVICE_ACCOUNT="$(node -e "process.stdout.write(JSON.stringify(JSON.parse(require('fs').readFileSync(process.env.SA,'utf8'))))")"
   export FIREBASE_DB_URL=https://aced-attendance-test-default-rtdb.europe-west1.firebasedatabase.app URL=http://localhost:8888 ALLOWED_EMAIL_DOMAIN=acedconsulting.com
   npx netlify functions:serve --port 8888 --offline
   ```
   (set `SA` to the key file path first)
2. In another shell, with `.env.local` holding the test `VITE_FB_*` values:
   ```
   TEST_SA_PATH=<path to test service-account json> node scripts/e2e-phase1.mts
   ```
   Node 22.18+ runs `.mts` directly; no extra runner needed. The script refuses to run unless the key's `project_id`, the web config and the DB URL are all `aced-attendance-test`.
