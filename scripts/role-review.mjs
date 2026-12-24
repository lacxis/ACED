#!/usr/bin/env node
// Read-only role review: who gains or loses what when HR is separated from admin.
// Lists every profile (including those with no roles node) and any roles left without a profile.
// Usage: node scripts/role-review.mjs <serviceAccount.json> <databaseURL>
// Reads `roles` and `usersPublic` only. Performs NO writes.
import { readFileSync } from 'node:fs';
import admin from 'firebase-admin';

const [saPath, databaseURL] = process.argv.slice(2);
if (!saPath || !databaseURL) {
  console.error('Usage: node scripts/role-review.mjs <serviceAccount.json> <databaseURL>');
  process.exit(1);
}
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(readFileSync(saPath, 'utf8'))), databaseURL });
const db = admin.database();

const [rolesSnap, pubSnap] = await Promise.all([db.ref('roles').get(), db.ref('usersPublic').get()]);
const roles = rolesSnap.val() || {};
const pub = pubSnap.val() || {};

export function change(r) {
  if (r.admin && r.hr) return 'admin+hr: no change';
  if (r.admin) return 'admin-only: loses final leave approval, time-fix decisions, appraisal access';
  if (r.hr) return 'hr-only: gains HR powers';
  return 'no change';
}

// Everyone with a profile, plus any roles node left without a profile.
const uids = [...new Set([...Object.keys(pub), ...Object.keys(roles)])];
const rows = uids.map((uid) => {
  const r = roles[uid];
  const p = pub[uid];
  const noRoles = !r || Object.keys(r).length === 0;
  return {
    name: (p && [p.firstName, p.lastName].filter(Boolean).join(' ')) || uid,
    roles: noRoles ? '(no roles node)' : Object.keys(r).filter((k) => r[k]).join(', ') || '(none)',
    change: !p ? 'no profile: cannot sign in to the app (roles node is left over)'
      : noRoles ? 'plain employee (run scripts/backfill-roles.mts to record it)'
      : change(r),
    archived: p?.archived === true ? 'yes' : '',
  };
});
console.table(rows);
const missing = rows.filter((x) => x.roles === '(no roles node)').length;
if (missing) console.log(`${missing} profile(s) have no roles node. See docs/setup/release.md step 5.`);
await admin.app().delete();
