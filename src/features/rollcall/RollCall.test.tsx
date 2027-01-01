import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { Employee, RoleSet } from '@/types';

const h = vi.hoisted(() => ({ me: 'grace', live: null as unknown, mine: null as unknown, calls: [] as unknown[], phones: {} as Record<string, string>, fail: false, call: vi.fn() }));
const person = (uid: string, firstName: string, roles: RoleSet = { employee: true }, phone?: string) => ({ uid, firstName, lastName: 'X', roles, phone }) as Employee;
const STAFF = [person('grace', 'Grace', { employee: true, hr: true }), person('ade', 'Ade'), person('uche', 'Uche'), person('kemi', 'Kemi', { executive: true })];
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: STAFF.find((s) => s.uid === h.me) }) }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/services/hooks', () => ({ useStaff: () => ({ staff: STAFF, loading: false }) }));
vi.mock('@/services/day', () => ({ callDay: h.call, useRollCallLive: () => h.live, useMyRollCall: () => h.mine, useRollCalls: () => h.calls, usePhones: () => h.phones, useWhereabouts: () => ({ ade: 'office', uche: 'home' }) }));
import { ToastProvider } from '@/ui/components';
import { RollCallBanner } from './RollCallBanner';
import { RollCallPage } from './RollCallPage';

const T = Date.parse('2026-12-21T09:00:00Z');
const live = { id: 'r1', startedAt: T, byName: 'Grace X' };
const wrap = (x: React.ReactNode) => render(<MemoryRouter><ToastProvider>{x}</ToastProvider></MemoryRouter>);
beforeEach(() => { vi.clearAllMocks(); h.call.mockImplementation(async () => { if (h.fail) throw new Error('offline'); return {}; }); Object.assign(h, { me: 'grace', live: null, mine: null, calls: [], phones: { ade: '0801 234 5678' }, fail: false }); });
afterEach(cleanup);

describe('the roll call banner', () => {
  const ade = STAFF[1];
  it('is not there unless one is on', () => { wrap(<RollCallBanner me={ade} />); expect(screen.queryByLabelText('Roll call')).toBeNull(); });
  it('one tap says I’m safe', async () => {
    Object.assign(h, { live, mine: { in: true } }); wrap(<RollCallBanner me={ade} />);
    await userEvent.click(screen.getByRole('button', { name: 'I’m safe' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'rollcall.answer', id: 'r1', status: 'safe' });
    expect(screen.queryByText('See the list')).toBeNull();
  });
  it('says so when the answer didn’t send', async () => {
    Object.assign(h, { live, mine: { in: true }, fail: true }); wrap(<RollCallBanner me={ade} />);
    await userEvent.click(screen.getByRole('button', { name: 'I’m safe' }));
    expect(await screen.findByText(/It didn’t send. Tell the person with the list/)).toBeTruthy(); expect(screen.queryByText('You’re marked safe')).toBeNull();
  });
  it('someone not on the list is asked only if they’re in the building', () => {
    h.live = live; wrap(<RollCallBanner me={ade} />);
    expect(screen.getByText(/Answer only if you’re in the building/)).toBeTruthy(); expect(screen.queryByRole('button', { name: /not in the building/ })).toBeNull();
  });
  it('a practice says it is one', () => { Object.assign(h, { live: { ...live, drill: true }, mine: { in: true } }); wrap(<RollCallBanner me={ade} />); expect(screen.getByText('Roll call, practice')).toBeTruthy(); });
});

describe('the roll call page', () => {
  const call = { ...live, people: { grace: { in: true, status: 'safe', at: T }, ade: { in: true }, uche: { in: false } } };
  it('shows who hasn’t answered, with a number to call, and marks them safe', async () => {
    Object.assign(h, { live, calls: [call] }); wrap(<RollCallPage />);
    expect(screen.getByRole('status').textContent).toMatch(/1 of 2accounted for. 1 person hasn’t answered/);
    expect(screen.getByRole('link', { name: 'Call 0801 234 5678' }).getAttribute('href')).toBe('tel:08012345678');
    expect(screen.getByText('Due in, not clocked in')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mark safe Ade X' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'rollcall.mark', id: 'r1', uid: 'ade', status: 'safe' });
  });
  it('says before one starts who couldn’t be called', () => {
    wrap(<RollCallPage />); expect(screen.getByText('2 people have no phone number in ACED')).toBeTruthy(); expect(screen.getByText(/Grace X, Uche X\./)).toBeTruthy();
  });
  it('asks before ending while someone hasn’t answered', async () => {
    Object.assign(h, { live, calls: [call] }); wrap(<RollCallPage />);
    await userEvent.click(screen.getByRole('button', { name: 'End roll call' }));
    expect(h.call).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End it anyway' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'rollcall.end', id: 'r1' });
  });
  it('executives watch but don’t run it; staff never open it', () => {
    Object.assign(h, { me: 'kemi', live, calls: [call] }); const r = wrap(<RollCallPage />);
    expect(screen.getByText('No answer yet')).toBeTruthy(); expect(screen.queryByRole('button')).toBeNull(); r.unmount();
    h.me = 'ade'; wrap(<RollCallPage />); expect(screen.queryByText('Roll call')).toBeNull();
  });
});
