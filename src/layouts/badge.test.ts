import { describe, expect, it, vi } from 'vitest';
import { appBadge } from './AppShell';

describe('the number on the app icon', () => {
  it('shows the count, clears at zero, and never throws', async () => {
    const nav = { setAppBadge: vi.fn().mockResolvedValue(undefined), clearAppBadge: vi.fn().mockResolvedValue(undefined) };
    await appBadge(3, nav); expect(nav.setAppBadge).toHaveBeenCalledWith(3);
    await appBadge(0, nav); expect(nav.clearAppBadge).toHaveBeenCalled();
    await expect(appBadge(2, { setAppBadge: vi.fn().mockRejectedValue(new Error('no')) })).resolves.toBeUndefined();
    await expect(appBadge(2, {})).resolves.toBeUndefined();
  });
});
