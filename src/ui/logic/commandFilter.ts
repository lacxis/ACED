/** `group` puts items under a heading; `typing` items only show once something is typed (people, say). */
export interface CommandItem { id: string; label: string; hint?: string; group?: string; typing?: boolean; run(): void }

function rank(text: string, q: string): number {
  const l = text.toLowerCase();
  let i = l.indexOf(q);
  if (i < 0) return -1;
  while (i >= 0) {
    if (i === 0 || /[^a-z0-9]/.test(l[i - 1])) return 0; // word start
    i = l.indexOf(q, i + 1);
  }
  return 1; // somewhere inside a word
}

/**
 * Case-insensitive. Every word typed must appear in the label or hint. Word-start matches of the first
 * word come first, then the rest; original order kept within each group.
 */
export function filterCommands<T extends { label: string; hint?: string; typing?: boolean }>(items: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items.filter((it) => !it.typing);
  const starts: T[] = []; const inside: T[] = [];
  for (const it of items) {
    const text = `${it.label} ${it.hint ?? ''}`;
    if (words.some((w) => rank(text, w) < 0)) continue;
    (rank(it.label, words[0]) === 0 ? starts : inside).push(it);
  }
  return [...starts, ...inside];
}
