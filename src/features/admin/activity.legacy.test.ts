import { describe, expect, it, vi } from 'vitest';
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
import { toAuditEntry } from '@/services/db';
import { sentence, when } from './Activity';

// The shape the old ACED app wrote (values invented).
const OLD = { action: 'Leave Approved: Ada Obi', adminId: 'u9', adminName: 'Bola Ade', adminRole: 'employee', detail: 'Annual leave 2 days', id: 'al1', timestamp: '2026-04-17T15:08:07.735Z', type: 'add' };

describe('activity from the old app', () => {
  it('reads the time, the person and the sentence from an old row', () => {
    const e = toAuditEntry('k1', OLD);
    expect(e).toMatchObject({ id: 'k1', actor: 'u9', action: 'Leave Approved: Ada Obi', at: Date.parse(OLD.timestamp), legacy: { name: 'Bola Ade' } });
    expect(e.detail).toBeUndefined();
    expect(sentence(e, () => 'x')).toBe('Leave Approved: Ada Obi');
    expect(when(e.at)).toMatch(/17 Apr/);
  });
  it('never throws on a row with no usable time or action', () => {
    const e = toAuditEntry('k2', { foo: 1 });
    expect(e.action).toBe('unknown');
    expect(when(e.at)).toBe('Date not recorded');
    expect(() => sentence(toAuditEntry('k3', null), () => 'x')).not.toThrow();
  });
  it('keeps today\'s rows as they are, and words the new actions', () => {
    const e = toAuditEntry('k4', { actor: 'a', action: 'thanks.sent', at: 1, detail: { to: 'b' } });
    expect(e.legacy).toBeUndefined();
    expect(sentence(e, (u) => (u === 'b' ? 'Bola Ade' : '?'))).toBe('said thank you to Bola Ade');
  });
});
