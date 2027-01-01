import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ roles: { employee: true } as object, call: vi.fn() }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'me', firstName: 'A', lastName: 'B', roles: h.roles } }) }));
vi.mock('@/features/team/useApprovals', () => ({ useApprovals: () => ({ items: [] }) }));
vi.mock('@/services/hooks', () => ({ useStaff: () => ({ staff: [] }), useMyLeaves: () => ({ leaves: [] }), useMyCorrections: () => ({ corrections: [] }) }));
vi.mock('@/services/day', () => ({ callDay: h.call, useNotices: () => [{ id: 'n1', title: 'Closed Friday', body: 'Work from home', by: 'Grace X', createdAt: '2026-12-21' }] }));
vi.mock('./PushCard', () => ({ PushCard: () => null }));
import { ToastProvider } from '@/ui/components';
import { NotificationsPage } from './NotificationsPage';

const show = (url = '/notifications') => render(<MemoryRouter initialEntries={[url]}><ToastProvider><NotificationsPage /></ToastProvider></MemoryRouter>);
beforeEach(() => { vi.clearAllMocks(); h.call.mockImplementation(async () => ({})); h.roles = { employee: true }; });
afterEach(cleanup);

describe('company notices', () => {
  it('everyone reads them; staff can’t post or remove, even with the link', () => {
    show('/notifications?post=1');
    expect(screen.getByText('Closed Friday')).toBeTruthy(); expect(screen.queryByRole('button')).toBeNull(); expect(screen.queryByLabelText('Title')).toBeNull();
  });
  it('HR posts one', async () => {
    h.roles = { employee: true, hr: true }; show();
    await userEvent.click(screen.getByRole('button', { name: 'Post a notice' }));
    await userEvent.click(screen.getByRole('button', { name: 'Post to everyone' }));
    expect(screen.getByRole('alert').textContent).toMatch(/title and a message/); expect(h.call).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Title'), 'Party'); await userEvent.type(screen.getByLabelText('Message'), 'At 3');
    await userEvent.click(screen.getByRole('button', { name: 'Post to everyone' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'notice.post', title: 'Party', body: 'At 3' });
  });
  it('asks before removing', async () => {
    h.roles = { employee: true, admin: true }; show();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Closed Friday' })); expect(h.call).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Remove for everyone' }));
    expect(h.call).toHaveBeenCalledWith({ action: 'notice.remove', id: 'n1' });
  });
});
