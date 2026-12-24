import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('@/firebase/config', () => ({ auth: { currentUser: null }, db: {}, FIREBASE_ENABLED: true }));
vi.mock('firebase/database', () => ({ ref: vi.fn(), onValue: vi.fn(() => () => {}) }));
vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => { throw new Error('shell crashed'); },
}));

import App from '@/App';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('top-level error boundary', () => {
  it('a crash in the shell shows the error state with Reload, not a blank page', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<App />);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong on this screen.');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});
