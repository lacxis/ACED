/** YYYY-MM-DD helpers. Dates are anchored at noon UTC, so no time zone can shift the day. */
export const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(new Date(`${d}T12:00:00Z`));

export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Whole days from a to b. */
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** "29 Dec", "21 to 23 Dec", "29 Dec to 2 Jan". */
export function fmtRange(a: string, b: string): string {
  const full = { day: 'numeric', month: 'short' } as const;
  if (a === b) return fmtDay(a, full);
  return `${a.slice(0, 7) === b.slice(0, 7) ? Number(a.slice(8)) : fmtDay(a, full)} to ${fmtDay(b, full)}`;
}
/** Whole month key arithmetic: addMonths('2026-12', 1) → '2027-01'. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
