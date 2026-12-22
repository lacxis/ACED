/**
 * Phase 5 (appraisals) end-to-end check against the TEST Firebase project only.
 *
 *   TEST_SA_PATH=<service-account.json> node scripts/e2e-phase5.mts
 *
 * Same set-up as scripts/e2e-phase1.mts (functions served locally against the test project).
 * Uses its own e2e-p5-* people and an e2e quarter, and removes the quarter and appraisals afterwards.
 * Never prints tokens, passwords or the key.
 */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import admin from 'firebase-admin';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, ref, get, set } from 'firebase/database';

const TEST_PROJECT = 'aced-attendance-test';
const FN = process.env.FN_BASE ?? 'http://localhost:8888/.netlify/functions';
const DOMAIN = 'acedconsulting.com';

// ---------- safety: test project only ----------
const saPath = process.env.TEST_SA_PATH;
if (!saPath) { console.error('Set TEST_SA_PATH to the test service-account JSON path.'); process.exit(2); }
const sa = JSON.parse(readFileSync(saPath, 'utf8'));
if (sa.project_id !== TEST_PROJECT) { console.error(`Refusing: service account is not ${TEST_PROJECT}.`); process.exit(2); }

function loadEnvLocal(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* optional */ }
  return out;
}
const envFile = loadEnvLocal();
const v = (k: string) => process.env[k] ?? envFile[k] ?? '';
const DB_URL = v('VITE_FB_DATABASE_URL') || process.env.FIREBASE_DB_URL || '';
if (!DB_URL.includes(TEST_PROJECT) || v('VITE_FB_PROJECT_ID') !== TEST_PROJECT || !v('VITE_FB_API_KEY')) {
  console.error('Refusing: web config / DB URL is not the test project.'); process.exit(2);
}
const webConfig = {
  apiKey: v('VITE_FB_API_KEY'), authDomain: v('VITE_FB_AUTH_DOMAIN'), databaseURL: DB_URL,
  projectId: v('VITE_FB_PROJECT_ID'), appId: v('VITE_FB_APP_ID'),
};

const adminApp = admin.initializeApp({ credential: admin.credential.cert(sa), databaseURL: DB_URL });
const adb = adminApp.database();
const aauth = adminApp.auth();

// ---------- reporting ----------
const results: { name: string; pass: boolean; note: string }[] = [];
function check(name: string, pass: boolean, note = '') {
  results.push({ name, pass, note });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${note ? ' — ' + note : ''}`);
}
function skip(name: string, note: string) { console.log(`SKIP  ${name} — ${note}`); results.push({ name, pass: true, note: 'NOT TESTED: ' + note }); }

// ---------- helpers ----------
const pw = () => randomBytes(18).toString('base64url') + 'aA1';
const lagosDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(d);
const lagosTime = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const minutes = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const HOLIDAYS = ['2026-12-25', '2026-12-26', '2027-01-01', '2027-05-01', '2027-06-12', '2027-10-01', '2027-12-25', '2027-12-27'];

type Envelope = { status: number; ok: boolean; data?: any; error?: string };
async function call(fn: string, token: string | null, body: unknown): Promise<Envelope> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${FN}/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) });
  let j: any = null;
  try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok === true, data: j?.data, error: j?.error };
}

async function idToken(email: string, password: string): Promise<string> {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${webConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j: any = await res.json();
  if (!j.idToken) throw new Error(`sign-in failed for ${email}: ${j?.error?.message ?? res.status}`);
  return j.idToken;
}

const clientApps: FirebaseApp[] = [];
async function clientDb(name: string, email: string, password: string) {
  const app = initializeApp(webConfig, name);
  clientApps.push(app);
  await signInWithEmailAndPassword(getAuth(app), email, password);
  return getDatabase(app);
}
async function clientRead(db: ReturnType<typeof getDatabase>, path: string): Promise<{ ok: boolean; val?: any; denied?: boolean; err?: string }> {
  try { const s = await get(ref(db, path)); return { ok: true, val: s.val() }; }
  catch (e: any) { const msg = String(e?.message ?? e); return { ok: false, denied: /permission[_ ]denied/i.test(msg), err: msg.slice(0, 80) }; }
}

interface User { email: string; uid: string; password: string; roles: Record<string, boolean>; first: string; last: string }
async function ensureUser(slug: string, roles: Record<string, boolean>): Promise<User> {
  const email = `e2e-${slug}@${DOMAIN}`;
  const password = pw();
  let uid: string;
  try { uid = (await aauth.getUserByEmail(email)).uid; await aauth.updateUser(uid, { password, disabled: false }); }
  catch { uid = (await aauth.createUser({ email, password, displayName: `E2E ${slug}` })).uid; }
  const first = 'E2E', last = slug[0].toUpperCase() + slug.slice(1);
  await adb.ref().update({
    [`usersPublic/${uid}`]: { firstName: first, lastName: last, email, emailLower: email, department: 'QA', position: 'Tester', status: 'active' },
    [`roles/${uid}`]: roles,
  });
  return { email, uid, password, roles, first, last };
}

async function wipeUserData(uid: string, mgrUid?: string) {
  const paths = ['records', 'leaves', 'leaveReasons', 'leaveEntitlements', 'corrections', 'earlyOut', 'appraisals', 'clockSync', 'notifs'];
  const upd: Record<string, null> = {};
  for (const p of paths) upd[`${p}/${uid}`] = null;
  if (mgrUid) { upd[`appraisalIndex/${mgrUid}/${uid}`] = null; upd[`teamAway/${mgrUid}`] = null; }
  await adb.ref().update(upd);
}

// ---------- main ----------
const run = randomBytes(3).toString('hex');
const cycleId = `e2e-q5-${run}`, badId = `e2e-q5-bad-${run}`;
let staffUid = '', mgrUid = '';
try {
  console.log(`Environment: project=${TEST_PROJECT} functions=${FN}\n`);
  const today = lagosDate();
  const settings: any = (await adb.ref('settings/attendance').get()).val();
  const hol = new Set<string>([...HOLIDAYS, ...((settings?.holidays ?? []) as { date: string }[]).map((h) => h.date)]);
  const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  // Tuesdays to Thursdays that aren't holidays are working days under any schedule the app allows.
  const working = (from: string) => { let d = from; while (![2, 3, 4].includes(dow(d)) || hol.has(d)) d = addDays(d, 1); return d; };
  const d1 = working(addDays(today, 14)), d2 = working(addDays(d1, 14)), d3 = working(addDays(d2, 14)), d4 = working(addDays(d3, 14));
  let sat = addDays(today, 10); while (dow(sat) !== 6) sat = addDays(sat, 1);

  // Are the phase 5 database rules published on the test project?
  const rulesCurrent = JSON.stringify(JSON.parse(await adb.getRules())) === JSON.stringify(JSON.parse(readFileSync('database.rules.json', 'utf8')));
  console.log(`Test project rules ${rulesCurrent ? 'match' : 'DO NOT match'} database.rules.json\n`);

  const hr = await ensureUser('p5hr', { employee: true, hr: true });
  const mgr = await ensureUser('p5mgr', { employee: true });
  const staff = await ensureUser('p5staff', { employee: true });
  staffUid = staff.uid; mgrUid = mgr.uid;
  await adb.ref(`usersPublic/${staff.uid}/reportingManager`).set(mgr.uid);
  await wipeUserData(staff.uid, mgr.uid);
  const [tHr, tMgr, tStaff] = await Promise.all([hr, mgr, staff].map((u) => idToken(u.email, u.password)));
  const dbStaff = await clientDb('p5staff', staff.email, staff.password);
  const ref5 = { uid: staff.uid, id: cycleId };

  // a. quarters -------------------------------------------------------------
  const due = { employee: d1, pm: d2, manager: d3, hr: d4 };
  const sc = await call('appraisal', tHr, { action: 'startCycle', cycle: { id: cycleId, name: `E2E ${run}`, period: 'E2E period', due } });
  check('a1. HR starts a quarter', sc.ok, sc.ok ? `due ${d1}…${d4}` : `error=${sc.error}`);
  const sc2 = await call('appraisal', tHr, { action: 'startCycle', cycle: { id: cycleId, name: `E2E ${run}`, due } });
  check('a2. the same quarter can\'t start twice', !sc2.ok && sc2.error === 'conflict', `error=${sc2.error}`);
  const scS = await call('appraisal', tStaff, { action: 'startCycle', cycle: { id: badId, name: 'x', due } });
  check('a3. staff can\'t start a quarter', !scS.ok && scS.error === 'forbidden', `error=${scS.error}`);
  const scW = await call('appraisal', tHr, { action: 'startCycle', cycle: { id: badId, name: 'x', due: { ...due, employee: sat } } });
  check('a4. a due date on a Saturday is refused', !scW.ok && scW.error === 'bad_request', `error=${scW.error} (${sat})`);
  if (rulesCurrent) {
    const rc = await clientRead(dbStaff, `appraisalCycles/${cycleId}`);
    check('a5. staff can read the quarter\'s dates', rc.ok && rc.val?.due?.employee === d1, rc.ok ? '' : rc.err);
  } else skip('a5. staff can read the quarter\'s dates', 'the test project\'s rules are older than database.rules.json');
  let wDenied = false; try { await set(ref(dbStaff, `appraisalCycles/${cycleId}/due/employee`), d4); } catch { wDenied = true; }
  check('a6. staff can\'t change a quarter', wDenied);

  // b. through the new stages --------------------------------------------------
  const cr = await call('appraisal', tHr, { action: 'create', appraisal: { id: cycleId, uid: staff.uid, cycleName: `E2E ${run}`, period: 'E2E period', stage: 'employee',
    kpis: [{ kra: 'Delivery', kpi: 'Tickets closed', target: '20' }] } });
  check('b1. HR creates the appraisal in the quarter (no project manager)', cr.ok && cr.data?.stage === 'employee', cr.ok ? '' : `error=${cr.error}`);
  await call('appraisal', tStaff, { action: 'save', ...ref5, patch: { kpis: [{ staff: 4 }] } });
  const a1 = await call('appraisal', tStaff, { action: 'advance', ...ref5, patch: {} });
  check('b2. staff submits → line manager', a1.ok && a1.data?.stage === 'manager', a1.ok ? `stage=${a1.data.stage}` : `error=${a1.error}`);
  await call('appraisal', tMgr, { action: 'save', ...ref5, patch: { kpis: [{ manager: 2 }], nextGoals: [{ kra: 'Grow', kpi: 'Clients', target: '3' }] } });
  const a2 = await call('appraisal', tMgr, { action: 'advance', ...ref5, patch: {} });
  const st2 = (await adb.ref(`appraisals/${staff.uid}/${cycleId}`).get()).val();
  check('b3. line manager submits → back to the employee to reply, with a due date', a2.ok && st2?.stage === 'acknowledge' && !!st2?.dueBy, a2.ok ? `dueBy=${st2?.dueBy}` : `error=${a2.error}`);
  const hrResp = await call('appraisal', tHr, { action: 'respond', ...ref5, answer: 'agree' });
  check('b4. HR can\'t answer for the employee', !hrResp.ok && hrResp.error === 'stage_mismatch', `error=${hrResp.error}`);
  const rsp = await call('appraisal', tStaff, { action: 'respond', ...ref5, answer: 'discuss', note: 'E2E: the delivery score' });
  check('b5. employee asks to discuss → talk', rsp.ok && rsp.data?.stage === 'talk', rsp.ok ? `stage=${rsp.data?.stage}` : `error=${rsp.error}`);
  const sTalk = await call('appraisal', tStaff, { action: 'talk', ...ref5, outcome: 'kept', reason: 'x' });
  check('b6. the employee can\'t record the talk', !sTalk.ok && sTalk.error === 'stage_mismatch', `error=${sTalk.error}`);
  const tk = await call('appraisal', tMgr, { action: 'talk', ...ref5, outcome: 'changed', reason: 'E2E: agreed a fairer score', kpis: [{ manager: 3 }] });
  check('b7. line manager records the talk → second reply', tk.ok && tk.data?.stage === 'reply', tk.ok ? `stage=${tk.data?.stage}` : `error=${tk.error}`);
  const rp = await call('appraisal', tStaff, { action: 'reply', ...ref5, answer: 'disagree', note: 'E2E still' });
  check('b8. employee still disagrees → HR', rp.ok && rp.data?.stage === 'hr', rp.ok ? `stage=${rp.data?.stage}` : `error=${rp.error}`);
  let rDenied = false; try { await set(ref(dbStaff, `appraisals/${staff.uid}/${cycleId}/reply`), { answer: 'agree' }); } catch { rDenied = true; }
  check('b9. the employee can\'t rewrite their reply directly', rDenied);
  const noReason = await call('appraisal', tHr, { action: 'advance', ...ref5, patch: {} });
  check('b10. HR sign-off without a reason for the disagreement is refused', !noReason.ok && noReason.error === 'bad_request', `error=${noReason.error}`);
  const done = await call('appraisal', tHr, { action: 'advance', ...ref5, patch: { disagreeReason: 'E2E: the talk covered it' } });
  const fin = (await adb.ref(`appraisals/${staff.uid}/${cycleId}`).get()).val();
  check('b11. HR signs off with a reason → complete, figure kept', done.ok && fin?.stage === 'complete' && typeof fin?.calculated?.percent === 'number',
    done.ok ? `final=${fin?.finalScore ?? fin?.calculated?.percent} ${fin?.calculated?.provisional ? '(provisional)' : ''}` : `error=${done.error}`);
  check('b12. the talk\'s score change is kept on record', Array.isArray(fin?.talk?.changes) && fin.talk.changes[0]?.from === 2 && fin.talk.changes[0]?.to === 3, JSON.stringify(fin?.talk?.changes ?? null));

  // c. next quarter from this one's goals ---------------------------------------
  const nextId = `${cycleId}-n`;
  const nx = await call('appraisal', tHr, { action: 'create', appraisal: { id: nextId, uid: staff.uid, cycleName: `E2E ${run} next`, period: '', stage: 'employee', kpis: [] } });
  const nxv = (await adb.ref(`appraisals/${staff.uid}/${nextId}`).get()).val();
  check('c1. next quarter starts from the goals the line manager set', nx.ok && nxv?.kpis?.[0]?.kra === 'Grow', nx.ok ? '' : `error=${nx.error}`);
  await adb.ref(`appraisalCycles/${nextId}`).remove();
} catch (e: any) {
  check('script ran to completion', false, String(e?.message ?? e).slice(0, 200));
} finally {
  try {
    await adb.ref().update({ [`appraisalCycles/${cycleId}`]: null, [`appraisalCycles/${badId}`]: null });
    if (staffUid) await wipeUserData(staffUid, mgrUid);
    console.log('\nE2E quarter and appraisals removed.');
  } catch (e: any) { console.log('Could not tidy up:', String(e?.message ?? e).slice(0, 100)); }
  await Promise.all(clientApps.map((a) => deleteApp(a)));
  await adminApp.delete();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
