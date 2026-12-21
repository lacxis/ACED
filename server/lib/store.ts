import admin from 'firebase-admin';
import { assertSafeProject } from './env.ts'; // .ts: scripts load this file with plain node

export interface Store {
  get<T>(path: string): Promise<T | null>;
  /** Children of `path` by key: from and to (both included), or only the first `limit`. */
  range<T>(path: string, r: { from?: string; to?: string; limit?: number }): Promise<Record<string, T>>;
  update(updates: Record<string, unknown>): Promise<void>;
  transaction<T>(path: string, fn: (cur: T | null) => T | null | undefined): Promise<{ committed: boolean; value: T | null }>;
  newId(): string;
  now(): Date;
}

export function adminStore(db: admin.database.Database, clock: () => Date = () => new Date()): Store {
  return {
    async get<T>(path: string) {
      const snap = await db.ref(path).get();
      return snap.exists() ? (snap.val() as T) : null;
    },
    async range<T>(path: string, r: { from?: string; to?: string; limit?: number }) {
      let q = db.ref(path).orderByKey();
      if (r.from !== undefined) q = q.startAt(r.from);
      if (r.to !== undefined) q = q.endAt(r.to);
      if (r.limit !== undefined) q = q.limitToFirst(r.limit);
      return ((await q.get()).val() as Record<string, T> | null) ?? {};
    },
    async update(updates) {
      await db.ref().update(updates);
    },
    async transaction<T>(path: string, fn: (cur: T | null) => T | null | undefined) {
      const res = await db.ref(path).transaction((cur) => fn(cur as T | null));
      return { committed: res.committed, value: (res.snapshot.val() as T | null) ?? null };
    },
    newId() {
      return db.ref().push().key as string;
    },
    now: clock,
  };
}

let app: admin.app.App | undefined;
/**
 * Initialise firebase-admin once from env (FIREBASE_SERVICE_ACCOUNT, FIREBASE_DB_URL).
 * Refuses (throws) when a non-production Netlify context holds the production key.
 */
export function getAdminApp(): admin.app.App {
  if (app) return app;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT not configured');
  const cred = JSON.parse(raw);
  assertSafeProject(cred?.project_id);
  app = admin.initializeApp({
    credential: admin.credential.cert(cred),
    databaseURL: process.env.FIREBASE_DB_URL || `https://${cred.project_id}-default-rtdb.firebaseio.com`,
  });
  return app;
}
