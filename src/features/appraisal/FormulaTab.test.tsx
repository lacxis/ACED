import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Appraisal } from '@/types';
import { qualitativeTemplate } from '@/domain/appraisal';

const h = vi.hoisted(() => ({ formula: null as unknown }));
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('@/services/hooks', () => ({ useAppraisalFormula: () => ({ formula: h.formula, known: true }) }));
vi.mock('@/services/db', () => ({ saveAppraisalFormula: vi.fn(async () => ({ ok: true })) }));

import * as db from '@/services/db';
import { ToastProvider } from '@/ui/components';
import { FormulaTab } from './FormulaTab';

const zainab: Appraisal = {
  id: '2026-q3', uid: 'zainab', cycleName: 'Q3 2026', period: '', stage: 'complete', createdAt: '2026-07-01',
  kpis: [{ kra: 'a', kpi: 'b', target: 'c', staff: 5, pm: 4, manager: 3 }],
  qualitative: qualitativeTemplate().map((s) => ({ ...s, items: s.items.map((it) => ({ ...it, staff: 5, manager: 4 })) })),
};
const show = () => render(<ToastProvider><FormulaTab sample={{ name: 'Zainab', appraisal: zainab }} /></ToastProvider>);
const field = (section: string, rater: string) => screen.getByLabelText(new RegExp(`^${section}, ${rater}`));

beforeEach(() => { h.formula = null; vi.clearAllMocks(); });
afterEach(cleanup);

describe('Scoring formula', () => {
  it('says results are provisional until HR saves weights, and shows the form key', () => {
    show();
    expect(screen.getByText(/Waiting for HR’s official weights/)).toBeTruthy();
    expect(screen.getByText('0% of 100%')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save the weights' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/An average of 3.5 falls halfway, at 85%/)).toBeTruthy();
  });

  it('saves only when the weights total 100, and previews the result on a past appraisal', async () => {
    show();
    await userEvent.type(field('Key results', 'line manager'), '60');
    expect(screen.getByText('60% of 100%')).toBeTruthy();
    expect(screen.getByText('Needs 100%')).toBeTruthy();
    await userEvent.type(field('Qualities', 'line manager'), '40');
    expect(screen.getByText('100% of 100%')).toBeTruthy();
    // key results manager 3 → 80, qualities manager 4 → 90: 0.6*80 + 0.4*90 = 84
    expect(screen.getByTestId('try-these').textContent).toContain('84%');
    await userEvent.click(screen.getByRole('button', { name: 'Save the weights' }));
    expect(db.saveAppraisalFormula).toHaveBeenCalledWith({ weights: [{ section: 'kpi', rater: 'manager', pct: 60 }, { section: 'qual', rater: 'manager', pct: 40 }] });
  });

  it('starts from the saved weights and can go back to provisional', async () => {
    h.formula = { weights: [{ section: 'kpi', rater: 'manager', pct: 100 }], setAt: '2026-12-20' };
    show();
    expect((field('Key results', 'line manager') as HTMLInputElement).value).toBe('100');
    expect(screen.getByText(/In use since 20 Dec 2026/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Go back to provisional' }));
    expect(db.saveAppraisalFormula).toHaveBeenCalledWith(null);
  });
});
