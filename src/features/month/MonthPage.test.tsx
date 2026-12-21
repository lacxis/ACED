import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import { DEFAULT_LEAVE_TYPES } from '@/domain/leave';

const h = vi.hoisted(() => ({ history: [] as unknown[], corrections: [] as unknown[] }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'ade', firstName: 'Ade', lastName: 'O', roles: { employee: true } } }) }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
vi.mock('@/services/hooks', () => ({
  useSettings: () => SETTINGS, useRecord: () => ({ rec: null, loading: false }), useHistory: () => ({ history: h.history, loading: false }),
  useMyLeaves: () => LEAVES, useMyCorrections: () => ({ corrections: h.corrections }), useLeaveTypes: () => DEFAULT_LEAVE_TYPES, useLeaveEntitlements: () => NONE,
}));
vi.mock('@/services/db', () => ({ requestCorrection: vi.fn(async () => 'c9'), cancelCorrection: vi.fn(async () => {}) }));
const SETTINGS = { ...DEFAULT_SETTINGS }; const NONE = {}; const LEAVES = { leaves: [], loading: false };

import { MonthPage } from './MonthPage';
import { requestCorrection } from '@/services/db';

const office = (clockIn: string, clockOut: string | null) => ({ clockIn, clockOut, workLocation: 'office', source: 'self' });
const show = (url = '/month') => render(<MemoryRouter initialEntries={[url]}><MonthPage /></MemoryRouter>);
beforeEach(() => {
  h.history = [{ date: '2026-12-17', rec: office('07:41', null) }, { date: '2026-12-15', rec: office('07:58', '17:02') }, { date: '2026-11-30', rec: office('08:00', '17:00') }];
  h.corrections = []; vi.clearAllMocks();
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
});
afterEach(cleanup);

describe('My month', () => {
  it('steps through the four cards', async () => {
    show();
    const story = within(screen.getByRole('region', { name: 'December in four cards' }));
    expect(story.getByText('Your December so far')).toBeTruthy();
    await userEvent.click(story.getByRole('button', { name: 'Next' }));
    expect(story.getByText('Not one late morning.')).toBeTruthy();
    await userEvent.click(story.getByRole('button', { name: 'Next' }));
    expect(story.getByText(/^am on Thursday,? 17 December/)).toBeTruthy();
    await userEvent.click(story.getByRole('button', { name: 'Next' }));
    expect(story.getByRole('button', { name: 'Plan it' })).toBeTruthy();
  });

  it('asks for a fix with only the time that changed', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: /Thu,? 17 Dec.*no clock-out/ }));
    const dlg = within(screen.getByRole('dialog'));
    await userEvent.click(dlg.getByRole('button', { name: 'Send to HR' }));
    expect(dlg.getByRole('alert').textContent).toMatch(/Change the clock-in or clock-out/);
    fireEvent.change(dlg.getByLabelText('Clock-out'), { target: { value: '17:10' } });
    await userEvent.type(dlg.getByLabelText('What happened'), 'Forgot');
    await userEvent.click(dlg.getByRole('button', { name: 'Send to HR' }));
    expect(requestCorrection).toHaveBeenCalledWith('ade', { date: '2026-12-17', clockOut: '17:10', reason: 'Forgot', status: 'pending', createdAt: '2026-12-21' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a day with nothing recorded also asks where the person worked', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: /Thu,? 10 Dec/ }));
    const dlg = within(screen.getByRole('dialog'));
    fireEvent.change(dlg.getByLabelText('Clock-in'), { target: { value: '08:00' } });
    await userEvent.selectOptions(dlg.getByLabelText('Where you worked'), 'client_site');
    await userEvent.type(dlg.getByLabelText('What happened'), 'At Dangote');
    await userEvent.click(dlg.getByRole('button', { name: 'Send to HR' }));
    expect(requestCorrection).toHaveBeenCalledWith('ade', expect.objectContaining({ clockIn: '08:00', workLocation: 'client_site' }));
  });

  it('opens ready to send for a clock that never reached the server, and clears it once sent', async () => {
    localStorage.setItem('aced-missed:ade', JSON.stringify({ action: 'out', deviceTime: 1 }));
    show('/month?fix=2026-12-17&out=17:04');
    const dlg = within(screen.getByRole('dialog'));
    expect((dlg.getByLabelText('Clock-out') as HTMLInputElement).value).toBe('17:04');
    await userEvent.click(dlg.getByRole('button', { name: 'Send to HR' }));
    expect(requestCorrection).toHaveBeenCalledWith('ade', expect.objectContaining({ date: '2026-12-17', clockOut: '17:04' }));
    expect(localStorage.getItem('aced-missed:ade')).toBeNull();
  });

  it('a day already with HR cannot be asked for twice', () => {
    h.corrections = [{ id: 'c1', uid: 'ade', date: '2026-12-17', clockOut: '17:00', reason: 'x', status: 'pending', createdAt: '2026-12-18' }];
    show();
    expect(screen.getByText('Time fix asked for, with HR')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /17 Dec.*with HR/ })).toBeNull();
  });
});
