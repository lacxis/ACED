// Secured bulk employee import. Verifies the caller is an admin, then creates
// Auth accounts + profiles via the Firebase Admin SDK.
//
// Requires Netlify env var FIREBASE_SERVICE_ACCOUNT = the service-account JSON
// (one line), and FIREBASE_DB_URL = https://aced-attendance-default-rtdb.firebaseio.com
import admin from 'firebase-admin';

let app;
function getApp() {
  if (app) return app;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT not configured');
  const cred = JSON.parse(raw);
  app = admin.initializeApp({
    credential: admin.credential.cert(cred),
    databaseURL: process.env.FIREBASE_DB_URL || `https://${cred.project_id}-default-rtdb.firebaseio.com`,
  });
  return app;
}

const json = (status, body) => ({
  statusCode: status,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let auth, db;
  try { const a = getApp(); auth = a.auth(); db = a.database(); }
  catch (e) { return json(500, { error: e.message }); }

  // 1) Authenticate the caller and require the admin role.
  const header = event.headers.authorization || event.headers.Authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return json(401, { error: 'Missing auth token' });
  let callerUid;
  try { callerUid = (await auth.verifyIdToken(token)).uid; }
  catch { return json(401, { error: 'Invalid auth token' }); }
  const roleSnap = await db.ref(`roles/${callerUid}/admin`).get();
  if (roleSnap.val() !== true) return json(403, { error: 'Admin role required' });

  // 2) Parse rows.
  let rows;
  try { rows = JSON.parse(event.body || '{}').rows; } catch { return json(400, { error: 'Bad JSON' }); }
  if (!Array.isArray(rows) || rows.length === 0) return json(400, { error: 'No rows' });
  if (rows.length > 200) return json(400, { error: 'Max 200 rows per import' });

  const allowedDomain = process.env.ALLOWED_EMAIL_DOMAIN || 'acedconsulting.com';
  const results = [];

  for (const r of rows) {
    const email = String(r.email || '').trim().toLowerCase();
    const firstName = String(r.firstName || '').trim();
    const lastName = String(r.lastName || '').trim();
    if (!email || !firstName || !lastName) { results.push({ email, status: 'skipped', reason: 'missing name or email' }); continue; }
    if (allowedDomain && !email.endsWith(`@${allowedDomain}`)) { results.push({ email, status: 'skipped', reason: `not an @${allowedDomain} address` }); continue; }

    try {
      // Create or find the Auth user.
      let uid;
      try { uid = (await auth.getUserByEmail(email)).uid; results.push({ email, status: 'exists', reason: 'account already existed — profile updated' }); }
      catch {
        const tempPw = 'Aced-' + Math.random().toString(36).slice(2, 10) + 'X!';
        uid = (await auth.createUser({ email, password: tempPw, displayName: `${firstName} ${lastName}` })).uid;
        results.push({ email, status: 'created' });
      }

      const gender = (r.gender === 'male' || r.gender === 'female') ? r.gender : null;
      const profile = {
        firstName, lastName, email,
        department: String(r.department || '').trim(),
        position: String(r.position || '').trim(),
        status: 'active',
      };
      if (gender) profile.gender = gender;
      await db.ref(`usersPublic/${uid}`).update(profile);
      // Only set a default employee role if none exists yet (don't clobber admins).
      const existingRole = await db.ref(`roles/${uid}`).get();
      if (!existingRole.exists()) await db.ref(`roles/${uid}`).set({ employee: true });
    } catch (e) {
      results.push({ email, status: 'error', reason: e.message });
    }
  }

  const created = results.filter((r) => r.status === 'created').length;
  return json(200, { created, total: rows.length, results });
}
