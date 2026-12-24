/** WCAG 2.1 contrast ratio between two opaque hex colours (#rgb or #rrggbb). */
function channels(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`not a hex colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const a = luminance(hexA);
  const b = luminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The opaque hex colour seen when `color` (hex, or rgba()) is painted over the opaque hex `base`. */
export function flatten(color: string, base: string): string {
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color.trim());
  if (!m) return `#${channels(color).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const alpha = m[4] === undefined ? 1 : Number(m[4]);
  const under = channels(base);
  return `#${[m[1], m[2], m[3]].map((v, i) => Math.round(Number(v) * alpha + under[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
}
