# ACED Attendance: releasing phase 1 to production

This guide is for the business owner. Do the steps **in this order**, on one day, at a
quiet time (evening or weekend). The whole release takes about 30 minutes. Each step says
what to do and why its place in the order matters.

You need:

- The production service account file (`aced-attendance`), saved on your own computer,
  **outside** the project folder. Never put it in the project, an email or a chat.
- The production database address: `https://aced-attendance-default-rtdb.firebaseio.com`.
- Node.js 23.6 or newer on your computer (`node --version` shows it).
- The project folder open in a terminal, on the commit you are releasing.

In the commands below, replace `C:\keys\aced-prod.json` with where your key file is.

## Before you start: check the test site

Open the test (branch or preview) site, sign in as a test admin, an HR person and an
employee, and try a clock-in, a leave request and its approval. Do not release if this fails.

## 1. Set the production environment variables

**Why first:** the new server functions refuse to run without them, and the new site
code expects the server functions. Setting them first means nothing breaks in between.

In Netlify open **Site configuration → Environment variables** and check, for the
**Production** context only:

- `FIREBASE_SERVICE_ACCOUNT`: the production key file, pasted as one line.
- `FIREBASE_DB_URL`: the production database address.
- `VITE_FB_VAPID_KEY`: the production web push key (environments.md, step 4). Without it, phones get email instead of notifications.
- `RESEND_API_KEY`, `MAIL_FROM`, `ALLOWED_EMAIL_DOMAIN`: set up on the company domain first, see `sending-email.md`. Without it invitations do not reach staff.

And for **Deploy previews** and **Branch deploys**: the **test** project's
`FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_DB_URL` and all `VITE_FB_*` values (see
`environments.md`, step 3). A preview or branch build now **fails on purpose** if the
`VITE_FB_*` values are missing, and its server functions refuse to start if they are given
the production key. That is the safety net that keeps previews away from real staff data.

## 2. Deploy the site on Netlify

**Why now:** the site and its server functions are deployed together in one go, so the new
screens and the server code that checks them always match.

Merge the release into `main` (or click **Deploys → Trigger deploy** for `main`). Wait
until the deploy says **Published**.

## 3. Immediately deploy the database rules

These rules also stop the browser writing `settings`: the working week, holidays, clients,
leave types and office check now go through the new `settings` function, so each change is
checked and logged. An admin still on the old page can't save settings until they reload.

**Why straight after step 2:** the new rules close the old "write from the browser"
paths. The new site no longer uses those paths, but the old site did. If the rules went
first, staff still on the old site could not clock in. If you wait long after step 2, the
old, looser rules stay in force for longer than needed. Do it within a few minutes.

In the terminal, in the project folder:

```
npx firebase deploy --only database --project default
```

It should end with **Deploy complete!** If it asks you to sign in, run
`npx firebase login` first.

## 4. Move private leave reasons (privacy backfill)

**Why after the rules:** under the new rules, leave reasons are private (only the person,
their line manager, HR and executives can read them). This step copies old reasons to the
new private place and the "who is away" calendar, then removes them from the old place.

First a dry run. It only counts, and writes nothing:

```
node scripts/backfill-privacy.mts C:\keys\aced-prod.json https://aced-attendance-default-rtdb.firebaseio.com
```

Check the numbers look sensible (roughly the number of leave requests with a reason). Then
write for real:

```
node scripts/backfill-privacy.mts C:\keys\aced-prod.json https://aced-attendance-default-rtdb.firebaseio.com --apply
```

It is safe to run again if it stops part-way.

## 5. Give a role to anyone who has none (roles backfill)

**Why:** some older accounts have a profile but no roles saved. The new server already
treats them as ordinary employees, so nobody is locked out, but role screens are clearer
when the data says so. Dry run first:

```
node scripts/backfill-roles.mts C:\keys\aced-prod.json https://aced-attendance-default-rtdb.firebaseio.com
```

If it lists nobody, skip the next command. Otherwise write for real:

```
node scripts/backfill-roles.mts C:\keys\aced-prod.json https://aced-attendance-default-rtdb.firebaseio.com --apply
```

It only adds "employee" where nothing is saved. It never changes anyone's existing roles.

## 6. Review who holds which role (read only)

**Why:** HR is now separate from admin. An admin without the HR role can no longer give
final leave approval, decide time fixes or see appraisals and leave reasons. This list shows
who gains or loses what, so you can give the HR role to the right people.

```
node scripts/role-review.mjs C:\keys\aced-prod.json https://aced-attendance-default-rtdb.firebaseio.com
```

This writes nothing. Then, in the app, open **Directory**, and give the **HR** role to your
HR people. You cannot give HR or executive to yourself: ask another admin.

## 7. Turn off open sign-up in Firebase

**Why:** staff now join only through an invitation, which the server creates. Anyone who
finds the Firebase address could otherwise still create a login (they get no access to
data, but it is untidy and needless).

In the Firebase console for **aced-attendance**, open **Authentication → Settings → User
actions** and **untick "Enable create (sign-up)"**. Click **Save**. Invitations keep working
because the server creates accounts with its own key, which this setting does not block.
Do the same for the test project.

## 8. Check production

Sign in as yourself and one employee. Clock in, request a day of leave, and approve it as
the line manager and then HR. Open **Settings** and check the actions appear in the **Audit log**.

## 9. Appraisals (phase 5)

Nothing to run: the new appraisal steps arrive with the site and the rules. Do these in the app:

1. Check that **appraisal-deadlines** is listed as scheduled (environments.md, step 5).
2. As HR, open **Appraisals → Scoring formula**. Until HR saves its official weights,
   results are marked **provisional** and every score counts equally. Saving weights affects
   quarters started afterwards; **Quarters → Apply once** uses them for an open quarter.
3. Appraisals started before this release keep working. Any that are with HR stay with HR.
   Any still with an employee, project manager or line manager now go to the employee for a
   reply after the line manager, before HR.
4. Start the next quarter from **Appraisals → Quarters**, then start each person's appraisal.
   The decisions behind phase 5 are listed in `phase5-decisions.md`.

## If something goes wrong (rollback)

Roll back both halves together, rules first:

1. **Rules:** in the terminal, check out the previous release
   (`git checkout <previous-release-commit> -- database.rules.json`) and run
   `npx firebase deploy --only database --project default`. Then restore the file with
   `git checkout HEAD -- database.rules.json`. (Or, in the Firebase console, open
   **Realtime Database → Rules**, pick the previous version in the history and publish it.)
2. **Site:** in Netlify open **Deploys**, click the previous published deploy and choose
   **Publish deploy**.

The roles backfill does not need undoing: it only added the plain "employee" role.

The privacy backfill is different. Its second pass removes each leave reason from the
old place (`leaves/…/reason`) after copying it to `leaveReasons`. The old site only reads
the old place, so after a rollback it shows **no leave reasons** for requests made before
the release. Nothing is lost (the copies are safe in `leaveReasons`), but if the old site
must show reasons again, ask your developer to copy them back before you re-open it.
Tell your developer what happened before trying the release again.
