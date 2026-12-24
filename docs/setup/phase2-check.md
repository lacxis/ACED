# Phase 2 check (Task 9)

- **Date:** 2026-12-21 (Lagos)
- **Environment:** Firebase project `aced-attendance-test` only. Functions: `netlify functions:serve --port 8888 --offline` (same env as `phase1-check.md`). App: production build served by `vite preview` on :4173, with a throwaway config outside the repo that proxies `/.netlify/functions` to :8888 (the app calls that path on its own origin). Browser: agent-browser (Chrome), service worker active.
- **Build used:** `CONTEXT=deploy-preview npm run build`. The `/ui` gallery is off in a plain production build, so this context turns it on. The `.env.local` test-project config was used. Nothing was pushed or deployed.
- **Settings:** the e2e geofence settings (office 6.5244, 3.3792, 500 m, workEnd 23:59) were seeded for the offline test. The test project had no `settings/attendance` before, so it was removed again afterwards.
- Screenshots: `.superpowers/sdd/2026-12-21-aced-phase2-foundation/shots/` (git-ignored).

**Summary: 12 PASS (two with notes), 6 FAIL (calendar overflow at 360 px, axe, offline banner over the bottom nav, cold start offline stuck on Loading, Time to Interactive 4.3 s, plus the calendar item counted again under the deferred list). None NOT TESTED. No app code was changed.**

## Task 9 checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | `/ui` in both themes at 360 px: no console errors | PASS | Console empty |
| 2 | `/ui` at 360 px: no horizontal overflow | **FAIL** | Document is 416 px wide in a 360 px viewport. See defect D1. |
| 3 | `/ui` at 768, 1024, 1440 px: no console errors, no overflow | PASS | scrollWidth equals viewport width at each size. Shots `gallery-768/1024/1440.png` |
| 4 | axe scan (WCAG 2.0/2.1 A and AA), both themes in one page | **FAIL** | 2 rules, see D2 and D3. No other violations. |
| 5 | Other theme's fonts load only on toggle | PASS | Fresh load in light: only the Linen font CSS (Fraunces, Instrument Sans) is requested. Fresh load in dark: only Aurora (Unbounded, Manrope). Toggling adds the other theme's CSS. Note: existing screens still render in Plus Jakarta Sans, so no Aurora/Linen `woff2` file is fetched outside `/ui` yet. |
| 6 | App installable: manifest valid, service worker active | PASS | `manifest.webmanifest` parses (standalone, start `/`, theme `#0b1b4d`); all 4 icons return 200 `image/png`; SW `activated` and controlling the page; apple-touch-icon present. The browser's install prompt itself was not exercised. |
| 7 | Offline banner appears with network off | PASS | "You're offline. Clock-ins are saved and sent when you're back." Shot `offline-banner-360.png` |
| 8 | Offline clock-in end to end as e2e staff | PASS (note) | See "Offline clock-in" below |
| 9 | Entry and initial JS sizes | PASS | Entry chunk `index-*.js` 112 820 B minified (budget 346 000), 33 412 B gzip. Initial load: entry 112.8 kB + `react` 164.6 kB + `firebase` 348.9 kB = 626 kB minified, about 163 kB gzip. Lazy screens are separate chunks. |
| 10 | Lighthouse mobile, simulated slow 4G, 4x CPU (Lighthouse 13.9.1, `--preset=perf`) on the signed-out first load | **FAIL** vs 3 s | Time to Interactive **4.3 s** (target 3 s). LCP 4.3 s, FCP 0.8 s, TBT 880 ms, Speed Index 2.0 s, CLS 0. Performance score 0.65. Total transfer 338 KiB; JS transferred 209 kB (about 163 kB is the app's own entry, react and firebase; the rest is Google's gapi auth script). This is Lighthouse's default mobile profile, harsher than a typical mid-range phone over 4G, so a real-device run is still needed. |
| 11 | `scripts/e2e-phase1.mts` re-run | PASS | 32/32, run twice (before and after the browser tests) |

## Deferred items from earlier reviews

| # | Item | Result | Note |
|---|---|---|---|
| 1 | Aurora Ring gradient and glow render (ids like `:r0:-grad`) | PASS | `circle[stroke=url(#:r0:-grad)]` resolves to a `linearGradient` with 2 stops, `filter=url(#:r0:-glow)` resolves to a `filter`. Same for Linen (`:r4:`). The orange gradient arc and glow are visible in `gallery-1440.png`. |
| 2 | Calendar does not overflow at 360 px | **FAIL** | Calendar needs about 332 px of content width; cards give about 292. D1. |
| 3 | Offline banner does not cover the bottom navigation on a phone | **FAIL** | At 360×740 the banner (top 680, bottom 740) sits exactly on the bottom nav (688–733) and hides Home / Clock / Leave / Appraise. `offline-banner-360.png`. D4 |
| 4 | App shell opens offline after install | **FAIL** (partly) | The SW serves the shell: `index.html` and JS load offline, title set. But a signed-in user cold-reloading offline stays on "Loading…" for 10 s or more (`offline-reload-shell.png`), because `AuthContext` waits on the Realtime Database profile read, which never answers offline. Without a signed-in session this is not tested. Logo image: could not be checked, the screen never gets past "Loading…". The logo is not precached (the SW precaches `*.{svg,png}` from the build root, while the logo is a hashed asset under `assets/`), so it is expected to be missing offline once the app does render; not confirmed. D5 |
| 5 | Update flow | PASS | Rebuilt with a one-line source change (reverted afterwards, nothing committed), reloaded the open page: "A new version is ready." with a Reload button appeared within 2 s while the old script was still running. One click on Reload: one navigation, new entry hash and new code running, no second reload after waiting 6 s, toast gone. `update-toast.png` |
| 6 | Visual match to `aced-v2` mockup | PASS with differences | See "Visual comparison". |
| 7 | Offline clock-in end to end | PASS (note) | See below. |

## Offline clock-in (e2e staff, test project)

Browser location was set to the e2e office. agent-browser could not grant geolocation permission, so `navigator.geolocation` was stubbed in the page with the office coordinates (a test-harness workaround, not an app change).

1. Signed in online, the app synced the device clock (the sync happens on start; I cleared the local last-sync marker first so a fresh sync was sent).
2. Network off. Tapped Clock In at **11:36:45 Lagos** (queue item `deviceTime` 10:36:45Z). The message "No signal. Your clock-in is saved and will be sent when you're back online." appeared (`offline-queued-clockin.png`). One queue item in IndexedDB.
3. Waited 40 s, network on. Within about 4 s the toast "Your offline clock-in was sent." appeared (`online-sent-toast.png`) and the queue emptied.
4. Record in the database: `clockIn` **11:36**, `stampedBy: device`, **no `review` flag**, record created 40 s after the tap. PASS.

Notes and observations:
- An earlier run (tap 11:33:57) stored `11:34`, still `stampedBy: device` with no flag. The server adds the measured device-to-server clock offset to the tap time, so the minute can differ from the on-screen tap time by a few seconds' offset.
- A run where I had deleted the server-side `clockSync` record while the browser still believed it had synced recently stored the server time with `review: offline_unverified` and `stampedBy: server`. That follows the rule (no server-recorded sync, so the device time is not trusted) and was caused by my test reset, but it shows the client skips re-syncing for 10 minutes based on a local marker only. See D6.
- The "No signal…" message stays on the screen after the clock-in is sent and the page shows "Clocked in at…"; it does not clear. Minor, D7.
- The Attendance screen is the existing phase 1 screen (plain Clock In button); the hold-to-clock-in control is not wired into it yet.

## Visual comparison with `design-concepts/aced-v2`

Screenshots: `gallery-1440.png` (both themes) against `mockup-aurora-hr.png`, `mockup-linen-hr.png`, `mockup-index.png`.

Matches (measured with computed styles):
- Page and card colours: Linen page `#f3ede2` and card `#fffaf2` equal the mockup; Aurora cards `rgba(255,255,255,0.055)` equal the mockup.
- Card radius: Aurora 22 px, Linen 4 px, both equal to the mockup.
- Fonts: Aurora Unbounded and Manrope, Linen Fraunces and Instrument Sans, as in the mockup.
- Primary buttons are orange in both (Aurora `#ff8a2a`, Linen burnt orange `#c4540a`), status colours and labels are the same family.
- The Ring: Aurora has the glowing orange arc and tick marks, Linen a thin circle with ticks and a darker orange arc, as in the mockup.

Differences:
- Aurora page background: the mockup body is `#080d21` with a blue-orange glow gradient; the gallery pane is the flat token `#050a1f` (the specified value). The mockup looks lighter and has glow at the top.
- Aurora buttons: gallery radius 16 px (rounded squares); in the mockup's HR panel the Approve and Export buttons look fully pill-shaped.
- Linen buttons: gallery radius 5 px, the mockup's look about 3–4 px.
- Chips: gallery has bordered pills with icons; the mockup's legend uses small square dots with plain text. A visual choice, not a token mismatch.
- The mockup ring carries hour labels (7am, 1pm) and a current-time marker; the gallery ring has none (the mockup's are composed in the screen, not the component).
- Headline type in the mockup is much larger than the gallery's section titles; not comparable because the gallery has no hero.

## Defects found (for the controller to route)

- **D1 (calendar overflow at 360 px).** `.ui-cal` needs about 332 px; with the gallery's pane and card padding only about 292 px is available, so the grid column grows to 400 px and the page scrolls sideways (document 416 px). In the real phase 3 screens the available width depends on their padding, but 7 cells of at least 44 px each need about 332 px, so a 360 px phone with normal side padding will overflow. Fix: let cells shrink (the 44 px target can come from height) or drop the cell minimum width; also give `.gallery__pane` `min-width: 0`.
- **D2 (axe, color-contrast, 4 nodes).** Out-of-month calendar days (`.ui-cal__day--out`): Aurora `#666c89` on `#1a1e31` is 3.19:1, Linen `#a69f93` on `#fffaf2` is 2.52:1; both need 4.5:1. The text is `aria-hidden`, but it is still visible.
- **D3 (axe, label-content-name-mismatch, 8 nodes).** Calendar day buttons that carry a visible marker letter (A, L, H, ?) have an `aria-label` that does not include it, for example "Monday 14 December 2026, away" with visible text "14 A". The accessible name should contain the visible text. Affects leave, away and holiday days.
- **D4 (offline banner covers the bottom nav).** `.ui-connection` is fixed to the bottom with the same box as `.bottom-nav` on phone widths. Offsetting it above the nav (nav height plus safe area) would fix it.
- **D5 (cold start offline stays on "Loading…").** A signed-in user opening the app offline sees the app shell and then an endless "Loading…" because `AuthContext` waits on `subscribeMe`. This is the case the offline clock-in is for (reopen later with no signal). Needs a timeout or a cached-profile path to show the shell and queue state.
- **D6 (sync marker only local).** The client skips the clock sync for 10 minutes using `aced-last-sync:<uid>` in local storage, even if the server has no sync record for the device. Only an issue if the server record is lost; low priority.
- **D7 (stale "No signal" message).** The queued-clock message is not cleared after the queue is sent. Minor.
- **D8 (performance).** Time to Interactive 4.3 s on Lighthouse's simulated mobile profile, over the 3 s target. The firebase chunk (349 kB minified) is the largest part of the initial load; TBT is 880 ms. Needs a decision on whether to measure on a real phone or trim the initial load.
- **Not a defect, for awareness:** the `/ui` gallery needs a non-production `CONTEXT` or the dev server to show; a normal production build returns the normal app at `/ui`.

## Re-run

Same as `phase1-check.md` ("Re-run"), then `CONTEXT=deploy-preview npm run build` and `npx vite preview` with a proxy for `/.netlify/functions` to :8888.

## Final-review fix wave re-check (21 Dec 2026, after 1409831)

Same setup as above: test project `aced-attendance-test` only, functions on :8888, `CONTEXT=deploy-preview` build served by `vite preview` on :4173 with a proxy config outside the repo, agent-browser (Chrome) at 360×740. Geolocation permission could not be granted, so `navigator.geolocation` was again stubbed in the page with the office coordinates. The e2e geofence settings were seeded for the test and removed afterwards (the test project had none). Shots `fix-*.png` in the git-ignored shots folder. Nothing was pushed or deployed.

| # | Check | Result | Note |
|---|---|---|---|
| D1 | `/ui` at 360 px: no horizontal overflow | PASS | scrollWidth 360 = viewport. Calendar 260 px wide, day cells 35 px wide × 44 px high. `fix-calendar-360.png` |
| D2/D3 | axe (WCAG 2.0/2.1 A and AA), both themes on one page | PASS | 0 violations, 23 rules passed. Out-of-month days are plain `--ink2`; markers are hidden SVG shapes |
| D4 | Offline banner above the bottom nav at 360×740 | PASS | Banner 604–664 px, nav 680–740 px: no overlap. Toast region uses the same offset. `fix-offline-coldstart-360.png` |
| D5 | Offline cold start as e2e staff | PASS | Signed in online once, network off, reload: the app shell and Attendance screen with **Clock In** appear after about 3 s (cached profile and settings; logo shows, it is precached). With the cached profile removed: "You're offline. Connect once to finish signing in." instead of endless Loading. |
| C2d | Geofence on, no position | PASS | With location denied, the tap shows the location message and nothing is queued |
| 8 | Offline clock-in end to end | PASS | Tap at 12:17:18 Lagos offline: queued with the position. 40 s later, network on: "Your offline clock-in was sent." Record `clockIn 12:17`, `stampedBy: device`, no `review` flag, created 40 s after the tap. The "No signal" line went away once sent; the screen showed "Clocked in at 12:17 PM" once the database reconnected (a few seconds). `fix-offline-queued.png`, `fix-online-sent.png` |
| C1 | Expired ID token offline | PASS (unit test) | `ClockCard.test.tsx`: getIdToken rejects with `auth/network-request-failed` → tap queued; `api.test.ts` maps it to `offline` |
| I1 | Lazy screen offline, code not on the device | PASS | With the preview server stopped and the browser offline, opening Directory shows "This screen needs a connection the first time. Try again when you're back online." with Retry, no reload. Back online, Retry loaded the screen without a page reload. `fix-offline-lazy-route.png`. (Chrome's offline emulation does not apply to service-worker fetches, so the server had to be stopped to make the chunk fetch fail.) |
| 5 | Update flow | PASS | Rebuilt with a one-line change (reverted, not committed): "A new version is ready." appeared; one click on Reload → one navigation, new entry hash, toast gone, no second reload after 6 s. `fix-update-toast.png` |
| 11 | `scripts/e2e-phase1.mts` | PASS | 32/32 |
| 10 | Lighthouse 13.9.1, mobile, simulated throttling (default: 150 ms RTT, 1.6 Mbps, 4× CPU), signed-out first load, 3 runs | PASS vs 3 s (guide only, see release gate) | TTI **2.8 / 2.5 / 2.8 s** (was 4.3 s), FCP 0.8 s, LCP 2.8 / 0.8 / 2.8 s, TBT 330–620 ms, Speed Index 1.6–2.0 s, CLS 0, score 0.80–0.90. Transfer 225 KiB (was 338 KiB); no Google gapi script any more. |
| 10b | Lighthouse with `--throttling.rttMs=70 --throttling.throughputKbps=9000 --throttling.cpuSlowdownMultiplier=4`, 3 runs | PASS | TTI **0.9 / 4.4 / 1.0 s**, FCP 0.4–0.7 s, LCP 0.9–2.1 s, TBT 190 / 2 860 / 220 ms, score 0.97 / 0.69 / 0.96. The 4.4 s run had 2.9 s of blocking time; Lighthouse warned that this machine's CPU is slower than it expects, so treat single runs as noisy. |

Bundle after the wave: entry 118.1 kB (budget 346 kB), firebase chunk 316 kB (was 349 kB, the popup/redirect resolver is gone), initial JS 598.9 kB minified. `check:bundle` now also fails if any file the entry loads (its imports, CSS, logo) is missing from the precache: 5/5 precached.

The 3 s target stays a release gate on a real mid-range Android phone over 4G (owner decision); the numbers above are a guide.

## Weak-signal re-check (21 Dec 2026, after 68d662e)

Test project only, local servers only. A local relay froze or delayed all traffic while `navigator.onLine` stayed true. Chrome at 360×740; geolocation stubbed; "tomorrow" made by shifting the page's clock.

| Check | Result | Note |
|---|---|---|
| `scripts/e2e-phase1.mts` | PASS | 32/32, run before the ClockCard change below (which touches no server code) |
| Reopen with signal bars but no data | PASS | Clock In showed 5.7 s after the reload command (3 s wait plus start-up and tool time) |
| Clock-in on a frozen connection | PASS | Saved after 12.0 s; sent about 4 s after data returned, without reopening; tap time kept, `stampedBy: device`, no `review` |
| Clock-out whose reply is lost | PASS | Saved after 12.3 s, then counted as sent; no "You haven't clocked in today" |
| Expired sign-in on a frozen connection | PASS | Saved after 12.1 s |
| App left open into the next day, frozen | PASS after a fix | Yesterday's record was not carried over, but the card stayed on "Loading your day…" because the database had not noticed the dead connection. ClockCard now stops waiting after 3 s; Clock In then showed in about 2.5 s |

Seen, not changed: at 360×740 the "saved" message is below the fold, under the offline banner. Phase 3 rebuilds this screen.
