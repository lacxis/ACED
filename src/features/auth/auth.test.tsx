import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => {
  class AuthError extends Error { kind: string; constructor(kind: string, m = 'That email and password don’t match.') { super(m); this.kind = kind; } }
  class ServerError extends Error { code: string; constructor(c: string) { super(c); this.code = c; } }
  return { AuthError, ServerError, push: 'unavailable', turnOn: vi.fn(), status: 'signed_out', now: 540, signIn: vi.fn(), reset: vi.fn(), call: vi.fn() };
});
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/context/AuthContext', () => ({ AuthError: h.AuthError, useAuth: () => ({ status: h.status, user: h.status === 'ready' ? { firstName: 'Ada' } : null, signIn: h.signIn, resetPassword: h.reset }) }));
vi.mock('@/services/api', () => ({ callServer: h.call, ServerError: h.ServerError, reasonFor: (_e: unknown, f: string) => f }));
vi.mock('@/services/hooks', () => ({ useSettings: () => DEFAULT_SETTINGS }));
vi.mock('@/data/useToday', () => ({ useToday: () => '2026-12-21' }));
vi.mock('@/data/useNowMinute', () => ({ useNowMinute: () => h.now }));
vi.mock('@/data/push', () => ({ pushState: () => h.push, turnOnPush: h.turnOn }));

import { askToInstall, canAskToInstall, listenForInstall, phoneKind } from './install';
import { JoinPage } from './JoinPage';
import { LoginPage } from './LoginPage';

const Where = () => { const l = useLocation(); return <output>{l.pathname}{l.search}</output>; };
const join = (path = '/join?i=i1&t=tok') => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/join" element={<JoinPage />} /><Route path="*" element={<p>app</p>} /></Routes><Where /></MemoryRouter>);
const at = () => screen.getByRole('status', { hidden: true }).textContent;
const click = (n: string | RegExp) => userEvent.click(screen.getByRole('button', { name: n }));
const agent = (ua: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
const READY = { state: 'ready', firstName: 'Ada', lastName: 'Udeh', position: 'SAP consultant', email: 'ada@acedconsulting.com', manager: 'Bola Adeyemi', inviter: 'Ife' };

beforeEach(() => { h.status = 'signed_out'; h.now = 540; h.push = 'unavailable'; vi.resetAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('Sign in', () => {
  const fill = async () => { await userEvent.type(screen.getByLabelText('Work email'), 'a@acedconsulting.com'); await userEvent.type(screen.getByLabelText('Password'), 'pw'); };
  it('signs in, and Show reveals the password', async () => {
    render(<LoginPage />); await fill();
    expect(screen.getByRole('heading', { name: 'Good morning' })).toBeTruthy();
    await click('Show password'); expect(screen.getByLabelText('Password')).toHaveProperty('type', 'text');
    await click('Sign in'); expect(h.signIn).toHaveBeenCalledWith('a@acedconsulting.com', 'pw');
  });
  it('asks for what is missing before trying', async () => { render(<LoginPage />); await click('Sign in'); expect(screen.getAllByRole('alert')).toHaveLength(2); expect(h.signIn).not.toHaveBeenCalled(); });
  it('a wrong password is said at the password box', async () => {
    h.signIn.mockRejectedValue(new h.AuthError('wrong')); render(<LoginPage />); await fill(); await click('Sign in');
    expect(await screen.findByText('That email and password don’t match.')).toBeTruthy(); expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
  });
  it('no signal and a closed account each get their own answer', async () => {
    h.signIn.mockRejectedValueOnce(new h.AuthError('offline')).mockRejectedValueOnce(new h.AuthError('closed')); render(<LoginPage />); await fill(); await click('Sign in');
    expect(await screen.findByText('No internet connection')).toBeTruthy();
    await click('Try again'); expect(await screen.findByRole('heading', { name: 'This account is closed' })).toBeTruthy();
  });
  it('a reset keeps the email typed, never says if the account exists, and waits before sending again', async () => {
    render(<LoginPage />); await fill(); await click('Forgot your password?'); await click('Send the link');
    expect(h.reset).toHaveBeenCalledWith('a@acedconsulting.com');
    expect(await screen.findByText(/^If a@acedconsulting.com has an account/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Send it again in/ })).toHaveProperty('disabled', true);
  });
});

describe('Joining', () => {
  it('shows their details, wants 8 characters, and takes the secret out of the address', async () => {
    h.call.mockResolvedValueOnce(READY).mockResolvedValueOnce({ email: READY.email }); h.signIn.mockImplementation(async () => { h.status = 'ready'; });
    join(); expect(await screen.findByText('Ada Udeh, SAP consultant')).toBeTruthy(); expect(screen.getByText('Reports to Bola Adeyemi')).toBeTruthy();
    const box = screen.getByLabelText('New password');
    await userEvent.type(box, 'ada123'); await click('Create my account');
    expect(screen.getByRole('alert').textContent).toMatch(/Too short/); expect(h.call).toHaveBeenCalledTimes(1);
    await userEvent.type(box, ' lamp tuesday'); await click('Create my account');
    expect(h.call).toHaveBeenLastCalledWith('accept-invite', { id: 'i1', token: 'tok', password: 'ada123 lamp tuesday' }, { anonymous: true });
    // A computer goes straight to the last step.
    expect(await screen.findByRole('heading', { name: 'You’re all set, Ada' })).toBeTruthy(); expect(at()).toBe('/join?step=ready');
    await click('Go to Today'); expect(at()).toBe('/');
  });
  it('a phone is offered the Home Screen first', async () => {
    agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'); h.status = 'ready'; join('/join?step=phone');
    expect(screen.getByText(/sign in once more/)).toBeTruthy();
    await click('Android'); expect(screen.getByText(/three dots/)).toBeTruthy();
    await click('Not now'); expect(screen.getByRole('heading', { name: 'You’re all set, Ada' })).toBeTruthy();
  });
  it('where the device can take notifications, reminders come before the last step', async () => {
    h.push = 'off'; h.status = 'ready'; h.turnOn.mockResolvedValueOnce('blocked').mockResolvedValueOnce('on');
    join('/join?step=remind');
    expect(screen.getByText('Never on leave, holidays or days off.')).toBeTruthy();
    await click('Turn on reminders');
    expect(h.turnOn).toHaveBeenCalledWith(true);
    expect((await screen.findByRole('alert')).textContent).toMatch(/phone said no/);
    await click('Carry on'); expect(at()).toBe('/join?step=ready');
    cleanup(); join('/join?step=remind'); await click('Turn on reminders');
    await waitFor(() => expect(at()).toBe('/join?step=ready'));
  });
  it('the last step knows the next working day', () => {
    h.status = 'ready'; h.now = 1080; join('/join?step=ready'); // Monday 21 December, after work
    expect(screen.getByText('Tuesday 22 December')).toBeTruthy(); expect(screen.getByText('tomorrow, at the office')).toBeTruthy(); expect(screen.getByText('Wednesdays and Fridays are at home')).toBeTruthy();
  });
  it('an expired link can ask for a new one', async () => {
    h.call.mockResolvedValueOnce({ state: 'expired', inviter: 'Ife', asked: false }).mockResolvedValueOnce({ told: 'Ife' }); join();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask for a new link' }));
    expect(await screen.findByRole('heading', { name: 'We’ve told Ife' })).toBeTruthy();
    expect(h.call).toHaveBeenLastCalledWith('accept-invite', { action: 'ask', id: 'i1', token: 'tok' }, { anonymous: true });
  });
  it('a used link leads to sign in or a reset', async () => {
    h.call.mockResolvedValue({ state: 'used' }); join();
    await userEvent.click(await screen.findByRole('button', { name: 'I forgot my password' })); expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeTruthy();
  });
  it('a broken link says so without calling the server; no signal can be retried', async () => {
    join('/join'); expect(await screen.findByRole('heading', { name: 'This link doesn’t work' })).toBeTruthy(); expect(h.call).not.toHaveBeenCalled(); cleanup();
    h.call.mockRejectedValueOnce(new h.ServerError('offline')).mockResolvedValueOnce(READY); join();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' })); expect(await screen.findByRole('heading', { name: 'Hello, Ada' })).toBeTruthy();
  });
  it('if signing in after joining fails, the sign-in page takes over', async () => {
    h.call.mockResolvedValueOnce(READY).mockResolvedValueOnce({ email: READY.email }); h.signIn.mockRejectedValue(new h.AuthError('offline')); join();
    await userEvent.type(await screen.findByLabelText('New password'), 'river lamp tuesday'); await click('Create my account');
    await waitFor(() => expect(at()).toBe('/'));
  });
});

describe('Home Screen', () => {
  it('knows phones from computers, and iPads that call themselves Macs', () => {
    expect([phoneKind({ userAgent: 'iPhone', maxTouchPoints: 5 }), phoneKind({ userAgent: 'Macintosh', maxTouchPoints: 5 }), phoneKind({ userAgent: 'Macintosh', maxTouchPoints: 0 }), phoneKind({ userAgent: 'Linux; Android 14', maxTouchPoints: 5 }), phoneKind({ userAgent: 'Windows NT', maxTouchPoints: 10 })]).toEqual(['ios', 'ios', null, 'android', null]);
  });
  it('uses the browser’s one-tap offer once', async () => {
    listenForInstall(); const prompt = vi.fn(async () => {});
    window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) }));
    expect(canAskToInstall()).toBe(true); expect(await askToInstall()).toBe(true); expect(prompt).toHaveBeenCalledOnce(); expect(await askToInstall()).toBe(false);
  });
});
