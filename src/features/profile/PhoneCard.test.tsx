import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Employee } from '@/types';

const h = vi.hoisted(() => ({ saved: null as string | null, call: vi.fn() }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/services/day', () => ({ callDay: h.call, useMyPhone: () => h.saved }));
import { ToastProvider } from '@/ui/components';
import { PhoneCard } from './PhoneCard';

const me = { uid: 'ade', firstName: 'Ade', lastName: 'O', roles: { employee: true } } as Employee;
beforeEach(() => { h.saved = null; h.call.mockReset().mockResolvedValue({}); render(<ToastProvider><PhoneCard me={me} /></ToastProvider>); });
afterEach(cleanup);

it('saves a number', async () => {
  await userEvent.type(screen.getByLabelText('Your phone number'), '0801 234 5678{Enter}');
  expect(h.call).toHaveBeenCalledWith({ action: 'phone.save', phone: '0801 234 5678' });
});
it('says so when it isn’t one', async () => {
  await userEvent.type(screen.getByLabelText('Your phone number'), 'call me{Enter}');
  expect(screen.getByRole('alert').textContent).toMatch(/doesn’t look like a phone number/); expect(h.call).not.toHaveBeenCalled();
});
