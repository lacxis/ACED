import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { ref, get, set, update, remove } from 'firebase/database';
import admin from 'firebase-admin';
import { adminStore } from '../server/lib/store';

const PROJECT = 'aced-rules-test';
let env: RulesTestEnvironment;

const prof = (extra: Record<string, unknown> = {}) => ({
  firstName: 'A', lastName: 'B', email: 'a@x.com', emailLower: 'a@x.com', department: 'Ops', position: 'Dev', status: 'active', ...extra,
});

// who: staff (reports to mgr), mgr, mate (also reports to mgr), outsider (reports to other),
// adminOnly, hrOnly, cover (active grant), expired (expired grant), exec, noprofile
async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.database();
    const future = Date.now() + 3_600_000;
    await set(ref(db), {
      usersPublic: {
        staff: prof({ reportingManager: 'mgr', phone: '1', gender: 'male' }),
        mate: prof({ reportingManager: 'mgr' }),
        outsider: prof({ reportingManager: 'other' }),
        mgr: prof(), other: prof(), adminOnly: prof(), hrOnly: prof(), cover: prof(), expired: prof(), exec: prof(),
      },
      roles: {
        staff: { employee: true }, mgr: { employee: true, manager: true },
        adminOnly: { admin: true }, hrOnly: { hr: true }, exec: { executive: true },
      },
      roleGrants: {
        cover: { hr: { until: future } },
        expired: { hr: { until: Date.now() - 1000 } },
      },
      records: { staff: { '2026-12-01': { clockIn: '08:00', workLocation: 'office', source: 'self' } } },
      leaves: { staff: { l1: { type: 'annual', startDate: '2026-12-01', endDate: '2026-12-02', days: 2, status: 'pending' } } },
      leaveReasons: { staff: { l1: { reason: 'private' } } },
      teamAway: { mgr: { '2026-12-01': { staff: true } } },
      corrections: { staff: { c1: { date: '2026-12-01', reason: 'x', status: 'approved', applying: true } } },
      earlyOut: { staff: { '2026-12-01': { status: 'pending', reason: 'x', requestedAt: 1 } } },
      appraisals: { staff: { p1: { uid: 'staff', stage: 'draft', pmUid: 'mate' } } },
      appraisalIndex: { mate: { staff: 'p1' } },
      appraisalCycles: { q4: { name: 'Q4 2026', due: { employee: '2026-12-09', pm: '2026-12-16', manager: '2026-12-23', hr: '2027-01-08' } } },
      appraisalFormula: { weights: [{ section: 'kpi', rater: 'manager', pct: 100 }], setBy: 'hrOnly' },
      invites: { i1: { emailLower: 'z@x.com' } },
      rateLimits: { k: { n: 1 } },
      settings: { attendance: { start: '09:00' } },
      announcements: { an1: { title: 't' } },
      leaveEntitlements: { staff: { annual: 20 } },
      notifs: { staff: { n1: { read: false } } },
      audit: { a1: { actor: 'x', action: 'y', at: 1 } },
      watchDismissed: { 'late-staff-1-2026-12-01': { by: 'hrOnly', at: 1 } },
    });
  });
}

const as = (uid: string) => env.authenticatedContext(uid).database();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    database: { rules: readFileSync('database.rules.json', 'utf8'), host: '127.0.0.1', port: 9000 },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearDatabase(); await seed(); });

describe('browser writes are closed', () => {
  it('staff cannot write own record', async () => {
    await assertFails(set(ref(as('staff'), 'records/staff/2026-12-02'), { clockIn: '08:00', workLocation: 'office', source: 'self' }));
    await assertFails(update(ref(as('staff'), 'records/staff/2026-12-01'), { clockIn: '07:00' }));
    await assertFails(set(ref(as('adminOnly'), 'records/staff/2026-12-02'), { clockIn: '08:00', workLocation: 'office', source: 'self' }));
  });
  it('staff cannot write leave directly', async () => {
    const l = { type: 'annual', startDate: '2026-12-05', endDate: '2026-12-06', days: 2, status: 'pending' };
    await assertFails(set(ref(as('staff'), 'leaves/staff/l2'), l));
    await assertFails(update(ref(as('staff'), 'leaves/staff/l1'), { status: 'approved' }));
    await assertFails(update(ref(as('mgr'), 'leaves/staff/l1'), { status: 'manager_approved' }));
    await assertFails(update(ref(as('hrOnly'), 'leaves/staff/l1'), { status: 'approved' }));
  });
  it('corrections, earlyOut, appraisals, teamAway, leaveReasons have no browser writes', async () => {
    await assertFails(update(ref(as('staff'), 'corrections/staff/c1'), { status: 'cancelled' }));
    await assertFails(set(ref(as('hrOnly'), 'corrections/staff/c1/status'), 'rejected'));
    await assertFails(set(ref(as('staff'), 'earlyOut/staff/2026-12-02'), { status: 'pending', reason: 'x', requestedAt: 1 }));
    await assertFails(set(ref(as('hrOnly'), 'appraisals/staff/p1/stage'), 'done'));
    await assertFails(set(ref(as('hrOnly'), 'appraisalIndex/mate/staff'), 'p9'));
    await assertFails(set(ref(as('mgr'), 'teamAway/mgr/2026-12-02/staff'), true));
    await assertFails(set(ref(as('staff'), 'leaveReasons/staff/l1'), { reason: 'changed' }));
  });
  it('roles and roleGrants have no browser writes, even for admin', async () => {
    await assertFails(set(ref(as('adminOnly'), 'roles/staff/admin'), true));
    await assertFails(set(ref(as('staff'), 'roles/staff/admin'), true));
    await assertFails(set(ref(as('adminOnly'), 'roleGrants/staff/hr'), { until: Date.now() + 1e9 }));
  });
  it('audit cannot be written from the browser', async () => {
    await assertFails(set(ref(as('staff'), 'audit/new1'), { actor: 'staff', action: 'x', at: 1 }));
    await assertFails(set(ref(as('adminOnly'), 'audit/new2'), { actor: 'adminOnly', action: 'x', at: 1 }));
  });
  it('invites and rateLimits are closed both ways', async () => {
    for (const who of ['staff', 'adminOnly', 'hrOnly', 'exec']) {
      await assertFails(get(ref(as(who), 'invites')));
      await assertFails(get(ref(as(who), 'invites/i1')));
      await assertFails(get(ref(as(who), 'rateLimits')));
      await assertFails(set(ref(as(who), 'invites/i2'), { emailLower: 'q@x.com' }));
      await assertFails(set(ref(as(who), 'rateLimits/k'), { n: 0 }));
    }
  });
  it('nobody can read invites', async () => {
    await assertFails(get(ref(env.unauthenticatedContext().database(), 'invites')));
    await assertFails(get(ref(as('adminOnly'), 'invites')));
  });
});

describe('clockSync is server-only', () => {
  it('owner cannot read or write their own clockSync', async () => {
    await assertFails(get(ref(as('staff'), 'clockSync/staff/dev1')));
    await assertFails(get(ref(as('staff'), 'clockSync/staff')));
    await assertFails(set(ref(as('staff'), 'clockSync/staff/dev1'), { lastAt: Date.now(), offsetMs: 0 }));
    await assertFails(set(ref(as('adminOnly'), 'clockSync/staff/dev1'), { lastAt: 1, offsetMs: 0 }));
  });
});

describe('privacy reads', () => {
  it('admin-only cannot read leaveReasons', async () => {
    await assertFails(get(ref(as('adminOnly'), 'leaveReasons/staff/l1')));
    await assertFails(get(ref(as('adminOnly'), 'leaveReasons/staff')));
  });
  it('hr-only can read leaveReasons', async () => {
    await assertSucceeds(get(ref(as('hrOnly'), 'leaveReasons/staff/l1')));
  });
  it('active cover can read leaveReasons', async () => {
    await assertSucceeds(get(ref(as('cover'), 'leaveReasons/staff/l1')));
  });
  it('expired cover cannot read leaveReasons', async () => {
    await assertFails(get(ref(as('expired'), 'leaveReasons/staff/l1')));
  });
  it('self, line manager and executive can read leaveReasons; outsider cannot', async () => {
    await assertSucceeds(get(ref(as('staff'), 'leaveReasons/staff/l1')));
    await assertSucceeds(get(ref(as('mgr'), 'leaveReasons/staff/l1')));
    await assertSucceeds(get(ref(as('exec'), 'leaveReasons/staff/l1')));
    await assertFails(get(ref(as('outsider'), 'leaveReasons/staff/l1')));
  });
  it('admin-only cannot read appraisals', async () => {
    await assertFails(get(ref(as('adminOnly'), 'appraisals')));
    await assertFails(get(ref(as('adminOnly'), 'appraisals/staff')));
    await assertSucceeds(get(ref(as('hrOnly'), 'appraisals')));
    await assertSucceeds(get(ref(as('cover'), 'appraisals/staff')));
    await assertSucceeds(get(ref(as('staff'), 'appraisals/staff')));
    await assertSucceeds(get(ref(as('mgr'), 'appraisals/staff')));
    await assertSucceeds(get(ref(as('mate'), 'appraisals/staff/p1'))); // assigned project manager
    await assertSucceeds(get(ref(as('mate'), 'appraisalIndex/mate')));
    await assertFails(get(ref(as('outsider'), 'appraisals/staff/p1')));
  });
  it('user without profile cannot read usersPublic', async () => {
    const db = env.authenticatedContext('noprofile').database();
    await assertFails(get(ref(db, 'usersPublic')));
    await assertFails(get(ref(db, 'roles')));
    await assertFails(get(ref(db, 'settings')));
    await assertSucceeds(get(ref(as('staff'), 'usersPublic')));
    await assertSucceeds(get(ref(as('staff'), 'roles')));
    await assertSucceeds(get(ref(as('staff'), 'roleGrants')));
  });
  it('teammate can read teamAway of own manager, outsider cannot', async () => {
    await assertSucceeds(get(ref(as('mate'), 'teamAway/mgr')));
    await assertSucceeds(get(ref(as('staff'), 'teamAway/mgr')));
    await assertSucceeds(get(ref(as('mgr'), 'teamAway/mgr')));
    await assertSucceeds(get(ref(as('hrOnly'), 'teamAway/mgr')));
    await assertFails(get(ref(as('outsider'), 'teamAway/mgr')));
    await assertFails(get(ref(as('adminOnly'), 'teamAway/mgr')));
  });
  it('records, leaves, corrections (incl. server-only applying) and earlyOut reads by role', async () => {
    for (const who of ['staff', 'mgr', 'adminOnly', 'hrOnly', 'cover', 'exec']) {
      await assertSucceeds(get(ref(as(who), 'records/staff')));
      await assertSucceeds(get(ref(as(who), 'leaves/staff')));
    }
    await assertFails(get(ref(as('outsider'), 'records/staff')));
    await assertFails(get(ref(as('expired'), 'leaves/staff')));
    await assertSucceeds(get(ref(as('adminOnly'), 'leaves')));
    await assertSucceeds(get(ref(as('hrOnly'), 'leaves')));
    for (const p of ['corrections', 'earlyOut']) {
      for (const who of ['hrOnly', 'cover', 'exec']) await assertSucceeds(get(ref(as(who), p)));
      for (const who of ['staff', 'mgr']) await assertSucceeds(get(ref(as(who), `${p}/staff`)));
      await assertFails(get(ref(as('adminOnly'), p)));
      await assertFails(get(ref(as('outsider'), `${p}/staff`)));
    }
    const snap = await assertSucceeds(get(ref(as('staff'), 'corrections/staff/c1')));
    expect(snap.val().applying).toBe(true);
  });
  it('watchlist dismissals: HR and active cover read them; admin, staff and expired cover cannot; nobody writes', async () => {
    for (const who of ['hrOnly', 'cover']) await assertSucceeds(get(ref(as(who), 'watchDismissed')));
    for (const who of ['adminOnly', 'staff', 'expired', 'exec', 'mgr']) await assertFails(get(ref(as(who), 'watchDismissed')));
    await assertFails(set(ref(as('hrOnly'), 'watchDismissed/out-staff-2026-12-01'), { by: 'hrOnly', at: 1 }));
  });
  it('audit is readable by admin only', async () => {
    await assertSucceeds(get(ref(as('adminOnly'), 'audit')));
    await assertFails(get(ref(as('hrOnly'), 'audit')));
    await assertFails(get(ref(as('staff'), 'audit')));
  });
});

describe('former managers lose manager reads', () => {
  const readsOf = async (who: string) => {
    const db = as(who);
    return [
      get(ref(db, 'leaveReasons/staff/l1')), get(ref(db, 'leaves/staff')), get(ref(db, 'records/staff')),
      get(ref(db, 'corrections/staff')), get(ref(db, 'earlyOut/staff')), get(ref(db, 'appraisals/staff')),
      get(ref(db, 'leaveEntitlements/staff')),
    ];
  };
  it('an active manager still reads all of these', async () => {
    for (const p of await readsOf('mgr')) await assertSucceeds(p);
  });
  it('an archived ex-manager cannot read a former report', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await set(ref(ctx.database(), 'usersPublic/mgr/archived'), true); });
    for (const p of await readsOf('mgr')) await assertFails(p);
    await assertFails(get(ref(as('mgr'), 'teamAway/mgr')));
  });
  it('a deleted ex-manager cannot read a former report', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await remove(ref(ctx.database(), 'usersPublic/mgr')); });
    for (const p of await readsOf('mgr')) await assertFails(p);
    await assertFails(get(ref(as('mgr'), 'teamAway/mgr')));
  });
  it('an archived or deleted manager no longer lets members read teamAway', async () => {
    await assertSucceeds(get(ref(as('mate'), 'teamAway/mgr')));
    await env.withSecurityRulesDisabled(async (ctx) => { await set(ref(ctx.database(), 'usersPublic/mate/archived'), true); });
    await assertFails(get(ref(as('mate'), 'teamAway/mgr')));
  });
});

describe('archived role holders lose their role powers', () => {
  const archive = (uid: string) => env.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), `usersPublic/${uid}/archived`), true);
  });
  it('archived HR cannot read leaveReasons, corrections, earlyOut or appraisals', async () => {
    await assertSucceeds(get(ref(as('hrOnly'), 'leaveReasons/staff/l1')));
    await archive('hrOnly');
    for (const p of ['leaveReasons/staff/l1', 'leaves', 'records/staff', 'corrections', 'earlyOut', 'appraisals', 'teamAway/mgr', 'leaveEntitlements/staff']) {
      await assertFails(get(ref(as('hrOnly'), p)));
    }
  });
  it('archived HR cover cannot read leaveReasons', async () => {
    await archive('cover');
    await assertFails(get(ref(as('cover'), 'leaveReasons/staff/l1')));
    await assertFails(get(ref(as('cover'), 'appraisals/staff')));
  });
  it('deleted HR (no profile, roles left behind) cannot read leaveReasons', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await remove(ref(ctx.database(), 'usersPublic/hrOnly')); });
    await assertFails(get(ref(as('hrOnly'), 'leaveReasons/staff/l1')));
  });
  it('nobody writes settings from the browser, admin included: the server checks and logs them', async () => {
    for (const u of ['adminOnly', 'hrOnly', 'staff']) await assertFails(set(ref(as(u), 'settings/attendance'), { start: '08:30' }));
    await assertSucceeds(get(ref(as('staff'), 'settings')));
  });
  it('archived admin cannot write announcements, edit profiles or read audit', async () => {
    await archive('adminOnly');
    await assertFails(set(ref(as('adminOnly'), 'announcements/an9'), { title: 'x' }));
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { department: 'X' }));
    await assertFails(get(ref(as('adminOnly'), 'audit')));
    await assertFails(get(ref(as('adminOnly'), 'leaves')));
    await assertFails(get(ref(as('adminOnly'), 'records/staff')));
  });
  it('archived executive loses company-wide reads', async () => {
    await assertSucceeds(get(ref(as('exec'), 'leaveReasons/staff/l1')));
    await archive('exec');
    for (const p of ['leaveReasons/staff/l1', 'leaves', 'records/staff', 'corrections', 'earlyOut', 'appraisals']) {
      await assertFails(get(ref(as('exec'), p)));
    }
  });
});

describe('usersPublic writes', () => {
  it('self cannot change own reportingManager or roles', async () => {
    await assertFails(set(ref(as('staff'), 'usersPublic/staff/reportingManager'), 'staff'));
    await assertFails(set(ref(as('staff'), 'usersPublic/staff/reportingManager'), null));
    await assertFails(update(ref(as('staff'), 'usersPublic/staff'), { reportingManager: 'other' }));
    await assertFails(set(ref(as('staff'), 'roles/staff'), { admin: true }));
  });
  it('self cannot change email, status or archived, or create a profile', async () => {
    for (const [k, v] of [['email', 'evil@x.com'], ['emailLower', 'evil@x.com'], ['status', 'inactive'], ['archived', true], ['archivedAt', 1]] as const) {
      await assertFails(set(ref(as('staff'), `usersPublic/staff/${k}`), v));
    }
    await assertFails(set(ref(as('noprofile'), 'usersPublic/noprofile'), prof()));
    await assertFails(remove(ref(as('staff'), 'usersPublic/staff')));
  });
  it('self can update own phone, name, department, position and gender', async () => {
    await assertSucceeds(update(ref(as('staff'), 'usersPublic/staff'), {
      phone: '0800', gender: 'female', firstName: 'New', lastName: 'Name', department: 'D', position: 'P',
    }));
    await assertFails(update(ref(as('staff'), 'usersPublic/mate'), { phone: '0800' }));
  });
  it('admin can save what the Directory writes, but not email, emailLower or status', async () => {
    await assertSucceeds(update(ref(as('adminOnly'), 'usersPublic/staff'), {
      firstName: 'A', lastName: 'B', email: 'a@x.com', phone: '', department: 'X', position: 'Y', gender: null,
    }));
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { archived: true })); // server 'admin' function owns this
    await assertFails(remove(ref(as('adminOnly'), 'usersPublic/staff')));
    // reporting lines are a server action: an admin cannot make themselves anyone's manager
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { reportingManager: 'adminOnly' }));
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { reportingManager: 'other' }));
    await assertFails(set(ref(as('adminOnly'), 'usersPublic/staff/reportingManager'), null));
    await assertFails(get(ref(as('adminOnly'), 'leaveReasons/staff/l1')));
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { email: 'new@x.com' }));
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { emailLower: 'new@x.com' }));
    await assertFails(update(ref(as('adminOnly'), 'usersPublic/staff'), { status: 'inactive' }));
    await assertFails(set(ref(as('adminOnly'), 'usersPublic/brandnew'), prof()));
    await assertFails(update(ref(as('hrOnly'), 'usersPublic/staff'), { department: 'X' }));
  });
});

describe('admin-managed config', () => {
  it('announcements, settings and leaveEntitlements have no browser writes', async () => {
    await assertFails(set(ref(as('adminOnly'), 'announcements/an2'), { title: 'x' }));
    await assertFails(set(ref(as('adminOnly'), 'leaveEntitlements/staff'), { annual: 25 }));
    await assertFails(set(ref(as('staff'), 'settings/attendance'), { start: '10:00' }));
    await assertFails(set(ref(as('hrOnly'), 'announcements/an3'), { title: 'x' }));
    await assertFails(set(ref(as('staff'), 'leaveEntitlements/staff'), { annual: 99 }));
    await assertSucceeds(get(ref(as('staff'), 'settings')));
    await assertSucceeds(get(ref(as('staff'), 'announcements')));
    await assertSucceeds(get(ref(as('staff'), 'leaveEntitlements/staff')));
    await assertSucceeds(get(ref(as('mgr'), 'leaveEntitlements/staff')));
    await assertFails(get(ref(as('outsider'), 'leaveEntitlements/staff')));
  });
  it('notifs: self reads and marks read; others cannot', async () => {
    await assertSucceeds(get(ref(as('staff'), 'notifs/staff')));
    await assertSucceeds(update(ref(as('staff'), 'notifs/staff/n1'), { read: true }));
    await assertSucceeds(set(ref(as('staff'), 'notifs/staff/n1/read'), false));
    await assertFails(get(ref(as('adminOnly'), 'notifs/staff')));
    await assertFails(set(ref(as('adminOnly'), 'notifs/staff/n1/read'), true));
  });
  it('notifs: only the read flag of an existing item, only with an active profile', async () => {
    await assertFails(update(ref(as('staff'), 'notifs/staff/n1'), { read: 'yes' }));
    await assertFails(update(ref(as('staff'), 'notifs/staff/n1'), { title: 'spoofed' }));
    await assertFails(update(ref(as('staff'), 'notifs/staff/n1'), { read: true, extra: 1 }));
    await assertFails(set(ref(as('staff'), 'notifs/staff/n2'), { read: false })); // cannot create items
    await assertFails(set(ref(as('staff'), 'notifs/staff/n1'), null)); // cannot delete
    await assertFails(set(ref(as('staff'), 'notifs/staff'), { n9: { read: true } }));
    // an Auth account with no profile (old open sign-up) cannot write its own notifs at all
    await env.withSecurityRulesDisabled(async (ctx) => { await set(ref(ctx.database(), 'notifs/noprofile/n1'), { read: false }); });
    await assertFails(set(ref(env.authenticatedContext('noprofile').database(), 'notifs/noprofile/n1/read'), true));
    await assertFails(set(ref(env.authenticatedContext('noprofile').database(), 'notifs/noprofile/x'), { read: true }));
    // nor can an archived person
    await env.withSecurityRulesDisabled(async (ctx) => { await set(ref(ctx.database(), 'usersPublic/staff/archived'), true); });
    await assertFails(update(ref(as('staff'), 'notifs/staff/n1'), { read: true }));
  });
});

describe('adminStore against the emulator (Task 6 deferred check)', () => {
  it('null-first transaction commits on existing data and refuses a changed status', async () => {
    process.env.FIREBASE_DATABASE_EMULATOR_HOST ??= '127.0.0.1:9000';
    const app = admin.initializeApp({ projectId: PROJECT, databaseURL: `http://127.0.0.1:9000?ns=${PROJECT}` }, 'store-test');
    try {
      const store = adminStore(app.database());
      const path = 'leaves/staff/l1';
      // seeded through the client SDK with rules off; the admin SDK sees it too
      expect(await store.get(path)).toMatchObject({ status: 'pending' });
      
      const withdraw = (cur: { status: string } | null) => {
        if (cur === null) { return null; } // first local call may be null: retry with the server value
        return cur.status === 'pending' || cur.status === 'manager_approved' ? { ...cur, status: 'cancelled' } : undefined;
      };
      const tx = await store.transaction<{ status: string }>(path, withdraw);
      expect(tx.committed).toBe(true);
      expect(tx.value?.status).toBe('cancelled');
      expect((await store.get<{ status: string }>(path))?.status).toBe('cancelled');
      // a second withdraw sees the real value and aborts
      const again = await store.transaction<{ status: string }>(path, withdraw);
      expect(again.committed).toBe(false);
      // missing node: null-first returns null and commits nothing
      const none = await store.transaction<{ status: string }>('leaves/staff/ghost', withdraw);
      expect(none.value).toBeNull();
      expect(await store.get('leaves/staff/ghost')).toBeNull();
      // multi-path update writes where browsers cannot
      await store.update({ 'roles/staff/hr': true });
      expect(await store.get('roles/staff/hr')).toBe(true);
    } finally {
      await app.delete();
    }
  });
});

describe('push and nudges are server-only', () => {
  it('nobody reads or writes devices, nudges or job guards from the browser, not even their own', async () => {
    for (const path of ['pushTokens/staff/t1', 'pushTokens/staff', 'nudges/2026-12-21/staff', 'jobs/remind-in/2026-12-21/staff']) {
      for (const who of ['staff', 'hrOnly', 'adminOnly', 'mgr']) {
        await assertFails(get(ref(as(who), path)));
        await assertFails(set(ref(as(who), path), { token: 'x', at: 1 }));
      }
    }
  });
});

describe('phase 5 appraisal nodes', () => {
  it('quarters and the formula: active staff read them; nobody writes them from a browser, HR included', async () => {
    for (const who of ['staff', 'mgr', 'hrOnly', 'exec']) {
      await assertSucceeds(get(ref(as(who), 'appraisalCycles')));
      await assertSucceeds(get(ref(as(who), 'appraisalFormula')));
    }
    await assertFails(get(ref(env.unauthenticatedContext().database(), 'appraisalCycles')));
    await assertFails(get(ref(as('noprofile'), 'appraisalFormula')));
    for (const who of ['staff', 'mgr', 'hrOnly', 'cover', 'adminOnly', 'exec']) {
      await assertFails(set(ref(as(who), 'appraisalCycles/q4/formula'), { weights: [] }));
      await assertFails(set(ref(as(who), 'appraisalCycles/q5'), { name: 'x' }));
      await assertFails(set(ref(as(who), 'appraisalFormula'), null));
    }
  });
  it('the employee\'s answer and the talk live on the appraisal, which no browser writes', async () => {
    await assertFails(set(ref(as('staff'), 'appraisals/staff/p1/response'), { answer: 'agree', at: '2026-12-21' }));
    await assertFails(set(ref(as('mgr'), 'appraisals/staff/p1/talk'), { outcome: 'kept', reason: 'x', at: '2026-12-21' }));
    await assertFails(set(ref(as('hrOnly'), 'appraisals/staff/p1/dueBy'), '2027-12-31'));
  });
  it('the deadline and nudge job records are server-only', async () => {
    await assertFails(set(ref(as('hrOnly'), 'jobs/appraisal-nudge/2026-12-21/mgr'), 1));
    await assertFails(get(ref(as('hrOnly'), 'jobs/appraisal-remind')));
  });
});

describe('review additions (certificates, wins, thanks, plans, policies, new starters)', () => {
  const seedMore = () => env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.database();
    await update(ref(db), {
      'certs/staff/c1': { name: 'SAP PM', addedAt: 1 },
      'wins/staff/w1': { text: 'went live', date: '2026-12-01', at: 1 },
      'thanks/staff/t1': { from: 'mate', fromName: 'M', text: 'ty', at: 1 },
      'thanksShown/staff/t1': { from: 'mate', fromName: 'M', text: 'ty', at: 1 },
      'handovers/mate/l1': { from: 'staff', fromName: 'S', startDate: '2026-12-01', endDate: '2026-12-02', note: 'x', at: 1 },
      'officePlan/2026-12-07/staff': { '2026-12-07': true },
      'celebrate/staff': { birthday: '05-17' },
      'policies/p1': { title: 't', body: 'b', postedAt: 1, postedBy: 'H' },
      'policyAcks/p1/staff': 1,
      'onboarding/staff': { startedAt: 1 },
    });
  });
  it('certificates: the person, their line manager, HR, admin and executives', async () => {
    await seedMore();
    for (const who of ['staff', 'mgr', 'hrOnly', 'cover', 'adminOnly', 'exec']) await assertSucceeds(get(ref(as(who), 'certs/staff')));
    for (const who of ['mate', 'outsider', 'expired']) await assertFails(get(ref(as(who), 'certs/staff')));
  });
  it('wins, thanks and handovers are private to their owner', async () => {
    await seedMore();
    await assertSucceeds(get(ref(as('staff'), 'wins/staff')));
    await assertSucceeds(get(ref(as('staff'), 'thanks/staff')));
    await assertSucceeds(get(ref(as('mate'), 'handovers/mate')));
    for (const who of ['mgr', 'hrOnly', 'adminOnly', 'exec', 'mate']) {
      await assertFails(get(ref(as(who), 'wins/staff')));
      await assertFails(get(ref(as(who), 'thanks/staff')));
    }
    await assertFails(get(ref(as('staff'), 'handovers/mate')));
  });
  it('shown thanks: the person, their line manager, HR and executives', async () => {
    await seedMore();
    for (const who of ['staff', 'mgr', 'hrOnly', 'exec']) await assertSucceeds(get(ref(as(who), 'thanksShown/staff')));
    for (const who of ['mate', 'adminOnly']) await assertFails(get(ref(as(who), 'thanksShown/staff')));
  });
  it('office plans, celebrations and policies: any active member; acks: own or HR/admin', async () => {
    await seedMore();
    for (const p of ['officePlan', 'celebrate', 'policies']) {
      await assertSucceeds(get(ref(as('mate'), p)));
      await assertFails(get(ref(as('noprofile'), p)));
    }
    await assertSucceeds(get(ref(as('staff'), 'policyAcks/p1/staff')));
    await assertFails(get(ref(as('mate'), 'policyAcks/p1/staff')));
    await assertFails(get(ref(as('mate'), 'policyAcks')));
    await assertSucceeds(get(ref(as('hrOnly'), 'policyAcks')));
  });
  it('a new starter\'s checklist: them, their line manager, HR and admin', async () => {
    await seedMore();
    for (const who of ['staff', 'mgr', 'hrOnly', 'adminOnly']) await assertSucceeds(get(ref(as(who), 'onboarding/staff')));
    await assertFails(get(ref(as('mate'), 'onboarding/staff')));
  });
  it('no browser writes any of them', async () => {
    for (const [who, path] of [['staff', 'certs/staff/c2'], ['staff', 'wins/staff/w2'], ['mate', 'thanks/staff/t2'], ['staff', 'thanksShown/staff/t2'],
      ['staff', 'officePlan/2026-12-07/staff'], ['staff', 'celebrate/staff'], ['hrOnly', 'policies/p2'], ['staff', 'policyAcks/p1/staff'],
      ['hrOnly', 'onboarding/staff'], ['staff', 'handovers/mate/l2']] as const) {
      await assertFails(set(ref(as(who), path), { x: 1 }));
    }
  });
});

describe('a day at work (places, running late, roll calls, notices)', () => {
  const seedDay = () => env.withSecurityRulesDisabled(async (ctx) => {
    await update(ref(ctx.database()), {
      'whereabouts/2026-12-21/staff': 'office',
      'runningLate/2026-12-21/staff': { at: 1, eta: '09:10', note: 'traffic' },
      rollCallLive: { id: 'r1', startedAt: 1, byName: 'H' },
      'rollCalls/r1': { startedAt: 1, byName: 'H', people: { staff: { in: true }, mate: { in: true } } },
      'phones/staff': '0801', 'phones/mate': '0802',
      'calendarKeys/staff': 'k', 'calendarLinks/k': 'staff',
      'usersPublic/left': prof({ archived: true }),
    });
  });
  it('a colleague sees the place, and still not the record behind it', async () => {
    await seedDay();
    for (const who of ['mate', 'outsider', 'exec']) await assertSucceeds(get(ref(as(who), 'whereabouts/2026-12-21')));
    for (const who of ['left', 'noprofile']) await assertFails(get(ref(as(who), 'whereabouts/2026-12-21')));
    await assertFails(get(ref(as('mate'), 'whereabouts'))); // one day at a time
    await assertFails(get(ref(as('mate'), 'records/staff')));
  });
  it('running late: the person, their line manager, HR, admin and executives', async () => {
    await seedDay();
    for (const who of ['staff', 'mgr', 'hrOnly', 'cover', 'adminOnly', 'exec']) await assertSucceeds(get(ref(as(who), 'runningLate/2026-12-21/staff')));
    for (const who of ['mate', 'outsider', 'expired', 'left']) await assertFails(get(ref(as(who), 'runningLate/2026-12-21/staff')));
    for (const who of ['hrOnly', 'adminOnly', 'exec']) await assertSucceeds(get(ref(as(who), 'runningLate/2026-12-21')));
    for (const who of ['mgr', 'staff']) await assertFails(get(ref(as(who), 'runningLate/2026-12-21')));
  });
  it('roll call: everyone knows one is on; only HR, admin and executives see who has answered', async () => {
    await seedDay();
    for (const who of ['staff', 'outsider', 'exec']) await assertSucceeds(get(ref(as(who), 'rollCallLive')));
    for (const who of ['left', 'noprofile']) await assertFails(get(ref(as(who), 'rollCallLive')));
    for (const who of ['hrOnly', 'cover', 'adminOnly', 'exec']) await assertSucceeds(get(ref(as(who), 'rollCalls')));
    for (const who of ['staff', 'mgr', 'expired']) await assertFails(get(ref(as(who), 'rollCalls/r1')));
    await assertSucceeds(get(ref(as('staff'), 'rollCalls/r1/people/staff')));
    await assertFails(get(ref(as('staff'), 'rollCalls/r1/people/mate')));
  });
  it('phone numbers: your own, and HR, admin and executives; never colleagues or line managers', async () => {
    await assertSucceeds(get(ref(as('staff'), 'phones/staff')));
    for (const who of ['mate', 'mgr', 'outsider', 'expired', 'left']) await assertFails(get(ref(as(who), 'phones/staff')));
    for (const who of ['staff', 'mgr']) await assertFails(get(ref(as(who), 'phones')));
    for (const who of ['hrOnly', 'cover', 'adminOnly', 'exec']) await assertSucceeds(get(ref(as(who), 'phones')));
    for (const who of ['staff', 'hrOnly', 'adminOnly']) await assertFails(set(ref(as(who), 'phones/staff'), '0803'));
  });
  it('calendar links are never readable from a browser, not even your own', async () => {
    await seedDay();
    for (const who of ['staff', 'hrOnly', 'adminOnly', 'exec']) { await assertFails(get(ref(as(who), 'calendarKeys/staff'))); await assertFails(get(ref(as(who), 'calendarLinks'))); }
  });
  it('no browser writes any of them, and notices now go through the server too', async () => {
    await seedDay();
    for (const who of ['staff', 'mgr', 'hrOnly', 'adminOnly', 'exec']) {
      for (const path of ['whereabouts/2026-12-21/staff', 'runningLate/2026-12-21/staff', 'rollCallLive', 'rollCalls/r1/people/staff', 'calendarLinks/z', 'announcements/a2']) await assertFails(set(ref(as(who), path), { x: 1 }));
    }
    await assertSucceeds(get(ref(as('staff'), 'announcements')));
  });
});
