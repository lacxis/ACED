export interface DayCell { date: string; inMonth: boolean }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Shift an ISO date (YYYY-MM-DD) by whole days. UTC arithmetic, so no DST drift. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return iso(new Date(Date.UTC(y, m - 1, d + n)));
}

/** 6 weeks x 7 days for a 'YYYY-MM' month. weekStart: 0 = Sunday, 1 = Monday. */
export function monthGrid(month: string, weekStart: 0 | 1 = 1): DayCell[] {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const offset = (first.getUTCDay() - weekStart + 7) % 7;
  const out: DayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(Date.UTC(y, m - 1, 1 - offset + i));
    out.push({ date: iso(d), inMonth: d.getUTCMonth() === m - 1 });
  }
  return out;
}
