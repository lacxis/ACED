# ACED Phase 2: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the app the foundation that phase 3's new screens are built on:
- design tokens for Aurora and Linen, with self-hosted fonts;
- a small accessible component set;
- one data layer with loading, error and retry states;
- an error boundary and offline/online status;
- on-demand screens within a bundle budget;
- an installable app with a service worker;
- an offline clock-in queue.

**Architecture:**
- New code lives in `src/ui/` (tokens, themes, components) and `src/data/` (shared listeners, providers, the clock queue).
- The existing screens keep working unchanged; phase 3 rebuilds them on this foundation.
- The theme toggle switches between Aurora (dark) and Linen (light). The default follows the device.

**Tech Stack:** React 18, TypeScript, Vite 5, Vitest 2, Firebase 10 client SDK, plain CSS custom properties.
- New dev dependencies, added here only: `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `fake-indexeddb`, `vite-plugin-pwa`, `@vite-pwa/assets-generator`.
- New runtime dependencies: `@fontsource/unbounded`, `@fontsource/manrope`, `@fontsource/fraunces`, `@fontsource/instrument-sans`.

**Spec:** `docs/superpowers/specs/2026-12-20-aced-redesign-design.md`, sections 5 (visual design), 8 items 7–11, 9 (architecture) and 11 (acceptance checks). Phase 1 conventions are in the phase 1 plan and in `docs/setup/phase1-decisions.md`.

## Global Constraints

- **Themes:** one token set, two themes. Aurora (dark) is `#050a1f` with Unbounded and Manrope. Linen (light) is `#f3ede2` with Fraunces and Instrument Sans. "The `aced-v2/style.css` skins are the reference for tokens. The built app must match the reference closely (owner requirement)." The reference file is `C:\Users\hp\projects-review\design-concepts\aced-v2\style.css`.
- **Brand and status colours:** ACED navy `#0b1b4d` and orange are the brand colours. Status colours mean the same in both themes: in = green, late = amber, not in = red, home = blue, client = teal, leave = grey. Status is never shown by colour alone; a label is always present.
- **Styling:** tokens are CSS custom properties (colour, type scale, 4px spacing grid, radius, motion). Tailwind is not added; plain CSS only. New components use classes and tokens, not inline style objects.
- **Fonts:** self-hosted, subset to Latin, only the weights used. The theme not in use loads its fonts lazily.
- **Motion:** 150–300 ms transitions, plus one entrance per screen. Everything respects `prefers-reduced-motion`.
- **Accessibility:** WCAG 2.1 AA, with contrast checked in both themes.
  - Hold to clock in also works by holding Space or Enter.
  - Every swipe card has Approve and Decline buttons.
  - Touch targets are at least 44px.
  - Menus, dialogs, tabs and comboboxes follow the WAI-ARIA APG pattern.
- **Performance:** admin, reports, appraisal and settings screens load on demand. The main bundle must be under half of today's 692 kB (budget: entry chunk ≤ 346 000 bytes minified). The first load should be interactive within 3 s on a mid-range Android phone over 4G; this is a manual measurement in Task 9.
- **Phase 1 conventions are unchanged:**
  - the browser never writes attendance directly;
  - clock-ins go through `callServer('clock', …)`;
  - errors are shown with `messageFor(code)`;
  - `db.ts` function names and signatures are kept.
- **Existing screens keep working.** All existing tests keep passing, and `npx tsc --noEmit`, `npm run build` and `npm run test:rules` stay green. The rules tests run with `JAVA_HOME=/c/Users/hp/tools/jdk17 PATH=/c/Users/hp/tools/jdk17/bin:$PATH`.
- **Already done in phase 1, keep as is:** preview builds use the test Firebase project (spec §8 item 11). Keep the CONTEXT guard in `vite.config.ts` and `server/lib/env.ts`. CI already runs the type check, unit tests, rules tests and build (§8 item 10); Task 6 only adds the bundle check.
- **Release safety:** never push or deploy without asking the owner. No secrets in the repo.
- **Commits:** every commit message ends with a blank line plus `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Offline clock-in sent later.** A phone with no signal clocks in, the app is closed, then reopened online hours later. The queued clock-in is still sent with its original device time, and the person sees the outcome. (Task 8: `queued clock-in survives reload and is sent on start`.)
2. **Double tap while offline.** The person taps clock-in twice, or the queue flushes twice at once. Only one clock-in reaches the server. (Task 8: `double enqueue sends once`, `concurrent flush sends once`.)
3. **Denied data never spins forever.** The database refuses a listener, for example admin-only on corrections. The screen shows a plain error, not an endless spinner. (Task 4: `permission denied becomes error state`.)
4. **New deploy while the app is open.** The old shell asks for a missing chunk. The app reloads once, never in a loop. (Task 5: `chunk load failure reloads once`.)
5. **Keyboard only, reduced motion.** Hold to clock in works with Space or Enter, and with reduced motion there are no animations. (Task 3: `hold works with Space`, `reduced motion has no animation class`.)

---

### Task 1: Tokens, themes and self-hosted fonts

**Files:**
- Create: `src/ui/tokens.css`, `src/ui/themes.ts`, `src/ui/fonts.ts`, `src/ui/tokens.test.ts`, `src/ui/contrast.ts`
- Modify: `src/context/ThemeContext.tsx`, `index.html` (remove the Google Fonts links; keep the pre-paint theme script), `src/main.tsx` (import `src/ui/tokens.css`), `package.json`

**Interfaces:**
- Produces:
  - `type ThemeName = 'aurora' | 'linen'`.
  - `themeForScheme(scheme: 'dark' | 'light'): ThemeName`, where dark maps to aurora and light to linen.
  - `loadThemeFonts(theme: ThemeName): Promise<void>`. It dynamically imports only that theme's `@fontsource` CSS (Latin subset; weights: Unbounded 500 and 600, Manrope 400/500/600/700, Fraunces 500, 600 and 500-italic, Instrument Sans 400/500/600).
  - `contrastRatio(hexA: string, hexB: string): number` (WCAG relative luminance).
  - CSS: `:root[data-theme="dark"]` carries the Aurora tokens and `:root[data-theme="light"]` carries the Linen tokens, as custom properties with the reference names: `--bg --bg2 --panel --panel2 --line --ink --ink2 --ink3 --acc --accInk --r --r2 --fd --fb --shadow --blur --dispW --track --band`.
  - Shared CSS: `--navy --or --good --warn --bad --home --client --leave`, spacing `--s1`…`--s8` (4, 8, 12, 16, 24, 32, 48, 72 px), `--ease`, motion `--t-fast: 150ms` and `--t-slow: 300ms`, and a type scale `--fs-1`…`--fs-6`.
  - Keep the existing `src/styles/tokens.css` and its variable names, so the old screens look the same until phase 3.
  - `ThemeContext` keeps its API. After a toggle it calls `loadThemeFonts` for the new theme. The page background art (Aurora radial glows, Linen grain) is applied on `body.ui-new` only, so old screens are unaffected.

- [ ] **Step 1: Failing tests in `src/ui/tokens.test.ts`.** The test reads `src/ui/tokens.css` and the reference file as text.
  - `aurora tokens match reference`: every Aurora token value equals the `.skin-aurora` value in the reference.
  - `linen tokens match reference`: every Linen token value equals the `.skin-linen` value in the reference.
  - `status colours shared`: `--good:#22b86a`, `--warn:#e9a00f`, `--bad:#e5484d`, `--home:#3d86ff`, `--client:#14a99a`, `--leave:#8a90a6`.
  - `spacing on 4px grid`: `--s1` through `--s8` equal the eight values above.
  - `contrast passes AA in both themes`, using `contrastRatio`, each ≥ 4.5: ink on bg and ink2 on bg for both themes; Linen ink on panel; accInk on acc for both themes.
  - Wherever a reference pair fails AA, record it, adjust that token minimally to pass, and say so in the test comment and the report. Only measured failures may differ from the reference.
  - `themeForScheme maps dark to aurora`.
  - `reduced motion zeroes transitions`: `tokens.css` contains a `@media (prefers-reduced-motion: reduce)` block that sets `--t-fast` and `--t-slow` to `0ms`.
- [ ] **Step 2: Run** `npx vitest run src/ui/tokens.test.ts`. Expected: FAIL (files missing).
- [ ] **Step 3: Implement** the files above. Install the four `@fontsource` packages. Remove the Google Fonts `<link>` tags. Keep Plus Jakarta Sans for the old screens by self-hosting it the same way (`@fontsource/plus-jakarta-sans`, weights 400–800), so nothing is loaded from Google.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit` and `npm run build`. Expected: PASS, clean, OK. The build output contains no `fonts.googleapis.com`.
- [ ] **Step 5: Commit:** `feat(ui): Aurora and Linen tokens, self-hosted fonts`.

### Task 2: Core components and the UI gallery

**Files:**
- Create: `src/ui/components/{Card,Button,Chip,Stat,ListRow,Tabs,Toast,States}.tsx` with one `.css` each, `src/ui/components/index.ts`, `src/ui/components/core.test.tsx`, and `src/features/gallery/GalleryPage.tsx`
- Modify: `vite.config.ts` (test `environmentMatchGlobs`: `src/ui/**/*.test.tsx` and `src/data/**/*.test.tsx` run in `jsdom`), `src/App.tsx` (route `/ui`), and `package.json` (jsdom, the testing-library packages)

**Interfaces:**
- Consumes: Task 1 tokens. `__BUILD_CONTEXT__` (a string define already in `vite.config.ts`; declare it in `src/vite-env.d.ts` if not declared).
- Produces (all exported from `src/ui/components`):
  - `Card({ children, as?, tone?: 'default' | 'raised' })`
  - `Button({ children, variant?: 'primary' | 'ghost' | 'danger', size?: 'md' | 'lg', busy?, disabled?, onClick?, type? })`. Minimum height is 44px. With `busy`, it sets `aria-busy` and is disabled.
  - `Chip({ status: 'in' | 'late' | 'out' | 'home' | 'client' | 'leave', label })`. It always renders the label text and never relies on colour alone.
  - `Stat({ label, value, hint? })`
  - `ListRow({ title, meta?, trailing?, onClick? })`. A clickable row is a `<button>`.
  - `Tabs({ tabs: { id, label }[], value, onChange })`, following the APG tabs pattern: `role="tablist"`, arrow keys, roving tabindex.
  - `ToastProvider` and `useToast(): { show(msg: string, tone?: 'info' | 'error') }`, with an `aria-live="polite"` region. It replaces nothing yet: the old `ToastContext` stays.
  - `LoadingState({ label })`, `EmptyState({ title, hint?, action? })`, `ErrorState({ message, onRetry? })`. The error state has `role="alert"`, and its retry is a Button labelled "Try again".
  - `GalleryPage` shows every component in both themes side by side. `galleryEnabled(env: { dev: boolean; context: string }): boolean` is true when `dev` or when `context` is not `''` and not `'production'`. The app passes `{ dev: import.meta.env.DEV, context: __BUILD_CONTEXT__ }`. The route `/ui` exists only when it returns true.
- [ ] **Step 1: Failing tests (`core.test.tsx`):**
  - `button is at least 44px tall`: computed style or a class with `min-height: 44px` in its CSS file.
  - `busy button is disabled and aria-busy`.
  - `chip always shows its label`.
  - `tabs move with arrow keys`: ArrowRight focuses and selects the next tab, and Home and End work.
  - `error state retry calls onRetry`.
  - `toast is announced`: text appears inside `[aria-live="polite"]`.
  - `gallery route hidden in production build`: the route table helper `galleryEnabled({ dev: false, context: 'production' })` and `galleryEnabled({ dev: false, context: '' })` are false; `galleryEnabled({ dev: false, context: 'deploy-preview' })` is true.
- [ ] **Step 2: Run**, then **implement**, then **run** `npx vitest run src/ui`. Expected: PASS.
- [ ] **Step 3: Run** `npx vitest run`, `npx tsc --noEmit` and `npm run build`. **Commit:** `feat(ui): core components and UI gallery`.

### Task 3: Interactive components

**Files:**
- Create: `src/ui/components/{Ring,HoldButton,SwipeCard,Sheet,Calendar,CommandBar}.tsx` with their CSS, the pure helpers `src/ui/logic/{hold,swipe,calendar,commandFilter}.ts` with tests, and `src/ui/components/interactive.test.tsx`
- Modify: `src/ui/components/index.ts`, `src/features/gallery/GalleryPage.tsx`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces:
  - `Ring({ value: number /* 0..1 */, label: string, sublabel?, ticks?: boolean })`: an SVG ring. Aurora shows a gradient glow. Linen shows minute ticks, enabled by the theme through CSS like the reference's `.rg-min`. It has `role="img"` and an `aria-label` combining label and sublabel.
  - `HoldButton({ label, holdMs = 800, onComplete, disabled? })`.
    - Pointer down, or Space or Enter held, starts progress. Releasing before `holdMs` cancels it.
    - It exposes progress with `aria-valuenow` on a `role="progressbar"` child.
    - Under reduced motion, the progress fill has no transition class.
    - Pure core: `createHold(holdMs, now: () => number)` returns `{ start(), release(): 'complete' | 'cancel', progress(): number }`.
  - `SwipeCard({ title, meta?, onApprove, onDecline, children? })`.
    - Swipe right approves and left declines, triggered past `SWIPE_THRESHOLD = 0.35` of the card width.
    - There are always visible "Approve" and "Decline" buttons.
    - Pure core: `swipeOutcome(dx, width): 'approve' | 'decline' | null`.
  - `Sheet({ open, onClose, title, children })`: an APG modal dialog with `role="dialog"`, `aria-modal`, a focus trap, Escape to close, and focus returned on close.
  - `Calendar({ month: 'YYYY-MM', marks?: Record<'YYYY-MM-DD', 'holiday' | 'leave' | 'away' | 'pending'>, onSelect?(date) })`.
    - It follows the APG grid pattern: arrow keys move by day and week, and every day has an `aria-label` with its full date and mark.
    - Pure core: `monthGrid(month, weekStart: 1)` returns 6×7 `{ date, inMonth }` cells.
  - `CommandBar({ open, onClose, items: { id, label, hint?, run() }[] })`.
    - It is an APG combobox with a listbox. Ctrl+K and Cmd+K open it; the caller binds this, and the component exports `useCommandShortcut(open: () => void)`.
    - Pure core: `filterCommands(items, query)` does case-insensitive matching on word starts first, then anywhere, and keeps the order stable.
- [ ] **Step 1: Failing tests:**
  - `hold completes at 800ms` and `release early cancels` (fake clock).
  - `hold works with Space`: keydown Space, advance 800 ms, keyup → `onComplete` called once.
  - `reduced motion has no animation class`: mock `matchMedia('(prefers-reduced-motion: reduce)')` true.
  - `swipe past threshold approves`, `short swipe does nothing`, and `swipe card buttons approve and decline`.
  - `sheet traps focus and Escape closes and returns focus`.
  - `month grid for 2026-12 starts Mon 30 Nov`.
  - `calendar arrow keys move by day and week`.
  - `command filter prefers word starts`: query `le` ranks "Leave planner" before "Settle".
  - `ring has accessible label`.
- [ ] **Step 2: Run**, then **implement**, then **run**. **Commit:** `feat(ui): ring, hold, swipe, sheet, calendar, command bar`.

### Task 4: Data layer with shared listeners

**Files:**
- Create: `src/data/resource.ts`, `src/data/shared.ts`, `src/data/providers.tsx`, `src/data/data.test.ts`, `src/data/providers.test.tsx`
- Modify: `src/services/hooks.ts`. `useStaff`, `useSettings`, `useLeaveTypes` and `useAnnouncements` keep their signatures and use shared listeners underneath.

**Interfaces:**
- Consumes: `src/services/db.ts` subscribe functions (`subscribeStaff`, settings, leave types, announcements, `subscribeRecord`), `ServerError` and `messageFor` from `src/services/api.ts`.
- Produces:
  - `type Resource<T> = { status: 'loading' } | { status: 'error'; message: string; retry(): void } | { status: 'ready'; data: T }`.
  - `sharedListener<T>(key: string, subscribe: (onData: (v: T) => void, onError: (e: unknown) => void) => () => void): { subscribe(cb: (r: Resource<T>) => void): () => void; current(): Resource<T> }`.
    - It is reference-counted, so one underlying listener serves all subscribers, and it unsubscribes when the last one leaves.
    - After `LOAD_TIMEOUT_MS = 15000` with no data, it reports an error with "This is taking longer than usual. Check your connection." and keeps listening.
    - A Firebase `PERMISSION_DENIED` maps to `messageFor('forbidden')`.
    - `retry()` resubscribes.
  - The `db.ts` subscribe functions gain an optional `onError` parameter, which is passed to `onValue`'s cancel callback. Existing callers are unchanged.
  - `DataProvider` provides `useStaffResource()`, `useSettingsResource()`, `useMyTodayResource()` (the current user's record for today) and `useTodayRegisterResource(enabled)` (today's records for the staff the user may see). Each returns `Resource<…>`.
- [ ] **Step 1: Failing tests (`data.test.ts`, with fake subscribe functions and fake timers):**
  - `two subscribers share one listener`.
  - `last unsubscribe tears down`.
  - `timeout gives error but late data recovers`.
  - `permission denied becomes error state` (Review Focus 3): the message equals `messageFor('forbidden')`.
  - `retry resubscribes`.
  - In `providers.test.tsx`: `useStaff keeps its old shape` (`{ staff, loading }`).
- [ ] **Step 2: Run**, then **implement**, then **run** `npx vitest run src/data src/services`. Then run the full suite, `npx tsc --noEmit` and the build. **Commit:** `feat(data): shared listeners with loading, error and retry`.

### Task 5: Error boundary, connection status and chunk-load recovery

**Files:**
- Create: `src/ui/ErrorBoundary.tsx`, `src/data/connection.ts`, `src/ui/components/ConnectionBanner.tsx` with CSS, `src/data/lazyRoute.ts`, `src/ui/resilience.test.tsx`
- Modify: `src/App.tsx`. Wrap the routes in `ErrorBoundary` and mount `ConnectionBanner` in the shell.

**Interfaces:**
- Produces:
  - `ErrorBoundary({ children })`. On a render error it shows `ErrorState` with "Something went wrong on this screen." and a "Reload" button, and logs to the console.
  - `useConnection(): 'online' | 'offline'`. It combines `navigator.onLine` with the Realtime Database `.info/connected` value, reporting offline when either is false, after a 3 s debounce for `.info/connected` to avoid flicker.
  - `ConnectionBanner` shows nothing when online. When offline it shows "You're offline. Clock-ins are saved and sent when you're back." in a `role="status"` element.
  - `lazyRoute(importer)` wraps `React.lazy`. On a chunk-load failure (a `TypeError` with "dynamically imported module", or a `ChunkLoadError`) it reloads the page once, using `sessionStorage` key `aced-chunk-reload` with a 60 s window. A second failure inside the window throws to the ErrorBoundary.
- [ ] **Step 1: Failing tests:**
  - `boundary shows error state and reload`.
  - `offline when navigator offline`.
  - `offline when database disconnected after debounce`.
  - `banner silent when online`.
  - `chunk load failure reloads once` (Review Focus 4): the first failure calls `location.reload`, and a second failure within 60 s throws instead.
- [ ] **Step 2: Run**, then **implement**, then **run**. **Commit:** `feat(ui): error boundary, offline banner, chunk reload guard`.

### Task 6: On-demand screens, bundle budget and CI

**Files:**
- Create: `scripts/check-bundle.mjs`
- Modify: `src/App.tsx` (lazy routes), `src/services/docx.ts` callers (import on use), `vite.config.ts` (`build.manifest: true`), `.github/workflows/ci.yml` (already runs typecheck, unit tests, rules tests and build; add one step after build), `package.json` (script `check:bundle`)

**Interfaces:**
- Consumes: `lazyRoute` from Task 5.
- Produces:
  - Routes `/directory`, `/settings`, `/reports`, `/appraisals`, `/notifications` and `/ui` load via `lazyRoute`. `docx.ts` and `fflate` load only when a document is exported.
  - Fallback while loading: `LoadingState` from Task 2 with the label "Loading…".
  - `node scripts/check-bundle.mjs` reads `dist/.vite/manifest.json`. It prints the entry chunk size and the total initial JS (the entry plus its static imports), and exits 1 if the entry chunk exceeds 346 000 bytes. It also exits 1 if any client chunk contains the string `firebase-admin`.
  - CI gains `- run: npm run check:bundle` after `npm run build`. Nothing else in CI changes.
- [ ] **Step 1:** Run `npm run build` and `node scripts/check-bundle.mjs` before any code splitting, so the RED step is visible. Expected: exits 1 (entry about 690 kB).
- [ ] **Step 2: Implement** the lazy routes and the deferred docx. If the entry is still over budget, split the vendor code with `build.rollupOptions.output.manualChunks`: `firebase` (app, auth, database) and `react` (react, react-dom, react-router) go into their own chunks. Report both the entry size and the total initial JS. The budget applies to the entry chunk; this is the plan's reading of "main bundle", and the report must state the initial total too.
- [ ] **Step 3: Run** `npm run build && npm run check:bundle`. Expected: exit 0. Run `npx vitest run` and `npx tsc --noEmit`. **Commit:** `perf: screens load on demand; bundle budget in CI`.

### Task 7: Installable app and service worker

**Files:**
- Create: `public/icon.svg` (the ACED "A" mark: navy rounded square, orange A, as in today's favicon), `pwa-assets.config.ts`, `src/sw.ts`, `src/data/swUpdate.ts`, `src/data/sw.test.ts`
- Modify: `vite.config.ts` (vite-plugin-pwa with strategy `injectManifest`, `srcDir: 'src'`, `filename: 'sw.ts'`), `index.html` (manifest link, apple-touch-icon), `src/App.tsx` (update prompt), `package.json`

**Interfaces:**
- Produces:
  - Manifest: `name` "ACED Attendance", `short_name` "ACED", `display` "standalone", `start_url` "/", `theme_color` "#0b1b4d", `background_color` "#050a1f". Icons 192 and 512 (any and maskable) plus a 180 apple-touch-icon, generated from `public/icon.svg` by `@vite-pwa/assets-generator`.
  - Service worker (`src/sw.ts`):
    - Precache the build manifest (the app shell).
    - Navigation requests fall back to the cached `index.html`.
    - Never intercept `/.netlify/functions/*`, Firebase (`*.firebaseio.com`, `*.firebasedatabase.app`, `identitytoolkit`, `securetoken`) or any non-GET request.
    - On a `SKIP_WAITING` message, call `skipWaiting`.
  - `shouldHandle(request: { url: string; method: string; mode: string }): 'precache' | 'navigate' | 'bypass'` is a pure function exported from `src/sw.ts` (or `src/data/swRoutes.ts`) and unit-tested.
  - `useServiceWorkerUpdate(): { ready: boolean; apply(): void }`. When a new worker is waiting, the shell shows a toast, "A new version is ready.", with a "Reload" button that calls `apply()`. Registration happens only in production builds.
- [ ] **Step 1: Failing tests (`sw.test.ts`):**
  - `functions calls bypass the worker`.
  - `firebase calls bypass`.
  - `POST bypasses`.
  - `navigation uses shell`.
  - `static asset precached`.
- [ ] **Step 2: Run**, then **implement**, then **run**. Then `npm run build`. Expected: `dist/sw.js` and `dist/manifest.webmanifest` exist and the icons are generated. Run `npm run check:bundle`. **Commit:** `feat: installable app with service worker`.

### Task 8: Offline clock-in queue

**Files:**
- Create: `src/data/clockQueue.ts`, `src/data/deviceId.ts`, `src/data/clockQueue.test.ts`
- Modify: `src/features/attendance/ClockCard.tsx` (on an `offline` error, enqueue and show the queued message; this is the only screen edit), `src/App.tsx` (start the queue: sync and flush on start and on `online`), `server/clock.ts` (deferred hardening, below), `package.json` (`fake-indexeddb`)

**Interfaces:**
- Consumes:
  - `syncClock(deviceId)` from `src/services/db.ts`.
  - The clock action input in `server/clock.ts`: offline stamps send `{ offline: { deviceTime, deviceId } }`. Read the file for the exact field names and the `in` and `out` shapes, including location and position.
  - `ServerError` and `messageFor` from `src/services/api.ts`; `useConnection` from Task 5; `useToast` from Task 2.
- Produces:
  - `getDeviceId(): string`: a random 22-character base64url id, kept in `localStorage` key `aced-device-id`. It matches the server's `/^[A-Za-z0-9_-]{1,100}$/`.
  - `type QueuedClock = { id: string; action: 'in' | 'out'; deviceTime: number; body: Record<string, unknown>; tries: number }`.
  - `enqueueClock(action, body): Promise<QueuedClock>`. Data lives in the IndexedDB database `aced`, store `clockQueue`. If a pending item for the same action and the same business date (`businessDate(new Date(deviceTime))`) exists, it returns that item instead of adding another.
  - `flushClockQueue(send = callServer): Promise<{ sent: number; failed: { item: QueuedClock; message: string }[] }>`.
    - It processes items oldest first and holds a single-flight lock, so a concurrent flush awaits the running one.
    - An item is removed on success, and also on any non-`offline` ServerError; that one is reported with `messageFor(code)`.
    - On `offline` it stops and keeps the item.
    - It increments `tries` and drops an item after 20 tries, reporting it.
  - `startClockQueue(): () => void`.
    - On start and on each `online` event it calls `syncClock` (throttled to once every 10 minutes, with the last sync time in `localStorage` `aced-last-sync`) and then flushes.
    - It shows the results through the Task 2 toast. Sent: "Your offline clock-in was sent." Failed: the server's message.
    - It returns the teardown.
  - ClockCard: when `clockIn` or `clockOut` rejects with `ServerError('offline')`, it enqueues and shows "No signal. Your clock-in is saved and will be sent when you're back online." (use "clock-out" for out).
  - The queued body is exactly what `callServer('clock', …)` takes today (see `server/clock.ts` `ClockInput`): `{ action: 'in', location: 'office', position?, offline: { deviceTime }, deviceId }` or `{ action: 'out', offline: { deviceTime }, deviceId }`. `position` is the one captured at tap time.
  - Server hardening, with a test in `server/clock.test.ts`: `sync` keeps at most 5 devices per user; when a sixth device syncs, the entry with the oldest `lastAt` is removed in the same update. Read `clockSync/$uid` first; no overlapping paths.
- [ ] **Step 1: Failing tests (`clockQueue.test.ts`, with `fake-indexeddb/auto` and a fake `send`):**
  - `queued clock-in survives reload and is sent on start` (Review Focus 1): enqueue, then re-import the module (fresh state); start flushing; `send` is called with `action 'in'` and an `offline.deviceTime` equal to the enqueued time.
  - `double enqueue sends once` (Review Focus 2).
  - `concurrent flush sends once` (Review Focus 2): two flushes at once result in one `send` call.
  - `offline error keeps item`.
  - `server refusal drops item and reports message`.
  - `sync throttled to once per 10 minutes`.
  - `device id is stable and valid`.
  - Server: `sixth device replaces oldest`.
- [ ] **Step 2: Run**, then **implement**, then **run** `npx vitest run src/data server/clock.test.ts`. Then the full suite, tsc, build, `check:bundle` and the rules tests. **Commit:** `feat: offline clock-in queue with server-recorded sync`.

### Task 9: Phase 2 check

**Files:** Create `docs/setup/phase2-check.md`.

- [ ] **Step 1: Local run against the test project.**
  - Run `npm run build`, then `npx netlify functions:serve`, plus `npx vite preview` with `.env.local` (the test project). Use the same environment variables as `docs/setup/phase1-check.md`.
  - With agent-browser, check `/ui` in both themes at 360, 768, 1024 and 1440 px: no console errors and no horizontal overflow. Run an axe scan (inject `axe-core` from `node_modules`, add it as a dev dependency) and record the violations.
  - Toggle the theme and check that the other theme's fonts load only then (network log).
  - Check that the app is installable (the manifest is valid and the service worker is active), and that the offline banner appears with the network set offline.
  - Clock in offline as the e2e staff user, using the e2e accounts from `scripts/e2e-phase1.mts`. Go back online and check that the record's time is the offline tap time, with no flag.
  - Record the entry and initial JS sizes, and a Lighthouse mobile performance run (`npx lighthouse` against `vite preview`, simulated 4G, mid-tier phone), noting the "Time to Interactive" result against the 3 s target.
- [ ] **Step 2:** Re-run `scripts/e2e-phase1.mts`. Expected: 32/32.
- [ ] **Step 3:** Write the results, one PASS or FAIL per line. **Commit:** `docs: phase 2 check results`.
- [ ] **Step 4: Stop point.** Ask the owner before pushing the branch or creating any Netlify deploy preview.
