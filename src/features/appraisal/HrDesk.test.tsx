import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Appraisal, Employee } from '@/types';

const h = vi.hoisted(() => ({ formula: null as unknown }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/services/hooks', () => ({ useAppraisalFormula: () => ({ formula: h.formula, known: true }), useSettings: () => ({ workStart: '08:00', workEnd: '17:00', lateThreshold: '08:20', onsiteDays: [1, 2, 3, 4, 5], wfhDays: [], workingDays: [1, 2, 3, 4, 5], timezone: 'Africa/Lagos', holidays: [] }) }));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
vi.mock('@/services/db', () => ({
  nudgeAppraisalHolders: vi.fn(async () => ({ ok: true, nudged: 2, already: 0 })),
  startAppraisalCycle: vi.fn(async () => ({ ok: true })), createAppraisal: vi.fn(async () => {}), applyFormulaToCycle: vi.fn(async () => ({ ok: true, unfinished: 1 })),
}));

import * as db from '@/services/db';
import { ToastProvider } from '@/ui/components';
import { StageBoard } from './StageBoard';
import { QuarterTab } from './QuarterTab';
import { ManagerScores } from './ManagerScores';

const staff = ['ade', 'tobi', 'uche', 'bola', 'tunde'].map((u) => ({ uid: u, firstName: u[0].toUpperCase() + u.slice(1), lastName: 'T', roles: { employee: true } } as unknown as Employee));
const ap = (uid: string, stage: Appraisal['stage'], over: Partial<Appraisal> = {}): Appraisal => ({ id: 'q4', uid, cycleName: 'Q4 2026', period: '', stage, lineManagerUid: 'bola', createdAt: '2026-12-01', kpis: [], qualitative: [], ...over });
const wrap = (el: React.ReactElement) => render(<ToastProvider>{el}</ToastProvider>);
beforeEach(() => { vi.clearAllMocks(); h.formula = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('stage board', () => {
  it('a column per stage; Nudge reminds that column\'s people once, then says Reminded', async () => {
    wrap(<StageBoard list={[ap('ade', 'employee'), ap('tobi', 'employee'), ap('uche', 'talk'), ap('tunde', 'complete')]} staff={staff} onOpen={() => {}} onSignOff={() => {}} />);
    expect(screen.getByRole('heading', { name: '1 of 4 appraisals finished' })).toBeTruthy();
    expect(screen.getByText('Talk needed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Nudge 2 in Self-review' }));
    expect(db.nudgeAppraisalHolders).toHaveBeenCalledWith([{ uid: 'ade', id: 'q4' }, { uid: 'tobi', id: 'q4' }]);
    expect((screen.getByRole('button', { name: 'Reminded in Self-review' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Nudge 0 in Project manager' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('quarters', () => {
  it('a quarter already started can\'t be started again', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T09:00:00Z') }); // the form offers the next quarter: Q1 2027
    wrap(<QuarterTab cycles={{ 'q1-2027': { name: 'Q1 2027', period: '', due: { employee: '2027-01-15', pm: '2027-01-29', manager: '2027-02-12', hr: '2027-02-26' }, formula: null } }} list={[]} />);
    expect((screen.getByRole('button', { name: /^Start/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Q1 2027 has already started.')).toBeTruthy();
  });
  it('apply once asks first, naming how many unfinished appraisals change; needs saved weights', async () => {
    const cyc = { q4: { name: 'Q4 2026', period: '', due: { employee: '2026-12-09', pm: '2026-12-16', manager: '2026-12-23', hr: '2027-01-08' }, formula: null } };
    const list = [ap('ade', 'manager'), ap('tobi', 'complete')];
    wrap(<QuarterTab cycles={cyc} list={list} />);
    expect((screen.getByRole('button', { name: 'Apply once' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup(); h.formula = { weights: [{ section: 'kpi', rater: 'manager', pct: 100 }] };
    wrap(<QuarterTab cycles={cyc} list={list} />);
    await userEvent.click(screen.getByRole('button', { name: 'Apply once' }));
    expect(screen.getByText(/The 1 unfinished appraisals will be scored/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Apply to Q4 2026' }));
    expect(db.applyFormulaToCycle).toHaveBeenCalledWith('q4');
  });
});

describe('quarter dates', () => {
  it('a due date on a weekend is refused before sending', async () => {
    wrap(<QuarterTab cycles={{}} list={[]} />);
    const d = screen.getByLabelText('Self-review due') as HTMLInputElement;
    await userEvent.clear(d); await userEvent.type(d, '2030-01-05'); // a Saturday
    expect(screen.getByText(/Self-review is due on a weekend or holiday/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /^Start/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('everyone in a quarter', () => {
  it('starts those with last quarter\'s goals in one go, and sends the rest to their own form', async () => {
    const cyc = { 'q1-2027': { name: 'Q1 2027', period: 'January to March 2027', due: { employee: '2027-01-15', pm: '2027-01-29', manager: '2027-02-12', hr: '2027-02-26' }, formula: null } };
    const list = [ap('ade', 'employee', { id: 'q1-2027' }), ap('tobi', 'complete', { pmUid: 'uche', nextGoals: [{ kra: 'Grow', kpi: 'Sales', target: '10' }] })];
    const onAddForm = vi.fn();
    wrap(<QuarterTab cycles={cyc} list={list} staff={staff} onAddForm={onAddForm} />);
    expect(screen.getByRole('heading', { name: 'Who’s in Q1 2027' })).toBeTruthy();
    expect(screen.getByText('1 started · 1 ready from last quarter’s goals · 3 need their form')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Start 1 from last quarter’s goals' }));
    expect(db.createAppraisal).toHaveBeenCalledTimes(1);
    expect(db.createAppraisal).toHaveBeenCalledWith(expect.objectContaining({ id: 'q1-2027', uid: 'tobi', cycleName: 'Q1 2027', period: 'January to March 2027', pmUid: 'uche', kpis: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'Add Uche’s form' }));
    expect(onAddForm).toHaveBeenCalledWith('uche', 'Q1 2027');
  });
});

describe('applying weights', () => {
  it('the confirm says who may be asked again', async () => {
    h.formula = { weights: [{ section: 'kpi', rater: 'manager', pct: 100 }] };
    const cyc = { q4: { name: 'Q4 2026', period: '', due: { employee: '2026-12-01', pm: '2026-12-08', manager: '2026-12-15', hr: '2027-01-15' }, formula: null } };
    wrap(<QuarterTab cycles={cyc} list={[ap('ade', 'hr', { response: { answer: 'agree', at: '2026-12-18' } }), ap('tobi', 'employee')]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Apply once' }));
    expect(screen.getByText(/If the weights change the grade of anyone who has already replied \(1 now\), they’ll be asked to reply again\./)).toBeTruthy();
  });
});

describe('how each manager scores', () => {
  it('under three people: too few to compare', () => {
    wrap(<ManagerScores list={[ap('ade', 'complete', { kpis: [{ kra: 'K', kpi: '', target: '', manager: 4 }] })]} staff={staff} />);
    expect(screen.getByText('Too few to compare yet')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Bola T: average 4.0 from 1 people' })).toBeTruthy();
  });
});
