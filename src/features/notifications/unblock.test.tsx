import { describe, expect, it } from 'vitest';
import { unblockSteps } from './PushCard';

describe('steps to allow notifications', () => {
  it('gives steps for the device in hand, each ending with Check again', () => {
    for (const [phone, app] of [['android', true], ['android', false], ['ios', true], [null, false]] as const) {
      const steps = unblockSteps(phone, app);
      expect(steps.length).toBe(3);
      expect(steps.join(' ')).toMatch(/Check again/);
    }
    expect(unblockSteps('android', true)[0]).toMatch(/App info/);
    expect(unblockSteps('ios', true)[0]).toMatch(/Settings app/);
  });
});
