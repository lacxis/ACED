import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./api', () => ({ callServer: vi.fn() }));
import { callServer } from './api';
import { notifyApprovers } from './notify';

describe('notifyApprovers', () => {
  beforeEach(() => vi.mocked(callServer).mockReset());

  it('sends only kind, refUid and refId', () => {
    vi.mocked(callServer).mockResolvedValue({ sent: 1 });
    notifyApprovers('leave', 'u1', 'l1');
    expect(callServer).toHaveBeenCalledWith('notify', { kind: 'leave', refUid: 'u1', refId: 'l1' });
  });
  it('attaches a rejection handler so failures are swallowed', () => {
    const handler = vi.fn();
    vi.mocked(callServer).mockReturnValue({ catch: handler } as unknown as Promise<never>);
    expect(() => notifyApprovers('leave', 'u1', 'l1')).not.toThrow();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
