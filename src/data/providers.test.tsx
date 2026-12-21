import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  staffCb: null as null | ((s: unknown[]) => void),
  staffErr: null as null | ((e: unknown) => void),
  recCbs: {} as Record<string, (r: unknown) => void>,
  recSubs: 0,
}));

vi.mock('@/services/db', () => ({
  subscribeStaff: (cb: (s: unknown[]) => void, onError?: (e: unknown) => void) => { h.staffCb = cb; h.staffErr = onError ?? null; return () => {}; },
  subscribeSettings: () => () => {},
  subscribeLeaveTypes: () => () => {},
  subscribeAnnouncements: () => () => {},
  subscribeRecord: (uid: string, _d: string, cb: (r: unknown) => void) => { h.recSubs++; h.recCbs[uid] = cb; return () => {}; },
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

import { useStaff } from '@/services/hooks';
import { DataProvider, useStaffResource, useTodayRegisterResource } from './providers';

function Legacy() { const r = useStaff(); return <div>{JSON.stringify(r)}</div>; }
function Res() { const r = useStaffResource(); return <div>{r.status}</div>; }
function Reg({ uids }: { uids: string[] }) { const r = useTodayRegisterResource(uids); return <div>{JSON.stringify(r.status === 'ready' ? r.data : r.status)}</div>; }

describe('providers', () => {
  afterEach(cleanup);

  it('useStaff keeps its old shape', () => {
    render(<DataProvider><Legacy /></DataProvider>);
    expect(screen.getByText('{"staff":[],"loading":true}')).toBeTruthy();
    act(() => h.staffCb!([{ uid: 'a' }]));
    expect(screen.getByText('{"staff":[{"uid":"a"}],"loading":false}')).toBeTruthy();
  });

  it('legacy hook and resource hook share one subscription and error is exposed', () => {
    render(<DataProvider><Legacy /><Res /></DataProvider>);
    act(() => h.staffErr!(Object.assign(new Error('x'), { code: 'PERMISSION_DENIED' })));
    expect(screen.getByText('error')).toBeTruthy();
    expect(screen.getByText('{"staff":[],"loading":true}')).toBeTruthy();
  });

  it('register with no uids is ready and empty', () => {
    render(<DataProvider><Reg uids={[]} /></DataProvider>);
    expect(screen.getByText('{}')).toBeTruthy();
  });

  it('register combines per-uid records', () => {
    render(<DataProvider><Reg uids={['a', 'b']} /></DataProvider>);
    expect(screen.getByText('"loading"')).toBeTruthy();
    act(() => { h.recCbs.a({ in: 1 }); h.recCbs.b(null); });
    expect(screen.getByText('{"a":{"in":1},"b":null}')).toBeTruthy();
  });
});
