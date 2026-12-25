import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AttendanceRecord, CorrectionRequest, EarlyOut, Employee, LeaveRequest, RoleSet } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import { DEFAULT_LEAVE_TYPES } from '@/domain/leave';
import { ServerError } from '@/services/api';

const h = vi.hoisted(() => ({ me: 'bola', leaves: [] as unknown[], early: [] as unknown[], fixes: [] as unknown[], recs: {} as Record<string, unknown> }));
const person = (uid: string, firstName: string, reportingManager: string | undefined, roles: RoleSet = { employee: true }) => ({ uid, firstName, lastName: 'X', roles, reportingManager }) as Employee;
const STAFF = [person('bola', 'Bola', undefined), person('grace', 'Grace', undefined, { employee: true, hr: true }), person('ade', 'Ade', 'bola'), person('tobi', 'Tobi', 'bola'), person('uche', 'Uche', 'bola')];
const SETTINGS = { ...DEFAULT_SETTINGS }; const NONE = {}; const WHY = { reason: 'Family trip', declined: '' };

vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: STAFF.find((s) => s.uid === h.me) }) }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/data/useNowMinute', () => ({ useNowMinute: () => 570 }));
vi.mock('@/services/hooks', () => ({
  useStaff: () => ({ staff: STAFF, loading: false }), useSettings: () => SETTINGS, useTodayFor: () => ({ map: h.recs, loading: false }),
  useAllLeaves: (on: boolean) => ({ leaves: on ? h.leaves : EMPTY, loading: false }), useLeavesFor: (u: string[]) => ({ leaves: u.length ? h.leaves : EMPTY, loading: false }),
  useAllEarlyOut: (on: boolean) => (on ? h.early : EMPTY), useEarlyOutFor: (u: string[]) => (u.length ? h.early : EMPTY),
  useAllCorrections: (on: boolean) => ({ corrections: on ? h.fixes : EMPTY, loading: false }),
  useLeaveTypes: () => DEFAULT_LEAVE_TYPES, useLeaveEntitlements: () => NONE, useLeaveReason: () => WHY,
}));
const EMPTY: never[] = [];
vi.mock('@/services/db', () => ({ decideLeave: vi.fn(async () => {}), decideEarlyOut: vi.fn(async () => {}), decideCorrection: vi.fn(async () => {}), nudgePeople: vi.fn(async (uids: string[]) => ({ nudged: uids, already: [], skipped: [] })) }));

import { TeamPage } from './TeamPage';
import { UNDO } from './Approvals';
import { ToastProvider } from '@/ui/components';
import { decideCorrection, decideEarlyOut, decideLeave, nudgePeople } from '@/services/db';

const leave = (p: Partial<LeaveRequest>): LeaveRequest => ({ id: 'l1', uid: 'tobi', type: 'Annual', startDate: '2026-12-29', endDate: '2026-12-30', days: 2, status: 'pending', createdAt: '2026-12-18', ...p });
const early: EarlyOut = { uid: 'ade', date: '2026-12-21', status: 'pending', reason: 'Clinic', requestedAt: '2026-12-21T08:00:00Z' };
const fix: CorrectionRequest = { id: 'c1', uid: 'uche', date: '2026-12-09', clockOut: '17:10', reason: 'Forgot', status: 'pending', createdAt: '2026-12-10' };
const show = (url = '/attendance') => render(<MemoryRouter initialEntries={[url]}><TeamPage /></MemoryRouter>);

beforeEach(() => {
  Object.assign(h, { me: 'bola', leaves: [], early: [], fixes: [], recs: { ade: { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' } as AttendanceRecord } });
  vi.clearAllMocks();
  UNDO.ms = 0;
});
afterEach(cleanup);

describe('Team today', () => {
  it('sums the team up in a sentence', () => {
    h.leaves = [leave({ status: 'approved', startDate: '2026-12-21', endDate: '2026-12-22' })];
    h.early = [early];
    show();
    expect(screen.getByText(/1 of 3 working\./)).toBeTruthy();
    expect(screen.getByText(/isn’t in and has no leave/).textContent).toContain('Uche');
    expect(screen.getByRole('button', { name: '1 request is waiting for you' })).toBeTruthy();
  });
  it('a nudge goes to someone not in, once', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Nudge Uche' }));
    expect(nudgePeople).toHaveBeenCalledWith(['uche']);
    expect(await screen.findByText('Nudged')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nudge Uche' })).toBeNull();
  });
});

describe('Approvals', () => {
  it('shows what the leave would do, and approving passes it to HR', async () => {
    h.leaves = [leave({}), leave({ id: 'l2', uid: 'ade', startDate: '2026-12-30', endDate: '2026-12-30', days: 1, status: 'approved' })];
    show('/attendance?view=approvals');
    const card = within(screen.getByRole('article'));
    for (const t of ['“Family trip”', '18 days left for 2026 after this', 'Ade also away then', /Fewest available: 1 of 3 on Wed,? 30 Dec/, 'HR gives the final yes after you']) expect(card.getByText(t)).toBeTruthy();
    await userEvent.click(card.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(decideLeave).toHaveBeenCalledWith('tobi', 'l1', true, ''));
    expect(screen.getByText('All clear')).toBeTruthy();
  });

  it('declining asks for an optional reason and sends it', async () => {
    h.early = [early];
    show('/attendance?view=approvals');
    await userEvent.click(within(screen.getByRole('article')).getByRole('button', { name: 'Decline' }));
    expect(decideEarlyOut).not.toHaveBeenCalled();
    const dlg = within(screen.getByRole('dialog', { name: 'Decline Ade’s request?' }));
    await userEvent.type(dlg.getByLabelText(/Why/), 'Client visit at 3');
    await userEvent.click(dlg.getByRole('button', { name: 'Decline' }));
    expect(decideEarlyOut).toHaveBeenCalledWith('ade', '2026-12-21', false, 'Client visit at 3');
  });

  it('an approval can be undone for a few seconds before it is sent', async () => {
    UNDO.ms = 60_000; // long enough that only Undo can end it
    h.leaves = [leave({})];
    render(<ToastProvider><MemoryRouter initialEntries={['/attendance?view=approvals']}><TeamPage /></MemoryRouter></ToastProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(decideLeave).not.toHaveBeenCalled();
    expect(await screen.findByRole('article')).toBeTruthy(); // back in the list
    UNDO.ms = 0;
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(decideLeave).toHaveBeenCalledWith('tobi', 'l1', true, ''), { timeout: 2000 });
  });

  it('puts the card back when the server refuses', async () => {
    vi.mocked(decideLeave).mockRejectedValueOnce(new ServerError('conflict'));
    h.leaves = [leave({})];
    show('/attendance?view=approvals');
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.getByRole('article')).toBeTruthy());
  });

  it('HR sees only what HR decides: leave a manager has passed, and time fixes', async () => {
    h.me = 'grace';
    h.leaves = [leave({}), leave({ id: 'l3', uid: 'ade', status: 'manager_approved', managerApprovedBy: 'Bola X' })];
    h.early = [early]; h.fixes = [fix];
    show('/attendance?view=approvals');
    expect(screen.getByText('2 waiting')).toBeTruthy();
    expect(screen.getByText('Bola X said yes')).toBeTruthy();
    expect(screen.getByText('Your approval is final')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show the next one' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(decideCorrection).toHaveBeenCalledWith('uche', 'c1', true, ''));
  });

  it('someone with no team is sent to their own month', () => {
    h.me = 'ade';
    show();
    expect(screen.queryByRole('heading', { name: 'Your team' })).toBeNull();
  });
});
