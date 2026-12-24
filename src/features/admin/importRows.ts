export interface ImportRow { firstName: string; lastName: string; email: string; department: string; position: string; gender: '' | 'male' | 'female' }

/** One CSV line, with "quoted, cells" kept whole. */
function cells(line: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c !== '"') cur += c; else if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  return [...out, cur.trim()];
}
const NAMES: Record<keyof ImportRow, string[]> = {
  firstName: ['firstname', 'first name', 'first'], lastName: ['lastname', 'last name', 'last', 'surname'], email: ['email', 'e-mail', 'work email'],
  department: ['department', 'dept'], position: ['position', 'role', 'title', 'job'], gender: ['gender'],
};
const ORDER: (keyof ImportRow)[] = ['firstName', 'lastName', 'email', 'department', 'position', 'gender'];

/** Lines typed as "first name, last name, email", or a CSV file with a heading row. */
export function parsePeople(text: string): ImportRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.replace(/[,\s]/g, ''));
  if (!lines.length) return [];
  const head = cells(lines[0]).map((h) => h.toLowerCase());
  const named = NAMES.email.some((n) => head.includes(n));
  const at = (k: keyof ImportRow) => (named ? head.findIndex((h) => NAMES[k].includes(h)) : ORDER.indexOf(k));
  return lines.slice(named ? 1 : 0).map((l) => {
    const c = cells(l); const get = (k: keyof ImportRow) => c[at(k)] ?? '';
    const g = get('gender').toLowerCase();
    return { firstName: get('firstName'), lastName: get('lastName'), email: get('email').toLowerCase(), department: get('department'), position: get('position'), gender: g.startsWith('f') ? 'female' : g.startsWith('m') ? 'male' : '' };
  });
}
