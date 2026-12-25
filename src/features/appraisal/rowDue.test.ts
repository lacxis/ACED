import { describe, expect, it } from 'vitest';
import type { Appraisal, AppraisalCycle } from '@/types';
import { dueOf, dueText, stepOf } from './rowDue';

const cycle = { due: { employee: '2027-01-10', pm: '2027-01-17', manager: '2027-01-24', hr: '2027-01-31' } } as AppraisalCycle;
const a = (stage: Appraisal['stage'], dueBy?: string) => ({ stage, dueBy } as Appraisal);

describe('appraisal row', () => {
  it('counts the days to the deadline, or how late it is', () => {
    expect(dueText('2027-01-10', '2027-01-05')).toBe('5 days left');
    expect(dueText('2027-01-06', '2027-01-05')).toBe('1 day left');
    expect(dueText('2027-01-05', '2027-01-05')).toBe('Due today');
    expect(dueText('2027-01-03', '2027-01-05')).toBe('2 days late');
    expect(dueText(undefined, '2027-01-05')).toBe('');
  });
  it('takes the quarter date for a scoring stage and the form\'s own for the reply', () => {
    expect(dueOf(a('pm'), cycle)).toBe('2027-01-17');
    expect(dueOf(a('talk', '2027-01-28'), cycle)).toBe('2027-01-28');
    expect(dueOf(a('complete'), cycle)).toBeUndefined();
    expect(dueOf(a('employee'))).toBeUndefined();
  });
  it('places each stage on the tracker', () => {
    expect([stepOf('employee'), stepOf('manager'), stepOf('reply'), stepOf('hr'), stepOf('complete')]).toEqual([0, 2, 3, 4, 5]);
  });
});
