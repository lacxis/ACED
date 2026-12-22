# ACED Attendance: environment setup guide

This guide is for the business owner. You do not need to write code. Each step
says what to do and why. Do the steps in order, and tell your developer when a
step is finished.

**Never put a secret in a file you save in the project, in an email or in a chat.** Secrets are the service account file and the API keys below. They go only into Netlify's Environment variables screen.

## 1. Create a Firebase test project

**Why:** So that we can try new features without touching real staff data.

1. Open the Firebase console and click **Add project**.
2. Name it exactly `aced-attendance-test`.
3. Open **Authentication**, click **Get started**, then turn on **Email/Password**.
4. Open **Realtime Database**, click **Create database**, choose the location **europe-west1** and start in **locked mode**.
5. In **Project settings**, under **Your apps**, register a **web app**. Copy the config values it shows (apiKey, authDomain, databaseURL, projectId, storageBucket, messagingSenderId, appId). You need them in step 3.

## 2. Create a service account for each project

**Why:** The server functions need a private key to read and write the database safely. It proves the request comes from our server and not from a browser.

1. In Firebase, open **Project settings**, then **Service accounts**.
2. Click **Generate new private key**. A file downloads.
3. Do this twice: once for the test project and once for the production project (`aced-attendance`).
4. Keep both files private. **Never commit them to GitHub.**

## 3. Set the Netlify environment variables

**Why:** Live visitors and test previews must use different databases, so a preview can never change production data.

In Netlify open **Site configuration**, then **Environment variables**. Set each value for the contexts shown.

- **Production**
  - `FIREBASE_SERVICE_ACCOUNT`: the production key file, pasted as one line.
  - `FIREBASE_DB_URL`: the production database address.
- **Deploy previews and branch deploys**
  - `FIREBASE_SERVICE_ACCOUNT`: the test project key file, pasted as one line.
  - `FIREBASE_DB_URL`: the test database address.
  - All the `VITE_FB_*` keys from step 1 (`VITE_FB_API_KEY`, `VITE_FB_AUTH_DOMAIN`, `VITE_FB_DATABASE_URL`, `VITE_FB_PROJECT_ID`, `VITE_FB_STORAGE_BUCKET`, `VITE_FB_MESSAGING_SENDER_ID`, `VITE_FB_APP_ID`).
- **All contexts**
  - Keep the existing `RESEND_API_KEY`, `MAIL_FROM` and `ALLOWED_EMAIL_DOMAIN`.

Two safety nets check this for you. A preview or branch build **fails** if the `VITE_FB_*`
keys are missing (it will not fall back to the live database). And the server functions in
a preview or branch deploy **refuse to start** if they are given the production key.

When you are ready to go live, follow `release.md` in this folder.

## 4. Create web push keys (used in phase 4)

**Why:** These let the app send notifications to phones and browsers.

1. In Firebase open **Project settings**, then **Cloud Messaging**.
2. Under **Web Push certificates**, click **Generate key pair**.
3. In Netlify, save the result as `VITE_FB_VAPID_KEY`, with the right value for each context (test key for previews, production key for Production).

## 5. Check that scheduled functions are available (used in phase 4)

**Why:** Reminders and automatic clean-up run on a timer.

1. In Netlify open the **Functions** tab for the site.
2. Confirm that scheduled functions are listed as supported on your site's plan. If not, tell your developer.
3. After the first deploy with phases 4 and 5, these five should be listed as scheduled. Each one is safe if it runs twice:
   - `reminders`: every 15 minutes in working hours. Sends a reminder only in the 15 minutes before the late line, and an hour after work to anyone still clocked in.
   - `digest`: Mondays at 7 am Lagos. The executives' email, numbers only.
   - `team-week`: Fridays at 6 pm Lagos. Each line manager's own team.
   - `expire-cover`: nightly. Tidies away HR cover that has ended.
   - `appraisal-deadlines`: daily at 7 am Lagos. Moves on appraisals whose reply or talk deadline has passed, and reminds whoever has one 3 days before it's due and on the day.

Without the web push key from step 4, nothing breaks: messages go by email instead, and the reminders switch says this browser can't show notifications.

## 6. Set up GitHub

**Why:** GitHub runs the automatic checks (called `ci`) on every change, so a broken change cannot reach the live app.

1. GitHub Actions are on by default. You do not need to switch anything on.
2. Open **Settings**, then **Branches**, and add a protection rule for `main`. Turn on **Require status checks to pass** and choose the `ci` check.
3. No secrets are needed in GitHub. The checks use a built-in test database that runs on the GitHub machine.

## 7. Run the database rules tests on your own computer (optional, for developers)

**Why:** These tests prove that the database rules block what they should.

1. Install Java 17 or newer (for example Temurin).
2. In the project folder run `npm run test:rules`.
