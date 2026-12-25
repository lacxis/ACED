import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AttendanceRecord, Employee, LeaveRequest, RoleSet } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({ dismissed: {} as Record<string, unknown>, me: 'grace', leaves: [] as unknown[], appraisals: [] as unknown[], range: { data: {} as Record<string, unknown>, loading: false, failed: false } }));
const person = (uid: string, firstName: string, roles: RoleSet = { employee: true }, reportingManager?: string) => ({ uid, firstName, lastName: 'X', roles, reportingManager }) as Employee;
const STAFF = [
  person('grace', 'Grace', { employee: true, hr: true }), person('dayo', 'Dayo', { executive: true }), person('ife', 'Ife', { employee: true, admin: true }),
  person('bola', 'Bola', { employee: true, manager: true }), person('ade', 'Ade', { employee: true }, 'bola'), person('tobi', 'Tobi', { employee: true }, 'bola'),
];
const SETTINGS = { ...DEFAULT_SETTINGS }; const NONE = {}; const EMPTY: never[] = [];
const rec = (p: Partial<AttendanceRecord>) => ({ clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self', ...p }) as AttendanceRecord;
const TODAY = { bola: rec({}), ade: rec({ clockIn: '09:05' }), ife: rec({ clockIn: null, declared: true, workLocation: 'home', createdAt: '2026-12-21T07:10:00Z' }) };

vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
// The once-a-day count-up would show numbers on their way up; these tests read the final figures.
vi.mock('@/ui/motion', async (orig) => ({ ...(await orig<typeof import('@/ui/motion')>()), onceToday: () => false }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: STAFF.find((s) => s.uid === h.me) }) }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/data/useNowMinute', () => ({ useNowMinute: () => 570 }));
vi.mock('@/services/hooks', () => ({
  useStaff: () => ({ staff: STAFF, loading: false }), useSettings: () => SETTINGS, useTodayFor: () => ({ map: TODAY, loading: false }),
  useAllLeaves: (on: boolean) => ({ leaves: on ? h.leaves : EMPTY, loading: false }), useLeavesFor: () => ({ leaves: EMPTY, loading: false }),
  useAllEarlyOut: () => EMPTY, useEarlyOutFor: () => EMPTY, useAllCorrections: () => ({ corrections: EMPTY, loading: false }),
  useLeaveTypes: () => EMPTY, useLeaveEntitlements: () => NONE, useLeaveReason: () => ({ reason: '', declined: '' }),
  useAllAppraisals: () => ({ appraisals: h.appraisals, loading: false }), useRangeRecords: () => h.range, useWatchDismissed: () => h.dismissed,
}));
vi.mock('@/services/db', () => ({ decideLeave: vi.fn(async () => {}), decideEarlyOut: vi.fn(async () => {}), decideCorrection: vi.fn(async () => {}), dismissWatch: vi.fn(async () => ({})) }));

import { OverviewPage } from './OverviewPage';
import { UNDO } from '@/features/team/Approvals';
import { decideLeave, dismissWatch } from '@/services/db';

const leave = (p: Partial<LeaveRequest>): LeaveRequest => ({ id: 'l1', uid: 'tobi', type: 'Annual', startDate: '2026-12-29', endDate: '2026-12-30', days: 2, status: 'manager_approved', managerApprovedBy: 'Bola X', createdAt: '2026-12-18', ...p });
const show = () => render(<MemoryRouter><OverviewPage /></MemoryRouter>);

beforeEach(() => {
  Object.assign(h, { dismissed: {}, me: 'grace', leaves: [], appraisals: [], range: { data: {}, loading: false, failed: false } });
  vi.clearAllMocks();
  UNDO.ms = 0;
});
afterEach(cleanup);

describe('Overview', () => {
  it('HR sees tiles and everyone at their arrival time', () => {
    show();
    const dial = screen.getByRole('img', { name: /^3 of 5 people are in/ });
    expect([...dial.querySelectorAll('title')].map((t) => t.textContent)).toEqual(['Bola, in, 8:00 am', 'Ife, home, 8:10 am', 'Ade, late, 9:05 am', 'Grace, not in', 'Tobi, not in']);
    expect(screen.getByText('3/5', { selector: '.ui-stat__value' })).toBeTruthy();
  });

  it('counts the floor without executives, and says it in words', () => {
    h.me = 'dayo';
    show();
    expect(screen.getByRole('img', { name: '3 of 5 people are in' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '3 people are in. 2 aren’t yet.' })).toBeTruthy();
    for (const t of ['On time 1', 'Late 1', 'Home or client 1', 'Not in yet 2', 'On leave 0']) expect(screen.getByText(t)).toBeTruthy();
  });

  it('HR gives the final yes from the list', async () => {
    h.leaves = [leave({}), leave({ id: 'l2', uid: 'ade', status: 'pending' })];
    show();
    const card = within(screen.getByRole('heading', { name: 'Final sign-off' }).closest('section')!);
    const row = within(card.getByText('Tobi X').closest('li')!);
    expect(row.getByText(/Bola X said yes/)).toBeTruthy();
    expect(card.queryByText('Ade X')).toBeNull(); // still with the line manager
    await userEvent.click(row.getByRole('button', { name: 'Approve Tobi' }));
    await waitFor(() => expect(decideLeave).toHaveBeenCalledWith('tobi', 'l1', true, ''));
    expect(screen.getByText(/Nothing waiting/)).toBeTruthy();
  });

  it('compares last week with the one before', () => {
    const week = (mon: number, clockIn: string) => Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`2026-12-${String(mon + i).padStart(2, '0')}`, rec({ clockIn, clockOut: '17:00' })]));
    h.range.data = { ade: { first: '2026-12-07', recs: { ...week(7, '08:00'), ...week(14, '09:00') } } };
    show();
    expect(screen.getByText('last week, 5 more')).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();
  });

  it('says so when past weeks could not be read, instead of showing zeros', () => {
    h.range.failed = true;
    show();
    expect(screen.getByText(/couldn’t load the past weeks/i)).toBeTruthy();
    expect(screen.queryByText('Late arrivals each week')).toBeNull();
  });

  it('HR’s watchlist says why each flag was raised; a dismissed flag goes, and is saved', async () => {
    h.range.data = { ade: { first: '2026-12-01', recs: { '2026-12-16': rec({ clockIn: '07:59', clockOut: '17:00', review: { reason: 'offline_unverified', at: 1 } }) } } };
    h.dismissed = { 'out-grace-2026-12-21': { at: 1 } };
    show();
    const card = within(screen.getByRole('heading', { name: 'Watchlist' }).closest('section')!);
    expect(card.getByText('Tobi X isn’t in and has no leave')).toBeTruthy(); // 9:30 am, past the late line
    expect(card.queryByText(/^Grace X isn’t in/)).toBeNull();
    expect(card.getByText('Ade X’s clock time couldn’t be confirmed')).toBeTruthy();
    await userEvent.click(card.getByRole('button', { name: 'Mark checked for Ade X’s clock time couldn’t be confirmed' }));
    expect(dismissWatch).toHaveBeenCalledWith('off-ade-2026-12-16');
    expect(card.queryByText('Ade X’s clock time couldn’t be confirmed')).toBeNull();
  });

  it('an executive looks but does not decide; admin sees no appraisals', () => {
    h.leaves = [leave({})];
    h.appraisals = [{ id: '2026-Q4', uid: 'ade', cycleName: 'Q4 2026', stage: 'employee' }];
    h.me = 'dayo';
    show();
    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.getByRole('heading', { name: /0 of 1 finished/ })).toBeTruthy();
    cleanup();
    h.me = 'ife';
    show();
    expect(screen.queryByRole('heading', { name: /finished/ })).toBeNull();
  });

  it('is closed to staff', () => {
    h.me = 'ade';
    show();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

describe('why a time needs checking', () => {
  const T = Date.parse('2026-12-21T07:00:00Z'); // 8:00 am Lagos
  it('says the reason and the times in plain words', async () => {
    const { whyCheck } = await import('./OverviewPage');
    const rec = { source: 'self', workLocation: 'office', clockIn: '08:00', clockOut: null } as const;
    expect(whyCheck({ ...rec, review: { reason: 'offline_late', at: 1 }, offlineIn: { tapAt: T, arrivedAt: T + 3_600_000, trusted: true } })).toBe('Tapped at 8:00 am, reached us at 9:00 am. The time was kept.');
    expect(whyCheck({ ...rec, review: { reason: 'offline_unverified', at: 1 }, offlineIn: { tapAt: T, arrivedAt: T + 600_000, trusted: false } })).toBe('The phone said 8:00 am, and had never synced. We used 8:10 am, when it reached us.');
    expect(whyCheck({ ...rec, review: { reason: 'offline_unverified', at: 1 } })).toMatch(/couldn’t be confirmed/);
  });
});
