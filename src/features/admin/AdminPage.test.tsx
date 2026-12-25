import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AttendanceSettings, Employee, RoleSet } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({ me: 'ife', known: true, settings: {} as unknown, checked: {} as Record<string, number> }));
const person = (uid: string, firstName: string, roles: RoleSet = { employee: true }, reportingManager?: string, more: Partial<Employee> = {}) => ({ uid, firstName, lastName: 'X', email: `${uid}@acedconsulting.com`, department: 'Delivery', position: 'Consultant', roles, reportingManager, ...more }) as Employee;
const STAFF = [
  person('ife', 'Ife', { employee: true, admin: true }, 'dayo'), person('grace', 'Grace', { employee: true, hr: true, admin: true }, 'dayo'), person('dayo', 'Dayo', { executive: true }),
  person('bola', 'Bola', { employee: true, manager: true }, 'dayo'), person('ade', 'Ade', { employee: true }, 'bola'), person('tobi', 'Tobi', { employee: true }, 'bola'), person('uche', 'Uche'),
  person('zara', 'Zara', { employee: true }, 'bola', { archived: true, archivedAt: Date.parse('2026-12-01T10:00:00Z') }),
];
const TYPES = [{ id: 'annual', name: 'Annual', days: 20, appliesTo: 'all' }, { id: 'sick', name: 'Sick', days: 10, appliesTo: 'all' }];
const NONE = {}; const CLIENTS = ['Shell'];
const COVER = { tobi: { hr: { until: Date.parse('2099-01-08T22:59:59Z') } } };

vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: STAFF.find((s) => s.uid === h.me) }) }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/services/hooks', () => ({
  useStaff: () => ({ staff: STAFF, loading: false }), useRoleGrants: () => COVER, useAccessChecked: () => h.checked, useLeaveTypes: () => TYPES, useLeaveEntitlements: () => NONE, useClients: () => CLIENTS,
  useSettingsState: () => ({ settings: h.settings, known: h.known }),
  useAudit: () => ({ loading: false, failed: false, entries: [
    { id: '1', actor: 'ife', action: 'employee.archived', at: 1, detail: { uid: 'zara', team: ['ade'], managerUid: 'bola' } }, { id: '2', actor: 'ade', action: 'clock.in', at: 2, detail: {} },
    { id: '3', actor: 'ife', action: 'roles.set', at: 3, detail: { uid: 'bola', roles: { employee: true, manager: true } } }, { id: '4', actor: 'ade', action: 'leave.applied', at: 4, detail: { uid: 'ade' } },
  ] }),
}));
vi.mock('@/services/db', () => ({
  listInvites: vi.fn(async () => [{ id: 'i1', firstName: 'Nneka', lastName: 'Uba', email: 'n@acedconsulting.com', expiresAt: 1 }]), createInvite: vi.fn(async () => ({})), cancelInvite: vi.fn(async () => ({})), resendInvite: vi.fn(async () => ({ link: 'https://x.test/join' })), importPeople: vi.fn(async () => []),
  saveProfile: vi.fn(async () => {}), setRoles: vi.fn(async () => {}), saveLeaveEntitlements: vi.fn(async () => {}), setArchived: vi.fn(async () => {}), grantHrCover: vi.fn(async () => {}), revokeHrCover: vi.fn(async () => {}), saveSettings: vi.fn(async () => ({})),
}));

import * as db from '@/services/db';
import { ToastProvider } from '@/ui/components';
import { AdminPage } from './AdminPage';
import { parsePeople } from './importRows';

const show = (path = '/directory') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><AdminPage /></ToastProvider></MemoryRouter>);
const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name} X`) });
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { Object.assign(h, { me: 'ife', known: true, settings: { ...DEFAULT_SETTINGS } as AttendanceSettings, checked: {} }); vi.clearAllMocks(); });
afterEach(cleanup);

describe('People', () => {
  it('shows access, cover and missing managers, and filters', async () => {
    show();
    expect(row('Bola').textContent).toContain('Manages 2');
    expect(row('Tobi').textContent).toContain('HR cover to');
    // One banner instead of a warning on every row; the row says it only in the No manager list.
    expect(row('Uche').textContent).not.toContain('No line manager');
    expect(screen.getByText(/1 person has no line manager/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Zara/ })).toBeNull();
    await click('Assign');
    expect(row('Uche').textContent).toContain('No line manager yet');
    expect(screen.queryByText(/1 person has no line manager/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Ade X/ })).toBeNull();
    await click('Archived 1'); await userEvent.click(row('Zara')); await click('Restore');
    expect(db.setArchived).toHaveBeenCalledWith('zara', false);
  });

  it('says what will change and saves only that', async () => {
    show(); await userEvent.click(row('Ade'));
    const boss = screen.getByLabelText(/^Reports to/);
    expect(within(boss).queryByRole('option', { name: 'Ife X' })).toBeNull();
    expect(within(boss).queryByRole('option', { name: 'Ade X' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', true);
    await userEvent.selectOptions(boss, 'dayo'); await userEvent.click(screen.getByRole('checkbox', { name: /^HR/ }));
    expect(screen.getByText(/gains HR, reports to Dayo X\./)).toBeTruthy();
    await click('Save changes');
    await waitFor(() => expect(db.setRoles).toHaveBeenCalledWith('ade', { employee: true, hr: true }));
    expect(db.saveProfile).toHaveBeenCalledWith('ade', { reportingManager: 'dayo' });
    expect(db.saveProfile).toHaveBeenCalledTimes(1); expect(db.saveLeaveEntitlements).not.toHaveBeenCalled();
  });

  it('leaves out anyone below the person, and locks the admin’s own access', async () => {
    show(); await userEvent.click(row('Bola'));
    expect(within(screen.getByLabelText(/^Reports to/)).queryByRole('option', { name: 'Ade X' })).toBeNull();
    await userEvent.click(row('Ife'));
    expect(screen.getByRole('checkbox', { name: /can’t remove your own admin/ })).toHaveProperty('disabled', true);
    expect(screen.getByRole('checkbox', { name: /^HR/ })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: /^Archive/ })).toHaveProperty('textContent', 'Archived 1');
  });

  it('asks who takes the team before archiving a manager', async () => {
    show(); await userEvent.click(row('Bola')); await click('Archive Bola');
    const heir = screen.getByLabelText(/2 people report to Bola/);
    expect(heir).toHaveProperty('value', 'dayo');
    await userEvent.selectOptions(heir, 'grace'); await click('Archive');
    expect(db.setArchived).toHaveBeenCalledWith('bola', true, 'grace');
  });

  it('invites with a company address, and shows the link when the email fails', async () => {
    show(); await click('Invite someone');
    await userEvent.type(screen.getByLabelText('First name'), 'Aisha'); await userEvent.type(screen.getByLabelText('Last name'), 'Lawan'); await userEvent.type(screen.getByLabelText('Work email'), 'aisha@gmail.com');
    await click('Send invitation');
    expect(screen.getByText('Use an @acedconsulting.com address.')).toBeTruthy(); expect(db.createInvite).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('Work email')); await userEvent.type(screen.getByLabelText('Work email'), 'aisha@acedconsulting.com'); await click('Send invitation');
    expect(db.createInvite).toHaveBeenCalledWith(expect.objectContaining({ email: 'aisha@acedconsulting.com' }));
    await click(/^Send again/);
    expect(await screen.findByDisplayValue('https://x.test/join')).toBeTruthy();
  });

  it('reads typed lines and CSV files', () => {
    expect(parsePeople('Aisha, Lawan, A@acedconsulting.com\n\n,,\n')).toEqual([expect.objectContaining({ firstName: 'Aisha', lastName: 'Lawan', email: 'a@acedconsulting.com' })]);
    expect(parsePeople('\uFEFFEmail,First Name,Last Name,Department,Gender\r\nb@x.com,Ben,"Obi, Jr",IT,F')).toEqual([{ firstName: 'Ben', lastName: 'Obi, Jr', email: 'b@x.com', department: 'IT', position: '', gender: 'female' }]);
  });

  it('shows others a list they can’t change', () => {
    h.me = 'bola'; show();
    expect(screen.getByText('Ade X')).toBeTruthy(); expect(screen.queryByText('Grace X')).toBeNull(); expect(screen.queryByText('Zara X')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull(); expect(screen.queryByRole('tab')).toBeNull();
  });
});

describe('Access', () => {
  it('gives HR cover to the end of the last day in Lagos', async () => {
    show('/directory?tab=access');
    const who = screen.getByLabelText('Person');
    for (const n of ['Ife X', 'Grace X', 'Dayo X', 'Tobi X']) expect(within(who).queryByRole('option', { name: n })).toBeNull();
    await userEvent.selectOptions(who, 'ade'); fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2027-06-01' } }); await click('Give cover');
    expect(db.grantHrCover).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2027-01-08' } }); await click('Give cover');
    expect(db.grantHrCover).toHaveBeenCalledWith('ade', Date.parse('2027-01-08T22:59:59Z'));
  });
  it('removes admin in the launch check', async () => {
    show('/directory?tab=access');
    expect(screen.getByText('2 to check')).toBeTruthy();
    await click(/Remove admin from Grace/);
    await waitFor(() => expect(db.saveSettings).toHaveBeenCalledWith({ action: 'accessChecked', uid: 'grace' }));
    expect(db.setRoles).toHaveBeenCalledWith('grace', { employee: true, hr: true, admin: false });
  });
});

describe('Settings', () => {
  it('starts a new week on a chosen date', async () => {
    show('/directory?tab=settings');
    await userEvent.selectOptions(screen.getByLabelText('Friday'), 'off');
    expect(screen.getByLabelText('Start using this from')).toHaveProperty('value', '2026-12-28');
    await click('Save');
    expect(db.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ action: 'schedule', from: '2026-12-28' }));
    const { rules } = vi.mocked(db.saveSettings).mock.calls[0][0] as unknown as { rules: { onsiteDays: number[]; wfhDays: number[] } };
    expect([...rules.onsiteDays, ...rules.wfhDays]).not.toContain(5);
  });
  it('shows a waiting change and lets it be cancelled', async () => {
    h.settings = { ...DEFAULT_SETTINGS, versions: [{ from: '2027-01-04', workStart: '08:00', workEnd: '16:00', lateThreshold: '08:30', onsiteDays: [1], wfhDays: [] }] };
    show('/directory?tab=settings');
    expect(screen.getByText(/08:00 to 16:00/)).toBeTruthy();
    await click('Cancel the change');
    expect(db.saveSettings).toHaveBeenCalledWith({ action: 'cancelSchedule' });
  });
  it('waits for the real settings before anything can be edited', () => { h.known = false; show('/directory?tab=settings'); expect(screen.queryByLabelText('Friday')).toBeNull(); });
  it('saves leave days when the box is left, once', async () => {
    show('/directory?tab=settings');
    const box = screen.getByLabelText('Sick, days a year'); await userEvent.clear(box); await userEvent.type(box, '12{Enter}');
    expect(db.saveSettings).toHaveBeenCalledTimes(1);
    expect(db.saveSettings).toHaveBeenCalledWith({ action: 'saveLeaveType', type: expect.objectContaining({ id: 'sick', days: 12 }) });
  });
});

describe('Activity', () => {
  it('writes plain sentences, leaves clock-ins out, and filters', async () => {
    show('/directory?tab=activity');
    expect(screen.getByText(/archived Zara X and moved 1 person to Bola X/)).toBeTruthy();
    expect(screen.getByText(/set access to Team views for Bola X/)).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    await click('Requests');
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual([expect.stringMatching(/Ade X asked for leave$/)]);
  });
});
