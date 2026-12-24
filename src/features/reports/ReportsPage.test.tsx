import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AttendanceRecord, Employee, RoleSet } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({ me: 'grace', range: { data: {} as Record<string, unknown>, loading: false, failed: false }, fixesOn: [] as boolean[] }));
const person = (uid: string, firstName: string, roles: RoleSet = { employee: true }, reportingManager?: string) => ({ uid, firstName, lastName: 'X', roles, reportingManager }) as Employee;
const STAFF = [
  person('grace', 'Grace', { employee: true, hr: true }), person('dayo', 'Dayo', { executive: true }), person('ife', 'Ife', { employee: true, admin: true }),
  person('bola', 'Bola', { employee: true, manager: true }), person('ade', 'Ade', { employee: true }, 'bola'), person('tobi', 'Tobi', { employee: true }, 'bola'),
];
const rec = (p: Partial<AttendanceRecord> = {}) => ({ clockIn: '08:00', clockOut: '17:00', workLocation: 'office', source: 'self', ...p }) as AttendanceRecord;
const SETTINGS = { ...DEFAULT_SETTINGS, holidays: [] }; const EMPTY: never[] = [];
const LEAVES = [
  { id: 'l1', uid: 'tobi', type: 'Sick', startDate: '2026-12-02', endDate: '2026-12-02', status: 'approved' }, { id: 'l2', uid: 'ade', type: 'Annual', startDate: '2026-12-04', endDate: '2026-12-04', status: 'pending' },
];
const FIXES = [{ id: 'c', uid: 'ade', date: '2026-12-03', status: 'pending' }];
// Wednesday 9 December: the 1st to the 8th have ended, six working days.
const DATA = {
  ade: { first: '2026-01-05', recs: { '2026-12-01': rec(), '2026-12-02': rec({ clockIn: '09:10' }), '2026-12-03': rec({ clockOut: null }), '2026-12-07': rec({ workLocation: 'home', declared: true, clockIn: null, clockOut: null }), '2026-12-08': rec() } },
  tobi: { first: '2026-12-01', recs: { '2026-12-01': rec({ review: { reason: 'offline_unverified', at: 1 } }), '2026-12-03': rec(), '2026-12-04': rec(), '2026-12-07': rec(), '2026-12-08': rec() } },
};
const TODAY = { ade: rec({ clockIn: '08:55', clockOut: null }) };

vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: STAFF.find((s) => s.uid === h.me) }) }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-09' }));
vi.mock('@/services/hooks', () => ({
  useStaff: () => ({ staff: STAFF, loading: false }), useSettings: () => SETTINGS, useRangeRecords: () => h.range, useTodayFor: () => ({ map: TODAY, loading: false }),
  useAllLeaves: (on: boolean) => ({ leaves: on ? LEAVES : EMPTY, loading: false }), useLeavesFor: (u: string[]) => ({ leaves: u.length ? LEAVES : EMPTY, loading: false }),
  useAllCorrections: (on: boolean) => { h.fixesOn.push(on); return { corrections: on ? FIXES : EMPTY, loading: false }; },
}));
vi.mock('@/services/db', () => ({ exportReport: vi.fn(async () => ({ name: 'x.csv', csv: 'a' })) }));

import { exportReport } from '@/services/db';
import { ToastProvider } from '@/ui/components';
import { ReportsPage } from './ReportsPage';

const show = (path = '/reports') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><ReportsPage /></ToastProvider></MemoryRouter>);
const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name} X`) });
const stat = (label: RegExp) => screen.getByText(label).closest('div')!.querySelector('dd')!.textContent;

beforeEach(() => { Object.assign(h, { me: 'grace', range: { data: DATA, loading: false, failed: false }, fixesOn: [] }); vi.clearAllMocks(); URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); });
afterEach(cleanup);

describe('Month', () => {
  it('adds up finished days; a missing clock-out still counts as worked', async () => {
    show();
    expect(screen.getByText(/6 working days so far, to Tue 8 Dec, 5 people/)).toBeTruthy();
    expect(stat(/^late arrivals/)).toBe('1'); expect(stat(/^unexplained absences/)).toBe('1'); expect(stat(/^leave days/)).toBe('1'); expect(stat(/^on time/)).toBe('90%');
    await userEvent.click(row('Ade'));
    expect(screen.getByText('5 of 6 days worked. Reports to Bola X.')).toBeTruthy();
    expect(screen.getByText('Late, in at 09:10')).toBeTruthy(); expect(screen.getByText('Time fix waiting for HR')).toBeTruthy(); expect(screen.getByText('Annual leave waiting for approval')).toBeTruthy();
  });
  it('orders by lateness, filters by team and exports the same people', async () => {
    show();
    await userEvent.selectOptions(screen.getByLabelText('Order'), 'late');
    expect(screen.getAllByRole('button', { name: / X/ })[0].textContent).toContain('Ade');
    await userEvent.selectOptions(screen.getByLabelText('Team'), 'bola');
    expect(screen.queryByRole('button', { name: /^Grace X/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(exportReport).toHaveBeenCalledWith({ kind: 'month', month: '2026-12', team: 'bola' }));
    expect(await screen.findByText('x.csv is in your downloads.')).toBeTruthy();
  });
  it('opens a day from the date row, and future days can’t be opened', async () => {
    show();
    expect(screen.getByRole('button', { name: 'Open Thu 10 Dec' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: 'Open Wed 2 Dec' }));
    expect(screen.getByRole('heading', { name: 'Wed 2 Dec' })).toBeTruthy();
  });
  it('a failed read says so instead of showing zeros', () => { h.range = { data: {}, loading: false, failed: true }; show(); expect(screen.getByRole('alert').textContent).toMatch(/couldn’t load/); expect(screen.queryByText(/late arrivals/)).toBeNull(); });
});

describe('Day', () => {
  it('today is live and nobody is absent yet', async () => {
    show('/reports?view=day');
    expect(screen.getByRole('heading', { name: 'Wed 9 Dec, live' })).toBeTruthy();
    expect(screen.getByText('1 in, 1 late, 0 on leave, 4 not in yet')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Late' }));
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(within(screen.getAllByRole('row')[1]).getByText('08:55')).toBeTruthy();
  });
  it('steps to the day before, shows an offline time to check, and exports the day', async () => {
    show('/reports?view=day&day=2026-12-02');
    await userEvent.click(screen.getByRole('button', { name: 'Day before' }));
    expect(screen.getByRole('heading', { name: 'Tue 1 Dec' })).toBeTruthy(); expect(screen.getByText('Offline time to check')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Day before' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: 'Export this day' }));
    expect(exportReport).toHaveBeenCalledWith({ kind: 'day', date: '2026-12-01', team: undefined });
  });
});

describe('Who sees what', () => {
  it('a line manager sees their team only, with no team choice', async () => {
    h.me = 'bola'; show();
    expect(screen.getByRole('heading', { name: 'Your team' })).toBeTruthy(); expect(screen.queryByLabelText('Team')).toBeNull();
    expect(screen.getAllByRole('button', { name: / X/ })).toHaveLength(2);
    await userEvent.click(row('Ade')); expect(h.fixesOn).not.toContain(true);
  });
  it('staff with no team are sent away', () => { h.me = 'ade'; show(); expect(screen.queryByRole('heading')).toBeNull(); });
});
