import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AttendanceRecord, Employee, RoleSet } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({ items: [] as unknown[], decide: vi.fn(async () => {}), nudge: vi.fn(async (uids: string[]) => ({ nudged: uids, already: [], skipped: [] })), download: vi.fn(async () => 'December 2026.csv') }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/data/useNowMinute', () => ({ useNowMinute: () => 570 })); // 9:30 am, past the late line
vi.mock('@/services/hooks', () => ({ useSettings: () => DEFAULT_SETTINGS, useAllLeaves: () => ({ leaves: [], loading: false }), useTodayFor: () => ({ map: TODAY, loading: false }) }));
vi.mock('@/features/team/useApprovals', () => ({ useApprovals: () => ({ items: h.items }), decide: h.decide }));
vi.mock('@/services/db', () => ({ nudgePeople: h.nudge }));
vi.mock('@/features/reports/download', () => ({ downloadReport: h.download }));

import { Commands } from './Commands';

const person = (uid: string, firstName: string, roles: RoleSet = { employee: true }, reportingManager?: string) => ({ uid, firstName, lastName: 'X', roles, reportingManager }) as Employee;
const STAFF = [person('grace', 'Grace', { employee: true, hr: true }), person('ife', 'Ife', { employee: true, admin: true }), person('bola', 'Bola', { employee: true, manager: true }), person('ade', 'Ade', {}, 'bola'), person('uche', 'Uche', {}, 'bola')];
const TODAY: Record<string, AttendanceRecord> = { grace: { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' }, ife: { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' }, bola: { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' } };
const leave = (uid: string, key: string) => ({ kind: 'leave', key, uid, at: '1', final: true, req: { id: key, uid, type: 'Annual', startDate: '2026-12-28', endDate: '2026-12-29', days: 2, status: 'manager_approved' } });

const Where = () => <output>{useLocation().pathname}{useLocation().search}</output>;
const open = (uid: string) => {
  const onClose = vi.fn();
  render(<MemoryRouter><Routes><Route path="*" element={<><Commands me={STAFF.find((s) => s.uid === uid)!} staff={STAFF} onClose={onClose} /><Where /></>} /></Routes></MemoryRouter>);
  return onClose;
};
const options = () => screen.getAllByRole('option').map((o) => o.textContent);

beforeEach(() => { h.items = [leave('ade', 'l1'), leave('uche', 'l2')]; vi.clearAllMocks(); });
afterEach(cleanup);

describe('Command bar', () => {
  it('HR gets approvals, nudges, export and HR places; names only once typing', async () => {
    open('grace');
    expect(options()).toEqual(['Approve everything waiting2 to review', 'Approve Ade: 28 to 29 Dec, 2 days', 'Approve Uche: 28 to 29 Dec, 2 days', 'Nudge everyone not in2 people', 'Export December attendance', 'Post a notice', 'Start a roll call', 'Overview', 'Approvals', 'Watchlist', 'Appraisals', 'Reports']);
    await userEvent.type(screen.getByRole('combobox'), 'bola team');
    expect(options()).toEqual(['Ade XBola’s team', 'Uche XBola’s team']);
  });
  it('admin gets people, access and settings, and no approvals or nudges', async () => {
    open('ife');
    expect(options()).toEqual(['Post a notice', 'Start a roll call', 'Invite someone', 'Give temporary HR cover', 'Add a public holiday', 'People', 'Access', 'Settings', 'Activity']);
    await userEvent.type(screen.getByRole('combobox'), 'ade{Enter}');
    expect(screen.getByRole('status').textContent).toBe('/directory?tab=people&person=ade');
  });
  it('approving everything shows the list first', async () => {
    const onClose = open('grace');
    await userEvent.type(screen.getByRole('combobox'), 'approve every{Enter}');
    const sheet = within(screen.getByRole('dialog', { name: 'Approve these 2?' }));
    expect(sheet.getByText('Ade')).toBeTruthy();
    await userEvent.click(sheet.getByRole('button', { name: 'Approve all' }));
    expect(h.decide).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalled();
  });
  it('nudging everyone not in names them first, and Back returns to the bar', async () => {
    open('grace');
    await userEvent.type(screen.getByRole('combobox'), 'nudge{Enter}');
    const sheet = within(screen.getByRole('dialog', { name: 'Nudge these 2 people?' }));
    await userEvent.click(sheet.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('combobox')).toBeTruthy();
    await userEvent.type(screen.getByRole('combobox'), 'nudge{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Send nudge' }));
    expect(h.nudge).toHaveBeenCalledWith(['ade', 'uche']);
  });
  it('HR opening a person sees today, with a nudge when they are not in', async () => {
    open('grace');
    await userEvent.type(screen.getByRole('combobox'), 'uche');
    expect(options()).toEqual(['Approve Uche: 28 to 29 Dec, 2 days', 'Uche XBola’s team']);
    await userEvent.click(screen.getByRole('option', { name: /^Uche X/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Uche X' }));
    expect(sheet.getByText('Not in yet')).toBeTruthy();
    await userEvent.click(sheet.getByRole('button', { name: 'Nudge' }));
    expect(h.nudge).toHaveBeenCalledWith(['uche']);
  });
});
