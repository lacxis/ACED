import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { CorrectionRequest } from '@/types';

vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/services/db', () => ({ requestCorrection: vi.fn(async () => 'c1') }));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
import { FixSheet } from '@/features/month/FixSheet';
import { requestCorrection } from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { ToastProvider } from '@/ui/components';
import { CameInEarlier, ForgotDay } from './Day';

const T = '2026-12-21';
const show = (x: React.ReactNode) => render(<MemoryRouter><ToastProvider>{x}</ToastProvider></MemoryRouter>);
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${T}T09:00:00Z`) }); }); // 10:00 in Lagos
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('forgot to clock in', () => {
  const today = { date: T, clockIn: '', clockOut: '', reason: 'Forgot to clock in', missed: false, hasRecord: false, place: 'office' as const, onlyIn: true };
  it('today: the time goes to HR, who are told', async () => {
    show(<FixSheet draft={today} uid="ade" today={T} onClose={() => {}} />);
    expect(screen.queryByLabelText('Clock-out')).toBeNull();
    set('I came in at', '08:05'); await userEvent.click(screen.getByRole('button', { name: 'Send to HR' }));
    expect(requestCorrection).toHaveBeenCalledWith('ade', { date: T, clockIn: '08:05', workLocation: 'office', reason: 'Forgot to clock in', status: 'pending', createdAt: T });
    expect(notifyApprovers).toHaveBeenCalledWith('correction', 'ade', 'c1');
  });
  it('today: a time that hasn’t come yet is refused', async () => {
    show(<FixSheet draft={today} uid="ade" today={T} onClose={() => {}} />);
    set('I came in at', '11:00'); await userEvent.click(screen.getByRole('button', { name: 'Send to HR' }));
    expect(screen.getByRole('alert').textContent).toMatch(/hasn’t come yet/); expect(requestCorrection).not.toHaveBeenCalled();
  });
  it('says what was asked while HR decides, and doesn’t offer it twice', () => {
    show(<CameInEarlier clockIn="09:40" asked={{ clockIn: '08:05' } as CorrectionRequest} onOpen={() => {}} />);
    expect(screen.getByText(/You told HR you came in at 8:05 am/)).toBeTruthy(); expect(screen.queryByRole('button')).toBeNull();
  });
  it('a past day with nothing on it can be filled in', async () => {
    const open = vi.fn(); show(<ForgotDay uid="ade" date="2026-12-17" onOpen={open} />);
    expect(screen.getByText(/Nothing recorded on Thursday/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add my times' })); expect(open).toHaveBeenCalled();
  });
});
