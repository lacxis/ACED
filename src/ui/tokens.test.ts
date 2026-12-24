import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { contrastRatio, flatten } from './contrast';
import { themeForScheme } from './themes';

const REF_PATH = 'C:\\Users\\hp\\projects-review\\design-concepts\\aced-v2\\style.css';
const css = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');

const norm = (v: string) => v.replace(/\s+/g, '').toLowerCase();

/** Custom properties declared in the first block whose selector matches `selector` (regex source). */
function block(text: string, selector: string): Record<string, string> {
  const m = new RegExp(`(?:^|[}\\s])${selector}\\s*\\{([^}]*)\\}`).exec(text);
  if (!m) throw new Error(`no block for ${selector}`);
  const out: Record<string, string> = {};
  for (const decl of m[1].split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const k = decl.slice(0, i).trim();
    if (k.startsWith('--')) out[k] = norm(decl.slice(i + 1));
  }
  return out;
}

const THEME_KEYS = ['--bg', '--bg2', '--panel', '--panel2', '--line', '--ink', '--ink2', '--ink3', '--acc', '--accInk',
  '--r', '--r2', '--fd', '--fb', '--shadow', '--blur', '--dispW', '--track', '--band'];

/*
 * Values copied from the reference (aced-v2/style.css) so the check still runs where the file is absent (CI).
 * Measured AA failures (see "contrast" tests): Linen --acc #c8560a with --accInk #fff is 4.38:1 (< 4.5).
 * It is darkened minimally to ADJUSTED_LINEN_ACC; every other token equals the reference.
 */
const ADJUSTED_LINEN_ACC = '#c4540a';
const COPIED = {
  aurora: {
    '--bg': '#050a1f', '--bg2': '#0a1435', '--panel': 'rgba(255,255,255,.055)', '--panel2': 'rgba(255,255,255,.09)',
    '--line': 'rgba(255,255,255,.12)', '--ink': '#eef1ff', '--ink2': '#a9b2d6', '--ink3': '#6f79a3', '--acc': '#ff8a2a',
    '--accInk': '#1a0d00', '--r': '22px', '--r2': '14px', '--fd': "'Unbounded',sans-serif", '--fb': "'Manrope',sans-serif",
    '--shadow': '0 30px 80px -30px rgba(0,0,0,.8)', '--blur': 'blur(18px)', '--dispW': '600',
    '--track': 'rgba(255,255,255,.08)', '--band': 'rgba(255,255,255,.14)',
  },
  linen: {
    '--bg': '#f3ede2', '--bg2': '#ebe3d4', '--panel': '#fffaf2', '--panel2': '#f6efe2', '--line': '#d8ccb7', '--ink': '#1f1a14',
    '--ink2': '#5d5446', '--ink3': '#8f8471', '--acc': '#c8560a', '--accInk': '#fff', '--r': '4px', '--r2': '3px',
    '--fd': "'Fraunces',serif", '--fb': "'Instrument Sans',sans-serif", '--shadow': 'none', '--blur': 'none', '--dispW': '500',
    '--track': '#e6dccb', '--band': '#cdbfa6',
  },
} as const;

const aurora = block(css, ':root\\[data-theme="dark"\\] \\.ui-new');
const linen = block(css, ':root\\[data-theme="light"\\] \\.ui-new');
const root = block(css, ':root');

const refText = existsSync(REF_PATH) ? readFileSync(REF_PATH, 'utf8') : null;
if (!refText) console.warn(`[tokens.test] reference ${REF_PATH} not found; checking against copied values only`);

function expected(skin: 'aurora' | 'linen') {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(COPIED[skin])) e[k] = norm(v);
  if (skin === 'linen') e['--acc'] = ADJUSTED_LINEN_ACC;
  return e;
}

const auroraC = block(css, '\\.ui-new\\.ui-new\\.ui-new\\[data-theme="dark"\\]');
const linenC = block(css, '\\.ui-new\\.ui-new\\.ui-new\\[data-theme="light"\\]');

describe('theme tokens', () => {
  it('container-scoped theme rules carry the same values as the root-scoped ones', () => {
    expect(auroraC).toEqual(aurora);
    expect(linenC).toEqual(linen);
  });
  it('aurora tokens match reference', () => {
    const e = expected('aurora');
    for (const k of THEME_KEYS) expect(aurora[k], k).toBe(e[k]);
  });
  it('linen tokens match reference', () => {
    const e = expected('linen');
    for (const k of THEME_KEYS) expect(linen[k], k).toBe(e[k]);
  });
  it.skipIf(!refText)('copied values equal the reference file', () => {
    for (const skin of ['aurora', 'linen'] as const) {
      const ref = block(refText!, `\\.skin-${skin}`);
      for (const k of THEME_KEYS) expect(norm(COPIED[skin][k as keyof (typeof COPIED)['aurora']]), `${skin} ${k}`).toBe(ref[k]);
    }
  });
  it('status colours shared', () => {
    expect(root['--good']).toBe('#22b86a');
    expect(root['--warn']).toBe('#e9a00f');
    expect(root['--bad']).toBe('#e5484d');
    expect(root['--home']).toBe('#3d86ff');
    expect(root['--client']).toBe('#14a99a');
    expect(root['--leave']).toBe('#8a90a6');
    expect(root['--or']).toBe('#f07a1a');
  });
  it('navy is the brand navy in both themes', () => {
    expect(aurora['--navy']).toBe('#0b1b4d');
    expect(linen['--navy']).toBe('#0b1b4d');
  });
  it('spacing on 4px grid', () => {
    const px = [4, 8, 12, 16, 24, 32, 48, 72];
    px.forEach((v, i) => expect(root[`--s${i + 1}`]).toBe(`${v}px`));
  });
  it('type scale and motion tokens exist', () => {
    for (let i = 1; i <= 6; i++) expect(root[`--fs-${i}`], `--fs-${i}`).toBeTruthy();
    expect(root['--t-fast']).toBe('150ms');
    expect(root['--t-slow']).toBe('300ms');
    expect(root['--ease']).toBeTruthy();
  });
  it('old tokens are not redefined at :root', () => {
    for (const k of ['--line', '--ink', '--r', '--navy', '--bg']) expect(root[k], k).toBeUndefined();
  });
  it('contrast passes AA in both themes', () => {
    for (const [name, t] of [['aurora', aurora], ['linen', linen]] as const) {
      expect(contrastRatio(t['--ink'], t['--bg']), `${name} ink/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t['--ink2'], t['--bg']), `${name} ink2/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t['--accInk'], t['--acc']), `${name} accInk/acc`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(linen['--ink'], linen['--panel'])).toBeGreaterThanOrEqual(4.5);
  });
  it('out-of-month calendar days: plain --ink2 on the card passes AA in both themes', () => {
    for (const [name, t] of [['aurora', aurora], ['linen', linen]] as const) {
      const card = flatten(t['--panel'], t['--bg']); // the day has no background of its own
      expect(contrastRatio(t['--ink2'], card), `${name} ink2/panel`).toBeGreaterThanOrEqual(4.5);
    }
    const cal = readFileSync(resolve(__dirname, 'components/Calendar.css'), 'utf8');
    const out = /\.ui-cal__day--out\s*\{([^}]*)\}/.exec(cal)![1];
    expect(out).not.toMatch(/opacity/);
    expect(out).toMatch(/color:\s*var\(--ink2\)/);
    expect(out).toMatch(/background:\s*(none|transparent)/);
    expect(out).toMatch(/border-color:\s*transparent/);
  });
  it('the offline banner and toasts sit above the phone bottom nav (below 880 px)', () => {
    for (const [file, cls] of [['components/ConnectionBanner.css', 'ui-connection'], ['components/Toast.css', 'ui-toast-region']]) {
      const text = readFileSync(resolve(__dirname, file), 'utf8');
      const media = /@media \(max-width: 879\.98px\)\s*\{([\s\S]*?\})\s*\}/.exec(text);
      expect(media, file).not.toBeNull();
      expect(media![1]).toMatch(new RegExp(`\\.${cls}\\s*\\{[^}]*bottom:\\s*calc\\(76px \\+ env\\(safe-area-inset-bottom, 0px\\)\\)`));
    }
  });
  it('flatten composites a translucent colour over its background', () => {
    expect(flatten('rgba(255,255,255,.5)', '#000000')).toBe('#808080');
    expect(flatten('#123456', '#ffffff')).toBe('#123456');
  });
  it('only the measured failure differs from the reference', () => {
    // The reference Linen accent really fails; the adjusted one is the lightest-change fix that passes.
    expect(contrastRatio('#fff', COPIED.linen['--acc'])).toBeLessThan(4.5);
    expect(contrastRatio('#fff', ADJUSTED_LINEN_ACC)).toBeGreaterThanOrEqual(4.5);
  });
  it('contrastRatio is WCAG', () => {
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 5);
  });
  it('themeForScheme maps dark to aurora', () => {
    expect(themeForScheme('dark')).toBe('aurora');
    expect(themeForScheme('light')).toBe('linen');
  });
  it('reduced motion zeroes transitions', () => {
    const m = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/--t-fast:\s*0ms/);
    expect(m![1]).toMatch(/--t-slow:\s*0ms/);
  });
});
