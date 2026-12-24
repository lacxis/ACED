// Roles backfill: gives { employee: true } to every profile that has no roles node.
//
// Older accounts (the old public sign-up, or the old clean-up that deleted an empty role
// set) can have a usersPublic profile but nothing under roles/$uid. The server already
// treats them as plain staff; this makes the data say so too, so role screens show them.
//
// Usage (Node 23.6+ runs TypeScript directly; on Node 22.6-23.5 add --experimental-strip-types):
//   node scripts/backfill-roles.mts <serviceAccount.json> <databaseURL>            # dry run
//   node scripts/backfill-roles.mts <serviceAccount.json> <databaseURL> --apply    # write
//   Credentials: the two positional args, or env FIREBASE_SERVICE_ACCOUNT / FIREBASE_DB_URL.
//   DEFAULT IS A DRY RUN: lists who would change and writes nothing. Pass --apply to write.
//   Only missing roles nodes are written; existing roles are never touched. Safe to run again.
//   See docs/setup/release.md for when to run it.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Store } from '../server/lib/store.ts';

export interface RolesBackfillResult { missing: string[]; applied: boolean }

export async function backfillRoles(store: Store, opts: { apply: boolean }): Promise<RolesBackfillResult> {
  const [pub, roles] = await Promise.all([
    store.get<Record<string, unknown>>('usersPublic'),
    store.get<Record<string, unknown>>('roles'),
  ]);
  const missing = Object.keys(pub ?? {}).filter((uid) => {
    const r = roles?.[uid];
    return !r || typeof r !== 'object' || Object.keys(r as object).length === 0;
  }).sort();
  if (opts.apply && missing.length) {
    const updates: Record<string, unknown> = {};
    for (const uid of missing) updates[`roles/${uid}`] = { employee: true };
    updates[`audit/${store.newId()}`] = {
      actor: 'script:backfill-roles', action: 'roles.backfilled', at: store.now().getTime(), detail: { uids: missing },
    };
    await store.update(updates);
  }
  return { missing, applied: opts.apply && missing.length > 0 };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const [saPath, dbUrl] = args.filter((a) => !a.startsWith('--'));
  if (saPath) process.env.FIREBASE_SERVICE_ACCOUNT = readFileSync(saPath, 'utf8');
  if (dbUrl) process.env.FIREBASE_DB_URL = dbUrl;
  const { adminStore, getAdminApp } = await import('../server/lib/store.ts');
  const store = adminStore(getAdminApp().database());
  console.log(apply ? 'APPLY mode: writing changes' : 'DRY RUN: nothing will be written (pass --apply to write)');
  const r = await backfillRoles(store, { apply });
  console.log(`profiles with no roles node: ${r.missing.length}`);
  for (const uid of r.missing) console.log(`  ${uid}`);
  console.log(r.applied ? 'wrote { employee: true } for each of them' : 'no changes written');
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
