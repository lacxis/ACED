import { describe, expect, it } from 'vitest';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { memoryStore } from './lib/store.memory';
import { watch } from './watch';

const NOW = new Date('2026-12-21T09:00:00Z');
const HR = { uid: 'grace', roles: { employee: true, hr: true }, name: 'Grace' } as Caller;
const ADMIN = { uid: 'ife', roles: { employee: true, admin: true }, name: 'Ife' } as Caller;
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };

describe('watch', () => {
  it('HR dismisses a flag, and it is logged', async () => {
    const s = memoryStore({}, NOW);
    expect(await watch(s, HR, { action: 'dismiss', key: 'late-ade-1-2026-12-21' })).toEqual({ key: 'late-ade-1-2026-12-21' });
    const d = s.dump() as any;
    expect(d.watchDismissed['late-ade-1-2026-12-21']).toEqual({ by: 'grace', at: NOW.getTime() });
    expect(Object.values(d.audit)).toEqual([expect.objectContaining({ actor: 'grace', action: 'watch.dismissed', detail: { key: 'late-ade-1-2026-12-21' } })]);
  });
  it('only HR, and only real keys', async () => {
    const s = memoryStore({}, NOW);
    expect(await code(watch(s, ADMIN, { action: 'dismiss', key: 'out-ade-2026-12-21' }))).toBe('forbidden');
    for (const key of ['x-ade', 'out-../roles', 'out-a/b', '', 'out-' + 'a'.repeat(141)]) expect(await code(watch(s, HR, { action: 'dismiss', key }))).toBe('bad_request');
    expect(await code(watch(s, HR, { action: 'other', key: 'out-ade' } as never))).toBe('bad_request');
    expect((s.dump() as any).watchDismissed).toBeUndefined();
  });
});
