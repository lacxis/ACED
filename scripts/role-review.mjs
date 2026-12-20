#!/usr/bin/env node
// Read-only role review: who gains or loses what when HR is separated from admin.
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

const rows = Object.keys(roles).map((uid) => {
  const r = roles[uid] || {};
  const p = pub[uid] || {};
  return {
    name: [p.firstName, p.lastName].filter(Boolean).join(' ') || uid,
    roles: Object.keys(r).filter((k) => r[k]).join(', ') || '(none)',
    change: change(r),
  };
});
console.table(rows);
await admin.app().delete();
