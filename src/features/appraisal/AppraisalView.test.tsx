import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Appraisal, Employee } from '@/types';
import { qualitativeTemplate } from '@/domain/appraisal';

vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/services/hooks', () => ({
  useSettings: () => ({ workStart: '08:00', workEnd: '17:00', lateThreshold: '08:20', onsiteDays: [1, 2, 3, 4, 5], wfhDays: [], workingDays: [1, 2, 3, 4, 5], timezone: 'Africa/Lagos', holidays: [] }),
  useRangeRecords: () => ({ data: {}, loading: false, failed: false }),
  useLeavesFor: () => ({ leaves: [], loading: false }),
}));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
vi.mock('@/services/db', () => ({
  respondToAppraisal: vi.fn(async () => ({})), replyToAppraisal: vi.fn(async () => ({})), recordAppraisalTalk: vi.fn(async () => ({})),
  sendAppraisalBack: vi.fn(async () => ({})), advanceAppraisal: vi.fn(async () => undefined), saveAppraisal: vi.fn(async () => undefined),
}));

import * as db from '@/services/db';
import { ToastProvider } from '@/ui/components';
import { AppraisalView } from './AppraisalView';

const person = (uid: string, firstName: string, roles: object = { employee: true }, extra: object = {}): Employee =>
  ({ uid, firstName, lastName: 'T', email: `${uid}@x.test`, roles, ...extra } as unknown as Employee);
const staff = [person('ade', 'Ade', { employee: true }, { reportingManager: 'bola' }), person('kemi', 'Kemi'), person('bola', 'Bola', { employee: true, manager: true }), person('grace', 'Grace', { employee: true, hr: true })];
const base = (over: Partial<Appraisal> = {}): Appraisal => ({
  id: 'q4', uid: 'ade', cycleName: 'Q4 2026', period: 'October to December 2026', stage: 'acknowledge', pmUid: 'kemi', lineManagerUid: 'bola', hrUid: 'grace', createdAt: '2026-12-01',
  kpis: [{ kra: 'Go-live support', kpi: 'Tickets closed', target: '95%', staff: 5, pm: 3, manager: 3 }],
  qualitative: qualitativeTemplate().map((s) => ({ ...s, items: s.items.map((it) => ({ ...it, staff: 4, manager: 4 })) })),
  ...over,
});
const view = (a: Appraisal, me: string) => render(<ToastProvider><AppraisalView a={a} me={staff.find((s) => s.uid === me)!} staff={staff} history={[a]} onClose={() => {}} /></ToastProvider>);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the employee sees the result and replies', () => {
  it('"I\'d like to discuss" lists the items two or more apart and asks the line manager to talk', async () => {
    view(base(), 'ade');
    expect(screen.getByRole('heading', { name: 'Your appraisal' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Worth discussing' })).toBeTruthy();
    const ask = () => screen.getByRole('button', { name: /Ask Bola to talk|Choose one|Send to HR/ });
    expect((ask() as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'I’d like to discuss' }));
    expect((ask() as HTMLButtonElement).disabled).toBe(true); // nothing picked, no note yet
    await userEvent.click(screen.getByRole('checkbox', { name: /Go-live support/ }));
    await userEvent.click(ask());
    expect(db.respondToAppraisal).toHaveBeenCalledWith({ uid: 'ade', id: 'q4' }, 'discuss', { items: ['kpi:0'] });
  });
  it('"I agree" goes straight to HR', async () => {
    view(base(), 'ade');
    await userEvent.click(screen.getByRole('button', { name: 'I agree' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send to HR' }));
    expect(db.respondToAppraisal).toHaveBeenCalledWith({ uid: 'ade', id: 'q4' }, 'agree', {});
  });
});

describe('the line manager', () => {
  it('scores with the others\' marks to hand and sees "Worth discussing"', () => {
    view(base({ stage: 'manager', kpis: [{ kra: 'Go-live support', kpi: 'Tickets', target: '95%', staff: 5, pm: 3, manager: 3 }] }), 'bola');
    expect(screen.getByText('Worth discussing: 2 apart')).toBeTruthy();
    expect(screen.getByText('Ade gave 5, Kemi gave 3')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Goals for next quarter' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit to Ade for a reply' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send back to Kemi' })).toBeTruthy();
  });
  it('records the talk: a changed score and a reason, sent with the old one kept on the server', async () => {
    view(base({ stage: 'talk', dueBy: '2026-12-30', response: { answer: 'discuss', items: ['kpi:0'], at: '2026-12-21' } }), 'bola');
    const send = () => screen.getByRole('button', { name: 'Send the outcome to Ade' }) as HTMLButtonElement;
    expect(send().disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Change scores' }));
    const scale = screen.getByRole('group', { name: /Score for Go-live support/ });
    await userEvent.click(within(scale).getByRole('button', { name: '4, Very good' }));
    expect(send().disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Why are you changing them?'), 'Fair point about the outage');
    await userEvent.click(send());
    expect(db.recordAppraisalTalk).toHaveBeenCalledWith({ uid: 'ade', id: 'q4' }, 'changed', 'Fair point about the outage', expect.objectContaining({ kpis: [{ manager: 4 }] }));
  });
  it('an employee never records the talk on their own appraisal, even as someone\'s line manager', () => {
    const selfManaged = base({ stage: 'talk', lineManagerUid: 'ade', dueBy: '2026-12-30' });
    view(selfManaged, 'ade');
    expect(screen.queryByRole('heading', { name: 'After you’ve talked' })).toBeNull();
  });
});

describe('HR signs off', () => {
  it('a different final percentage needs a reason before Sign off', async () => {
    view(base({ stage: 'hr', response: { answer: 'agree', at: '2026-12-21' } }), 'grace');
    const pct = screen.getByLabelText('Final percentage') as HTMLInputElement;
    expect(pct.value).toBe('89.8'); // 43 scores averaging 3.98 on the form's key
    const sign = () => screen.getByRole('button', { name: 'Sign off' }) as HTMLButtonElement;
    expect(sign().disabled).toBe(false);
    expect(screen.queryByLabelText(/Why did you change it/)).toBeNull();
    await userEvent.clear(pct); await userEvent.type(pct, '92');
    expect(sign().disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/Why did you change it/), 'Client praise in December');
    await userEvent.click(sign());
    expect(db.advanceAppraisal).toHaveBeenCalledWith('ade', 'q4', expect.objectContaining({ finalScore: 92, overrideReason: 'Client praise in December' }));
  });
  it('when the employee still disagrees, a reason is needed even at the calculated result', async () => {
    view(base({ stage: 'hr', reply: { answer: 'disagree', note: 'I still think 5', at: '2026-12-23' }, talk: { outcome: 'kept', reason: 'Agreed target', at: '2026-12-22' } }), 'grace');
    expect(screen.getByRole('heading', { name: 'Ade still disagrees' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Sign off' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText(/Reason for your decision/)).toBeTruthy();
  });
});

describe('not your turn', () => {
  it('the project manager waits until it reaches them', () => {
    view(base({ stage: 'employee' }), 'kemi');
    expect(screen.getByRole('heading', { name: 'Not your turn yet' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '0 of 5 stages finished' })).toBeTruthy();
  });
});

describe('asked again after HR sent it back', () => {
  it('someone who already had their talk can still disagree', async () => {
    view(base({ talk: { outcome: 'kept', reason: 'Agreed target', at: '2026-12-22' } }), 'ade');
    expect(screen.queryByRole('button', { name: 'I’d like to discuss' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'I still disagree' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send to HR' }));
    expect(db.respondToAppraisal).toHaveBeenCalledWith({ uid: 'ade', id: 'q4' }, 'disagree', {});
  });
  it('someone whose talk never happened can ask for it', () => {
    view(base({ talk: { missed: true, at: '2026-12-22' } }), 'ade');
    expect(screen.getByRole('button', { name: 'I’d like to discuss' })).toBeTruthy();
  });
});

describe('HR\'s weights changed the result', () => {
  const ev = { kind: 'formula' as const, from: 'hr' as const, to: 'acknowledge' as const, by: 'grace', at: '2026-12-22', note: 'B+ 80% → B 74%', cleared: { response: { answer: 'agree' as const, at: '2026-12-20' } } };
  it('the employee is told why they\'re asked again', () => {
    view(base({ history: [ev] }), 'ade');
    expect(screen.getByText(/HR applied the company’s scoring weights on Tue 22 Dec: B\+ 80% → B 74%\. You agreed before; please reply to the new result\./)).toBeTruthy();
  });
  it('HR sees the old and new result at sign-off', () => {
    view(base({ stage: 'hr', response: { answer: 'agree', at: '2026-12-23' }, history: [ev] }), 'grace');
    expect(screen.getByText(/HR applied the company’s scoring weights on Tue 22 Dec: B\+ 80% → B 74%\./)).toBeTruthy();
  });
});
