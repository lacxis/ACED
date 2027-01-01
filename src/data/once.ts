/** Small "don't show this again" notes kept on this device. Losing them only shows something once more. */
const KEY = 'aced-hidden';
const KEEP = 60;
const read = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
export const isHidden = (what: string) => read().includes(what);
export function hide(what: string): void {
  try { localStorage.setItem(KEY, JSON.stringify([what, ...read().filter((x) => x !== what)].slice(0, KEEP))); } catch { /* private window: it just shows again */ }
}
