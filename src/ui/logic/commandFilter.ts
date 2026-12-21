export interface CommandItem { id: string; label: string; hint?: string; run(): void }

function rank(label: string, q: string): number {
  const l = label.toLowerCase();
  let i = l.indexOf(q);
  if (i < 0) return -1;
  while (i >= 0) {
    if (i === 0 || /[^a-z0-9]/.test(l[i - 1])) return 0; // word start
    i = l.indexOf(q, i + 1);
  }
  return 1; // somewhere inside a word
}

/** Case-insensitive: word-start matches first, then anywhere; original order kept within each group. */
export function filterCommands<T extends { label: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const starts: T[] = []; const inside: T[] = [];
  for (const it of items) {
    const r = rank(it.label, q);
    if (r === 0) starts.push(it); else if (r === 1) inside.push(it);
  }
  return [...starts, ...inside];
}
