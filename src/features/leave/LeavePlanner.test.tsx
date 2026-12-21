import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Employee, LeaveRequest } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import { DEFAULT_LEAVE_TYPES } from '@/domain/leave';
import { ServerError } from '@/services/api';

const h = vi.hoisted(() => ({ leaves: [] as unknown[], away: {} as Record<string, Record<string, true>>, conn: 'online' }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/data/connection', () => ({ useConnection: () => h.conn }));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
vi.mock('@/services/hooks', () => ({
  useSettings: () => SETTINGS, useMyLeaves: () => ({ leaves: h.leaves, loading: false }), useLeaveTypes: () => DEFAULT_LEAVE_TYPES,
  useLeaveEntitlements: () => NONE, useLeaveReason: () => WHY, useTeamAway: () => h.away,
}));
vi.mock('@/services/db', () => ({ applyLeave: vi.fn(async () => 'new1'), cancelLeave: vi.fn(async () => {}) }));
const NONE = {}; const WHY = { reason: '', declined: 'Year end cover' };
const SETTINGS = { ...DEFAULT_SETTINGS };

import { LeavePlanner } from './LeavePlanner';
import { applyLeave, cancelLeave } from '@/services/db';
import { notifyApprovers } from '@/services/notify';

const person = (uid: string, firstName: string, reportingManager?: string) => ({ uid, firstName, lastName: 'X', roles: { employee: true }, reportingManager }) as Employee;
const me = person('ade', 'Ade', 'bola');
const staff = [me, person('bola', 'Bola'), person('tobi', 'Tobi', 'bola')];
const leave = (p: Partial<LeaveRequest>): LeaveRequest => ({ id: 'l1', uid: 'ade', type: 'Annual', startDate: '2026-12-23', endDate: '2026-12-24', days: 2, status: 'pending', createdAt: '2026-12-01', ...p });
const day = (name: RegExp) => screen.getByRole('button', { name });
const card = () => within(screen.getByRole('region', { name: 'Your request' }));

beforeEach(() => { h.leaves = []; h.away = {}; h.conn = 'online'; vi.clearAllMocks(); });
afterEach(cleanup);

describe('LeavePlanner', () => {
  it('two taps make a range, name who else is away, and send it to the line manager', async () => {
    h.away = { '2026-12-30': { tobi: true, ade: true } };
    render(<LeavePlanner me={me} staff={staff} />);
    await userEvent.click(day(/^Tuesday 29 December 2026/));
    await userEvent.click(day(/^Wednesday 30 December 2026, Tobi away/));
    expect(card().getByText('2 leave days')).toBeTruthy();
    expect(card().getByText(/Tobi is also away or asking to be on 30 Dec\. Bola will see this too/)).toBeTruthy();
    await userEvent.type(card().getByLabelText(/Reason/), ' Family trip ');
    await userEvent.click(card().getByRole('button', { name: 'Send to Bola' }));
    expect(applyLeave).toHaveBeenCalledWith('ade', expect.objectContaining({ type: 'Annual', startDate: '2026-12-29', endDate: '2026-12-30', days: 2, reason: 'Family trip' }));
    expect(notifyApprovers).toHaveBeenCalledWith('leave', 'ade', 'new1');
    expect(screen.queryByRole('region', { name: 'Your request' })).toBeNull();
  });

  it('a smart pick fills the request', async () => {
    render(<LeavePlanner me={me} staff={staff} />);
    await userEvent.click(screen.getByRole('button', { name: /^Longest break/ }));
    expect(card().getByRole('button', { name: 'Send to Bola' })).toBeTruthy();
  });

  it('holidays, weekends and days already asked for cannot be picked', async () => {
    h.leaves = [leave({})];
    render(<LeavePlanner me={me} staff={staff} />);
    for (const n of [/^Friday 25 December 2026, Christmas/, /^Saturday 19 December/, /^Wednesday 23 December 2026, your request, waiting/]) await userEvent.click(day(n));
    expect(screen.queryByRole('region', { name: 'Your request' })).toBeNull();
  });

  it('will not send more annual leave than is left, counting requests still waiting', async () => {
    h.leaves = [leave({ id: 'a', startDate: '2026-03-02', endDate: '2026-03-27', days: 19, status: 'approved' }), leave({ id: 'b', startDate: '2026-12-22', endDate: '2026-12-22', days: 1 })];
    render(<LeavePlanner me={me} staff={staff} />);
    await userEvent.click(day(/^Tuesday 29 December 2026/));
    expect(card().getByRole('alert').textContent).toMatch(/more annual leave than you have left/);
    expect((card().getByRole('button', { name: 'Send to Bola' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sick leave can go past the allowance: it is a warning, not a stop', async () => {
    h.leaves = [leave({ type: 'Sick', startDate: '2026-03-02', endDate: '2026-03-17', days: 12, status: 'approved' })];
    render(<LeavePlanner me={me} staff={staff} />);
    await userEvent.selectOptions(screen.getByLabelText('Kind of leave'), 'sick');
    await userEvent.click(day(/^Friday 18 December 2026/));
    expect(card().getByText(/already passed/)).toBeTruthy();
    expect(card().getByText(/You can still ask/)).toBeTruthy();
    expect((card().getByRole('button', { name: 'Send to Bola' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps the days and says why when the server refuses', async () => {
    vi.mocked(applyLeave).mockRejectedValueOnce(new ServerError('offline'));
    render(<LeavePlanner me={me} staff={staff} />);
    await userEvent.click(day(/^Tuesday 29 December 2026/));
    await userEvent.click(card().getByRole('button', { name: 'Send to Bola' }));
    expect(card().getByRole('alert').textContent).toBeTruthy();
    expect(card().getByText('1 leave day')).toBeTruthy();
  });

  it('a decline shows who said no and why', () => {
    h.leaves = [leave({ status: 'rejected', rejectedBy: 'Bola X' })];
    render(<LeavePlanner me={me} staff={staff} />);
    expect(screen.getByText('Declined by Bola')).toBeTruthy();
    expect(screen.getByText('“Year end cover”')).toBeTruthy();
  });

  it('withdrawing asks first', async () => {
    h.leaves = [leave({})];
    render(<LeavePlanner me={me} staff={staff} />);
    expect(screen.getByText('With Bola')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw 23 to 24 Dec' }));
    expect(cancelLeave).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));
    expect(cancelLeave).toHaveBeenCalledWith('ade', 'l1');
  });
});
