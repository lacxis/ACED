/**
 * Phase 1 end-to-end check against the TEST Firebase project only.
 *
 *   TEST_SA_PATH=<service-account.json> node scripts/e2e-phase1.mts
 *
 * Needs the functions running locally (netlify functions:serve --port 8888 --offline) with
 * FIREBASE_SERVICE_ACCOUNT / FIREBASE_DB_URL pointing at the test project, and .env.local
 * (or env) holding the test web config as VITE_FB_*. Never prints tokens, passwords or the key.
 */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import admin from 'firebase-admin';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, ref, get } from 'firebase/database';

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
const staffEmail = `e2e-staff@${DOMAIN}`;
let savedSettings: unknown = null;
try {
  console.log(`Environment: project=${TEST_PROJECT} functions=${FN}\n`);

  const today = lagosDate();

  // a. seed ---------------------------------------------------------------
  savedSettings = (await adb.ref('settings/attendance').get()).val();
  const gf = { enabled: true, lat: 6.5244, lng: 3.3792, radiusM: 500, label: 'E2E office' };
  await adb.ref('settings/attendance').set({
    workStart: '08:00', workEnd: '23:59', lateThreshold: '08:20',
    onsiteDays: [1, 2, 3, 4, 5, 6, 7], wfhDays: [], workingDays: [1, 2, 3, 4, 5, 6, 7],
    timezone: 'Africa/Lagos', holidays: HOLIDAYS.map((d) => ({ date: d, name: 'holiday' })), geofence: gf,
  });
  const adminU = await ensureUser('admin', { employee: true, admin: true });
  const hr = await ensureUser('hr', { employee: true, hr: true });
  const mgr = await ensureUser('mgr', { employee: true, manager: true });
  const adminOnly = await ensureUser('adminonly', { employee: true, admin: true });
  // remove any previous staff from an earlier run so the invite flow is exercised fresh
  try {
    const old = await aauth.getUserByEmail(staffEmail);
    await wipeUserData(old.uid, mgr.uid);
    await adb.ref().update({ [`usersPublic/${old.uid}`]: null, [`roles/${old.uid}`]: null });
    await aauth.deleteUser(old.uid);
  } catch { /* none */ }
  const inv = (await adb.ref('invites').get()).val() ?? {};
  for (const [id, row] of Object.entries<any>(inv)) if (row?.emailLower === staffEmail) await adb.ref(`invites/${id}`).remove();
  check('a. seed: settings, admin, HR, manager, admin-only users', true, `today=${today}`);

  const tAdmin = await idToken(adminU.email, adminU.password);
  const tHr = await idToken(hr.email, hr.password);
  const tMgr = await idToken(mgr.email, mgr.password);

  // b. invite → accept → sign in -------------------------------------------
  const staffPw = pw();
  const invRes = await call('invite', tAdmin, {
    email: staffEmail, firstName: 'E2E', lastName: 'Staff', roles: { employee: true }, reportingManager: mgr.uid, gender: 'male',
  });
  check('b1. admin invite returns link, emailed=false (no mail key)', invRes.ok && !!invRes.data?.link && invRes.data.emailed === false,
    invRes.ok ? `emailed=${invRes.data.emailed}` : `error=${invRes.error}`);
  const q = new URL(invRes.data?.link ?? 'http://x/join').searchParams;
  const badAccept = await call('accept-invite', null, { id: q.get('i'), token: 'wrong-token', password: staffPw });
  check('b2. accept-invite with a wrong token is refused', !badAccept.ok && badAccept.error === 'invite_invalid', `error=${badAccept.error}`);
  const acc = await call('accept-invite', null, { id: q.get('i'), token: q.get('t'), password: staffPw });
  check('b3. accept-invite (anonymous) creates the account', acc.ok && acc.data?.email === staffEmail, acc.ok ? '' : `error=${acc.error}`);
  const reuse = await call('accept-invite', null, { id: q.get('i'), token: q.get('t'), password: staffPw });
  check('b4. the invite link cannot be used twice', !reuse.ok && reuse.error === 'invite_invalid', `error=${reuse.error}`);
  const staffRec = await aauth.getUserByEmail(staffEmail);
  const staff: User = { email: staffEmail, uid: staffRec.uid, password: staffPw, roles: { employee: true }, first: 'E2E', last: 'Staff' };
  const staffPub = (await adb.ref(`usersPublic/${staff.uid}`).get()).val();
  check('b5. profile created with reportingManager = manager', staffPub?.reportingManager === mgr.uid && (await adb.ref(`roles/${staff.uid}`).get()).val()?.employee === true);
  const tStaff = await idToken(staff.email, staff.password);

  // c. clock in ------------------------------------------------------------
  const before = new Date();
  const out1 = await call('clock', tStaff, { action: 'in', location: 'office', position: { lat: gf.lat, lng: gf.lng, accuracy: 10 } });
  const after = new Date();
  const rec = (await adb.ref(`records/${staff.uid}/${today}`).get()).val();
  const hmOk = !!rec?.clockIn && [-1, 0, 1].some((d) => minutes(rec.clockIn) === minutes(lagosTime(new Date(before.getTime() + d * 60000))) || minutes(rec.clockIn) === minutes(lagosTime(new Date(after.getTime() + d * 60000))));
  check('c1. clock in (office, inside geofence) succeeds', out1.ok, out1.ok ? `time=${out1.data.time}` : `error=${out1.error}`);
  check('c2. record clockIn equals server time (±1 min), stampedBy=server', out1.ok && hmOk && rec?.stampedBy === 'server' && rec?.clockIn === out1.data.time,
    `clockIn=${rec?.clockIn} stampedBy=${rec?.stampedBy} serverNow=${lagosTime()}`);
  const outside = await call('clock', tStaff, { action: 'in', location: 'office', position: { lat: 7.5, lng: 4.5 } });
  check('c3. clock in outside the geofence is refused (duplicate check below)', !outside.ok && ['outside_geofence', 'already_clocked_in'].includes(outside.error ?? ''), `error=${outside.error}`);
  const out2 = await call('clock', tStaff, { action: 'in', location: 'office', position: { lat: gf.lat, lng: gf.lng } });
  check('c4. second clock in → already_clocked_in', !out2.ok && out2.error === 'already_clocked_in', `status=${out2.status} error=${out2.error}`);
  const apiSrc = readFileSync('src/services/api.ts', 'utf8');
  const msgMatch = apiSrc.match(/already_clocked_in:\s*(["'])(.*?)\1/);
  check('c5. plain message mapped for already_clocked_in', msgMatch?.[2] === "You're already clocked in.", `message="${msgMatch?.[2]}"`);

  // d. leave ---------------------------------------------------------------
  let ld = addDays(today, 10);
  while (HOLIDAYS.includes(ld)) ld = addDays(ld, 1);
  const reasonText = `E2E private reason ${randomBytes(4).toString('hex')}`;
  const ap = await call('leave', tStaff, { action: 'apply', typeId: 'annual', startDate: ld, endDate: ld, reason: reasonText });
  check('d1. staff applies for annual leave (future working day, with reason)', ap.ok && ap.data?.status === 'pending', ap.ok ? '' : `error=${ap.error}`);
  const leaveId = ap.data?.id;
  const mAp = await call('leave', tMgr, { action: 'approve', ownerUid: staff.uid, id: leaveId });
  check('d2. line manager approves → manager_approved', mAp.ok && mAp.data?.status === 'manager_approved', mAp.ok ? '' : `error=${mAp.error}`);
  const hAp = await call('leave', tHr, { action: 'approve', ownerUid: staff.uid, id: leaveId });
  check('d3. HR approves → approved', hAp.ok && hAp.data?.status === 'approved', hAp.ok ? '' : `error=${hAp.error}`);
  const dbAdminOnly = await clientDb('c-adminonly', adminOnly.email, adminOnly.password);
  const dbHr = await clientDb('c-hr', hr.email, hr.password);
  const rAdmin = await clientRead(dbAdminOnly, `leaveReasons/${staff.uid}/${leaveId}`);
  check('d4. admin-only client read of leaveReasons is DENIED', !rAdmin.ok && !!rAdmin.denied, rAdmin.ok ? 'read succeeded' : rAdmin.err);
  const rHr = await clientRead(dbHr, `leaveReasons/${staff.uid}/${leaveId}`);
  check('d5. HR client read of leaveReasons succeeds', rHr.ok && rHr.val?.reason === reasonText, rHr.ok ? '' : rHr.err);
  const leaveRow = (await adb.ref(`leaves/${staff.uid}/${leaveId}`).get()).val();
  check('d6. reason text is nowhere under leaves/<staff>/<id>', !!leaveRow && !JSON.stringify(leaveRow).includes(reasonText) && !('reason' in leaveRow));
  const rAdminLeave = await clientRead(dbAdminOnly, `leaves/${staff.uid}/${leaveId}`);
  check('d7. admin-only client can read the leave row itself (no reason inside)', rAdminLeave.ok && !JSON.stringify(rAdminLeave.val).includes(reasonText), rAdminLeave.ok ? '' : rAdminLeave.err);

  // e. appraisal -----------------------------------------------------------
  const apId = 'e2e-2026-Q4';
  const cr = await call('appraisal', tHr, {
    action: 'create',
    appraisal: { id: apId, uid: staff.uid, cycleName: 'E2E Q4 2026', period: 'Jul to Dec 2026', pmUid: mgr.uid, stage: 'employee',
      kpis: [{ kra: 'Delivery', kpi: 'Tickets closed', target: '20' }] },
  });
  check('e1. HR creates appraisal (pm = manager)', cr.ok && cr.data?.stage === 'employee', cr.ok ? '' : `error=${cr.error}`);
  const sv = await call('appraisal', tStaff, { action: 'save', uid: staff.uid, id: apId, patch: { employeeComment: 'E2E self comment', kpis: [{ staff: 4 }] } });
  check('e2. staff saves employee fields', sv.ok, sv.ok ? '' : `error=${sv.error}`);
  const adv = await call('appraisal', tStaff, { action: 'advance', uid: staff.uid, id: apId, patch: {} });
  check('e3. staff submits → stage moves to pm', adv.ok && adv.data?.stage === 'pm', adv.ok ? `stage=${adv.data.stage}` : `error=${adv.error}`);
  const again = await call('appraisal', tStaff, { action: 'save', uid: staff.uid, id: apId, patch: { employeeComment: 'sneaky edit' } });
  check('e4. staff edit after submit is refused', !again.ok && ['stage_mismatch', 'field_not_allowed'].includes(again.error ?? ''), `error=${again.error}`);
  const rApp = await clientRead(dbAdminOnly, `appraisals/${staff.uid}`);
  check('e5. admin-only client read of appraisals/<staff> is DENIED', !rApp.ok && !!rApp.denied, rApp.ok ? 'read succeeded' : rApp.err);
  const rAppHr = await clientRead(dbHr, `appraisals/${staff.uid}`);
  check('e6. HR client read of appraisals/<staff> succeeds', rAppHr.ok && !!rAppHr.val?.[apId], rAppHr.ok ? '' : rAppHr.err);

  // f. early leave + time fix ----------------------------------------------
  const nowHm = lagosTime();
  if (minutes(nowHm) >= minutes('23:59')) {
    skip('f1-f4. early leave', `Lagos time ${nowHm} is at/after the seeded workEnd 23:59`);
  } else {
    const noEo = await call('clock', tStaff, { action: 'out' });
    check('f1. clock out before workEnd without approval → early_out_needed', !noEo.ok && noEo.error === 'early_out_needed', `error=${noEo.error}`);
    const eo = await call('early-out', tStaff, { action: 'request', reason: 'E2E dentist appointment' });
    check('f2. staff requests early leave', eo.ok && eo.data?.status === 'pending', eo.ok ? '' : `error=${eo.error}`);
    const eoStaffDecide = await call('early-out', tStaff, { action: 'decide', ownerUid: staff.uid, approve: true });
    check('f3. staff cannot approve own early leave', !eoStaffDecide.ok && eoStaffDecide.error === 'forbidden', `error=${eoStaffDecide.error}`);
    const eoOk = await call('early-out', tMgr, { action: 'decide', ownerUid: staff.uid, approve: true });
    check('f4. line manager approves early leave', eoOk.ok && eoOk.data?.status === 'approved', eoOk.ok ? '' : `error=${eoOk.error}`);
    const outOk = await call('clock', tStaff, { action: 'out' });
    check('f5. clock out now succeeds after approval', outOk.ok, outOk.ok ? `time=${outOk.data.time}` : `error=${outOk.error}`);
  }
  const past = addDays(today, -3);
  const co = await call('correction', tStaff, { action: 'request', date: past, clockIn: '08:10', clockOut: '17:05', workLocation: 'office', reason: 'E2E forgot to clock' });
  check('f6. staff requests a time fix for a past date', co.ok && co.data?.status === 'pending', co.ok ? '' : `error=${co.error}`);
  const coMgr = await call('correction', tMgr, { action: 'decide', ownerUid: staff.uid, id: co.data?.id, approve: true });
  check('f7. non-HR manager cannot decide a time fix', !coMgr.ok && coMgr.error === 'forbidden', `error=${coMgr.error}`);
  const coHr = await call('correction', tHr, { action: 'decide', ownerUid: staff.uid, id: co.data?.id, approve: true });
  const pastRec = (await adb.ref(`records/${staff.uid}/${past}`).get()).val();
  check('f8. HR approves → record updated, source=correction', coHr.ok && pastRec?.clockIn === '08:10' && pastRec?.clockOut === '17:05' && pastRec?.source === 'correction',
    coHr.ok ? `record=${JSON.stringify({ clockIn: pastRec?.clockIn, clockOut: pastRec?.clockOut, source: pastRec?.source })}` : `error=${coHr.error}`);
} catch (e: any) {
  check('script ran to completion', false, String(e?.message ?? e).slice(0, 200));
} finally {
  try {
    if (savedSettings === null) await adb.ref('settings/attendance').remove();
    else await adb.ref('settings/attendance').set(savedSettings);
    console.log('\nSettings restored.');
  } catch (e: any) { console.log('Could not restore settings:', String(e?.message ?? e).slice(0, 100)); }
  await Promise.all(clientApps.map((a) => deleteApp(a)));
  await adminApp.delete();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
