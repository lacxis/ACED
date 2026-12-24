// Privacy backfill: moves leave reasons into `leaveReasons` and writes the `teamAway` index.
//
// Usage (Node 23.6+ runs TypeScript directly; on Node 22.6-23.5 add --experimental-strip-types):
//   node scripts/backfill-privacy.mts <serviceAccount.json> <databaseURL>            # dry run
//   node scripts/backfill-privacy.mts <serviceAccount.json> <databaseURL> --apply    # write
//   Credentials: the two positional args, or env FIREBASE_SERVICE_ACCOUNT / FIREBASE_DB_URL.
//   DEFAULT IS A DRY RUN: prints counts and writes nothing. Pass --apply to write.
//   With --apply: (1) copy reasons + write teamAway, (2) re-read and verify each copy exists,
//   (3) only then set leaves/$uid/$id/reason to null. Safe to run again.
//   See docs/setup/release.md for when to run it.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Store } from '../server/lib/store.ts';
import type { AttendanceSettings, LeaveRequest } from '../src/types/index.ts';
import { DEFAULT_SETTINGS, isWorkingDay } from '../src/domain/schedule.ts';

type LeaveRow = Omit<LeaveRequest, 'id' | 'uid'>;
const LIVE = ['pending', 'manager_approved', 'approved'];

export interface BackfillResult { reasons: number; teamAway: number; cleared: number; applied: boolean }
export interface BackfillOptions {
  apply: boolean;
  /** Override the copy check (tests). Default: re-read leaveReasons/$uid/$id and compare. */
  verify?: (store: Store, uid: string, id: string, reason: string) => Promise<boolean>;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const defaultVerify = async (store: Store, uid: string, id: string, reason: string) =>
  (await store.get<{ reason?: string }>(`leaveReasons/${uid}/${id}`))?.reason === reason;

export async function backfillPrivacy(store: Store, opts: BackfillOptions): Promise<BackfillResult> {
  const verify = opts.verify ?? defaultVerify;
  const [leaves, pub, att] = await Promise.all([
    store.get<Record<string, Record<string, LeaveRow>>>('leaves'),
    store.get<Record<string, { reportingManager?: string }>>('usersPublic'),
    store.get<AttendanceSettings>('settings/attendance'),
  ]);
  const settings: AttendanceSettings = att ? { ...DEFAULT_SETTINGS, ...att } : DEFAULT_SETTINGS;
  const reasonRows: { uid: string; id: string; reason: string }[] = [];
  const copies: Record<string, unknown> = {};
  const away: Record<string, true> = {};

  for (const [uid, byId] of Object.entries(leaves ?? {})) {
    const manager = pub?.[uid]?.reportingManager;
    for (const [id, r] of Object.entries(byId ?? {})) {
      if (typeof r.reason === 'string' && r.reason !== '') {
        reasonRows.push({ uid, id, reason: r.reason });
        copies[`leaveReasons/${uid}/${id}`] = { reason: r.reason };
      }
      if (manager && LIVE.includes(r.status)) {
        for (let d = r.startDate; d <= r.endDate; d = addDays(d, 1)) {
          if (isWorkingDay(d, settings)) away[`teamAway/${manager}/${d}/${uid}`] = true;
        }
      }
    }
  }
  const result: BackfillResult = { reasons: reasonRows.length, teamAway: Object.keys(away).length, cleared: 0, applied: opts.apply };
  if (!opts.apply) return result;

  // Pass 1: copies and index (additive). Pass 2: clear originals only where the copy verifies.
  await store.update({ ...copies, ...away });
  const clear: Record<string, null> = {};
  for (const { uid, id, reason } of reasonRows) {
    if (await verify(store, uid, id, reason)) clear[`leaves/${uid}/${id}/reason`] = null;
  }
  if (Object.keys(clear).length) await store.update(clear);
  result.cleared = Object.keys(clear).length;
  return result;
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
  const r = await backfillPrivacy(store, { apply });
  console.log(`reasons to move: ${r.reasons}\nteamAway entries: ${r.teamAway}\nreasons cleared from leaves: ${r.cleared}`);
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
