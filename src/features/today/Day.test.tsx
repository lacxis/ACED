import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { CorrectionRequest, Employee } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({ where: undefined as unknown, notices: [] as unknown[], told: true, call: vi.fn() }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/services/day', () => ({ callDay: h.call, useWhereabouts: () => h.where, useNotices: () => h.notices, postedAt: (a: { at: number }) => a.at }));
vi.mock('@/services/db', () => ({ requestCorrection: vi.fn(async () => 'c9') }));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
import { requestCorrection } from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { ToastProvider } from '@/ui/components';
import { ForgotOut, LateLine, LateSheet, Notices, WhereCard } from './Day';

const me = { uid: 'ade', firstName: 'Ade', lastName: 'O', roles: { employee: true } } as Employee;
const show = (x: React.ReactNode) => render(<MemoryRouter><ToastProvider>{x}</ToastProvider></MemoryRouter>);
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
beforeEach(() => { vi.stubGlobal('localStorage', memory()); vi.clearAllMocks(); h.call.mockImplementation(async () => ({ told: h.told })); Object.assign(h, { told: true, notices: [], where: undefined }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('running late', () => {
  const sheet = () => show(<LateSheet open onClose={() => {}} who="Bola" nowMin={483} rules={DEFAULT_SETTINGS} />);
  it('one tap on a time tells the manager, with the note', async () => {
    sheet();
    await userEvent.type(screen.getByLabelText(/short note/), 'Traffic');
    await userEvent.click(screen.getByRole('button', { name: 'By 8:35 am' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'late.tell', eta: '08:35', note: 'Traffic' });
    expect(await screen.findByText('Sent to Bola.')).toBeTruthy();
  });
  it('never claims the manager was alerted when they weren’t', async () => {
    h.told = false; sheet();
    await userEvent.click(screen.getByRole('button', { name: 'Send, not sure when' }));
    expect(await screen.findByText(/We couldn’t alert Bola/)).toBeTruthy();
  });
  it('refuses a time already gone', async () => {
    sheet();
    fireEvent.change(screen.getByLabelText('Another time'), { target: { value: '07:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Send this time' }));
    expect(screen.getByRole('alert').textContent).toMatch(/between now and 5:00 pm/); expect(h.call).not.toHaveBeenCalled();
  });
  it('shows what was said, and can take it back', async () => {
    show(<LateLine late={{ at: 1, eta: '09:10' }} who="Bola" onOpen={() => {}} />);
    expect(screen.getByText(/in by about 9:10 am. Bola can see it/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Take it back' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'late.cancel' });
  });
});

describe('forgot to clock out', () => {
  const rec = (date: string, clockOut: string | null) => ({ date, rec: { clockIn: '08:00', clockOut, workLocation: 'office', source: 'self' } });
  const history = [rec('2026-12-15', '17:10'), rec('2026-12-16', '17:10'), rec('2026-12-17', '17:10'), rec('2026-12-18', '17:10'), rec('2026-12-21', null)] as never;
  const card = (corrections: CorrectionRequest[] | null = [], skip = '') => show(<ForgotOut me={me} today="2026-12-22" settings={DEFAULT_SETTINGS} history={history} corrections={corrections} skip={skip} />);
  it('one tap sends a time to HR to confirm', async () => {
    card();
    expect(screen.getByText(/didn’t clock out on Monday/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Yes, / }));
    expect(requestCorrection).toHaveBeenCalledWith('ade', expect.objectContaining({ date: '2026-12-21', clockOut: expect.stringMatching(/^17:/), status: 'pending' }));
    expect(notifyApprovers).toHaveBeenCalledWith('correction', 'ade', 'c9');
    expect(await screen.findByText('Sent to HR to confirm.')).toBeTruthy();
  });
  it('another time must be after they clocked in', async () => {
    card();
    await userEvent.click(screen.getByRole('button', { name: 'Another time' }));
    fireEvent.change(screen.getByLabelText('I left at'), { target: { value: '07:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Send to HR' }));
    expect(screen.getByRole('alert').textContent).toMatch(/after 8:00 am/); expect(requestCorrection).not.toHaveBeenCalled();
  });
  it('stays quiet while requests load, once asked, when put away, or when another message covers the day', async () => {
    for (const [c, skip] of [[null, ''], [[{ id: 'c1', date: '2026-12-21', status: 'pending' }], ''], [[], '2026-12-21']] as [never, string][]) { const r = card(c, skip); expect(screen.queryByText(/didn’t clock out/)).toBeNull(); r.unmount(); }
    const r = card(); await userEvent.click(screen.getByRole('button', { name: 'Leave it as it is' })); r.unmount();
    card(); expect(screen.queryByText(/didn’t clock out/)).toBeNull();
  });
});

describe('where everyone is, and notices', () => {
  it('shows places by first name, and no times', () => {
    h.where = { ade: 'office', tobi: 'home' };
    show(<WhereCard me={me} staff={[me, { ...me, uid: 'tobi', firstName: 'Tobi' }, { ...me, uid: 'uche', firstName: 'Uche' }]} today="2026-12-21" />);
    expect(screen.getByText('You')).toBeTruthy(); expect(screen.getByText('Tobi')).toBeTruthy(); expect(screen.queryByText(/Uche/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d:\d\d|late/i);
  });
  it('a notice shows for a week and stays away once put away', async () => {
    h.notices = [{ id: 'n1', title: 'Closed Friday', body: 'x', by: 'Grace', createdAt: '2026-12-21', at: Date.now() - 1000 }, { id: 'n2', title: 'Old', body: 'x', by: 'Grace', createdAt: '2026-12-01', at: Date.now() - 8 * 86_400_000 }];
    const r = show(<Notices uid="ade" />);
    expect(screen.queryByText('Old')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Put away Closed Friday' }));
    expect(screen.queryByText('Closed Friday')).toBeNull(); r.unmount();
    show(<Notices uid="ade" />); expect(screen.queryByText('Closed Friday')).toBeNull();
  });
});
