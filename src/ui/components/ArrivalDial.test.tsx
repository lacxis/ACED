import { describe, expect, it } from 'vitest';
import { placeArrivals, type Arrival } from './ArrivalDial';

const a = (id: string, at: number): Arrival => ({ id, name: id, at, kind: 'in' });

describe('placeArrivals', () => {
  it('keeps the time and steps people who came together inwards', () => {
    const p = placeArrivals([a('c', 540), a('a', 480), a('b', 482)]);
    expect(p.map((x) => [x.id, x.min])).toEqual([['a', 480], ['b', 482], ['c', 540]]);
    expect(p[1].r).toBeLessThan(p[0].r);
    expect(p[2].r).toBe(p[0].r);
  });
  it('never hides anyone when 27 people arrive within 70 minutes', () => {
    const p = placeArrivals(Array.from({ length: 27 }, (_, i) => a(String(i), 455 + Math.round(i * 2.6))));
    const pos = p.map((x) => { const t = ((x.min - 420) / 720) * Math.PI * 2; return [x.r * Math.cos(t), x.r * Math.sin(t)]; });
    const near = Math.min(...pos.flatMap((m, i) => pos.slice(i + 1).map((n) => Math.hypot(m[0] - n[0], m[1] - n[1]))));
    expect(near).toBeGreaterThan(8.8); // dots are 8.8 wide
  });
  it('holds very early and very late arrivals at the ends of the dial', () => {
    expect(placeArrivals([a('x', 300), a('y', 1200)]).map((x) => x.min)).toEqual([420, 1139]);
  });
});
