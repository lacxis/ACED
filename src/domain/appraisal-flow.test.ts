import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from './schedule';
import { addWorkingDays, nextWorkingDay, reaskAfterFormula, respond, recordTalk, replyTo, sendBack, extendDeadline, stillDisagrees, gapsWorthDiscussing } from './appraisal-flow';
import { nextAppraisalStage } from './appraisal';
import type { Appraisal } from '@/types';

const S = { ...DEFAULT_SETTINGS, holidays: [{ date: '2026-12-25', name: 'Christmas' }, { date: '2026-12-28', name: 'Boxing Day' }] };
const T = '2026-12-21'; // a Monday
const base = (over: Partial<Appraisal> = {}): Appraisal => ({
  id: 'q4', uid: 'emp', cycleName: 'Q4 2026', period: '', stage: 'acknowledge', pmUid: 'pm', lineManagerUid: 'mgr', createdAt: '2026-10-01',
  kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 5, manager: 3 }],
  qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1', staff: 4, manager: 4 }] }],
  ...over,
});
const err = (f: () => unknown) => { try { f(); } catch (e) { return (e as Error).message; } return 'none'; };

describe('working days', () => {
  it('skips weekends and holidays', () => {
    expect(addWorkingDays('2026-12-21', 5, S)).toBe('2026-12-30'); // Tue 22, Wed 23, Thu 24, (Fri 25 holiday), (Mon 28 holiday), Tue 29, Wed 30
    expect(addWorkingDays('2026-12-24', 2, S)).toBe('2026-12-30');
  });
});

describe('after the line manager, the employee sees the result', () => {
  it('the line manager now hands over to the employee, not straight to HR', () => {
    expect(nextAppraisalStage('manager', { lineManagerUid: 'mgr' })).toBe('acknowledge');
  });
  it('"I agree" goes to HR', () => {
    const a = respond(base({ stageAt: T }), { answer: 'agree' }, T, S);
    expect(a).toMatchObject({ stage: 'hr', stageAt: T, response: { answer: 'agree', at: T } });
  });
  it('"I\'d like to discuss" needs items or a note, and opens a talk for 5 working days', () => {
    expect(err(() => respond(base(), { answer: 'discuss' }, T, S))).toBe('bad_request');
    expect(err(() => respond(base(), { answer: 'discuss', items: ['kpi:9'] }, T, S))).toBe('bad_request');
    const a = respond(base(), { answer: 'discuss', items: ['kpi:0', 'qual:integrity:0'], note: 'The target moved.' }, T, S);
    expect(a).toMatchObject({ stage: 'talk', dueBy: '2026-12-30', response: { answer: 'discuss', items: ['kpi:0', 'qual:integrity:0'], note: 'The target moved.' } });
  });
  it('only one talk: after a talk, the choice is agree or still disagree', () => {
    const talked = base({ talk: { outcome: 'kept', reason: 'Fair', at: T } });
    expect(err(() => respond(talked, { answer: 'discuss', note: 'again' }, T, S))).toBe('bad_request');
    expect(respond(talked, { answer: 'disagree', note: 'Still no' }, T, S)).toMatchObject({ stage: 'hr', response: { answer: 'disagree' } });
  });
});

describe('the talk and the reply', () => {
  const inTalk = () => base({ stage: 'talk', dueBy: '2026-12-30', response: { answer: 'discuss', items: ['kpi:0'], at: T } });
  it('changing scores needs a reason; old and new are kept; the employee then has 2 working days', () => {
    expect(err(() => recordTalk(inTalk(), { outcome: 'changed', reason: '', kpis: [{ manager: 4 }] }, T, S))).toBe('bad_request');
    expect(err(() => recordTalk(inTalk(), { outcome: 'changed', reason: 'Fair point', kpis: [{ manager: 3 }] }, T, S))).toBe('bad_request'); // nothing changed
    const a = recordTalk(inTalk(), { outcome: 'changed', reason: 'Fair point', kpis: [{ manager: 4 }] }, T, S);
    expect(a.kpis[0].manager).toBe(4);
    expect(a).toMatchObject({ stage: 'reply', dueBy: '2026-12-23', talk: { outcome: 'changed', reason: 'Fair point', changes: [{ ref: 'kpi:0', from: 3, to: 4 }] } });
  });
  it('keeping the scores needs a reason too', () => {
    expect(err(() => recordTalk(inTalk(), { outcome: 'kept', reason: ' ' }, T, S))).toBe('bad_request');
    expect(recordTalk(inTalk(), { outcome: 'kept', reason: 'Target was agreed in July' }, T, S)).toMatchObject({ stage: 'reply', talk: { outcome: 'kept' } });
  });
  it('the reply goes to HR either way; a disagreement is kept', () => {
    const r = base({ stage: 'reply', talk: { outcome: 'kept', reason: 'x', at: T } });
    const a = replyTo(r, { answer: 'disagree', note: 'I still think 4' }, T);
    expect(a).toMatchObject({ stage: 'hr', reply: { answer: 'disagree', note: 'I still think 4', at: T } });
    expect(stillDisagrees(a)).toBe(true);
    expect(stillDisagrees(replyTo(r, { answer: 'agree' }, T))).toBe(false);
  });
});

describe('send back and extend', () => {
  it('a review stage returns to the one before, with a note kept in the history', () => {
    expect(err(() => sendBack(base({ stage: 'manager' }), { note: '' }, 'mgr', T, S))).toBe('bad_request');
    expect(sendBack(base({ stage: 'manager' }), { note: 'Score the second target' }, 'mgr', T, S))
      .toMatchObject({ stage: 'pm', history: [{ kind: 'sendBack', from: 'manager', to: 'pm', by: 'mgr', note: 'Score the second target', at: T }] });
    expect(sendBack(base({ stage: 'manager', pmUid: undefined }), { note: 'x' }, 'mgr', T, S).stage).toBe('employee');
    expect(sendBack(base({ stage: 'pm' }), { note: 'x' }, 'pm', T, S).stage).toBe('employee');
  });
  it('HR sends back to the line manager: the employee\'s answer is cleared, so they are asked again', () => {
    const a = sendBack(base({ stage: 'hr', response: { answer: 'agree', at: T } }), { note: 'Recheck integrity' }, 'hr1', T, S);
    expect(a.stage).toBe('manager');
    expect(a.response).toBeUndefined();
    expect(a.history?.[0]).toMatchObject({ from: 'hr', to: 'manager', cleared: { response: { answer: 'agree', at: T } } });
  });
  it('HR sends back for the talk only when the talk did not happen', () => {
    expect(err(() => sendBack(base({ stage: 'hr' }), { note: 'x', to: 'talk' }, 'hr1', T, S))).toBe('bad_request');
    const a = sendBack(base({ stage: 'hr', response: { answer: 'discuss', at: T }, talk: { missed: true, at: T } }), { note: 'Please meet', to: 'talk' }, 'hr1', T, S);
    expect(a).toMatchObject({ stage: 'talk', dueBy: '2026-12-30' });
    expect(a.talk).toBeUndefined();
  });
  it('HR extends a reply or talk deadline by a week, once', () => {
    const a = extendDeadline(base({ stage: 'talk', dueBy: '2026-12-30' }), 'hr1', T, S);
    expect(a).toMatchObject({ dueBy: '2027-01-06', extended: true });
    expect(err(() => extendDeadline(a, 'hr1', T, S))).toBe('bad_request');
    expect(err(() => extendDeadline(base({ stage: 'manager' }), 'hr1', T, S))).toBe('bad_request');
  });
});

describe('worth discussing', () => {
  it('marks items where the employee and the line manager differ by 2 or more', () => {
    expect(gapsWorthDiscussing(base())).toEqual(['kpi:0']);
    expect(gapsWorthDiscussing(base({ kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 4, manager: 3 }] }))).toEqual([]);
  });
});

describe('review fixes', () => {
  it('after a send-back, a missed talk still allows the one talk', () => {
    const a = base({ talk: { missed: true, at: T } });
    expect(respond(a, { answer: 'discuss', note: 'Please meet' }, T, S).stage).toBe('talk');
  });
  it('an extension that would land on a holiday moves to the next working day', () => {
    // due Fri 18 Dec + 7 = Fri 25 Dec (holiday) → Tue 29 Dec (Mon 28 is a holiday too)
    expect(extendDeadline(base({ stage: 'talk', dueBy: '2026-12-18' }), 'hr1', T, S).dueBy).toBe('2026-12-29');
  });
  it('the next working day', () => {
    expect(nextWorkingDay('2026-12-26', S)).toBe('2026-12-29');
    expect(nextWorkingDay('2026-12-22', S)).toBe('2026-12-22');
  });
});

describe('HR\'s weights change a result the employee already answered', () => {
  const agreed = (over: Partial<Appraisal> = {}) => base({ stage: 'hr', response: { answer: 'agree', at: T }, ...over });
  const B = { percent: 80, grade: 'B+', provisional: true }, C = { percent: 74, grade: 'B', provisional: false };
  it('a changed grade asks them again; their earlier answer is kept on record', () => {
    const a = reaskAfterFormula(agreed(), B, C, 'hr1', T, S)!;
    expect(a.stage).toBe('acknowledge');
    expect(a.dueBy).toBe(addWorkingDays(T, 5, S));
    expect(a.response).toBeUndefined();
    expect(a.history![a.history!.length - 1]).toEqual({ kind: 'formula', from: 'hr', to: 'acknowledge', by: 'hr1', at: T, note: 'B+ 80% → B 74%', cleared: { response: { answer: 'agree', at: T } } });
  });
  it('a second reply is cleared too, and an earlier talk stays', () => {
    const talk = { outcome: 'kept' as const, reason: 'Fair', at: T };
    const a = reaskAfterFormula(agreed({ response: { answer: 'discuss', at: T }, talk, reply: { answer: 'agree', at: T } }), B, C, 'hr1', T, S)!;
    expect(a.reply).toBeUndefined();
    expect(a.talk).toEqual(talk);
  });
  it('nothing happens when the grade is the same, or they never answered, or it isn\'t with HR', () => {
    expect(reaskAfterFormula(agreed(), B, { ...C, grade: 'B+', percent: 82 }, 'hr1', T, S)).toBeNull();
    expect(reaskAfterFormula(agreed({ response: { answer: 'none', at: T, auto: true } }), B, C, 'hr1', T, S)).toBeNull();
    expect(reaskAfterFormula(agreed({ stage: 'reply' }), B, C, 'hr1', T, S)).toBeNull();
    expect(reaskAfterFormula(agreed(), null, C, 'hr1', T, S)).toBeNull();
  });
});
