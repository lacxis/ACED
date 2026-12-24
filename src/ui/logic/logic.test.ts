import { describe, it, expect } from 'vitest';
import { createHold } from './hold';
import { swipeOutcome, SWIPE_THRESHOLD } from './swipe';
import { monthGrid } from './calendar';
import { filterCommands } from './commandFilter';

describe('createHold', () => {
  it('hold completes at 800ms', () => {
    let t = 0;
    const h = createHold(800, () => t);
    h.start();
    t = 400;
    expect(h.progress()).toBeCloseTo(0.5);
    t = 800;
    expect(h.progress()).toBe(1);
    expect(h.release()).toBe('complete');
  });

  it('release early cancels', () => {
    let t = 0;
    const h = createHold(800, () => t);
    h.start();
    t = 799;
    expect(h.release()).toBe('cancel');
    expect(h.progress()).toBe(0);
  });

  it('release without start cancels and progress is clamped', () => {
    let t = 0;
    const h = createHold(800, () => t);
    expect(h.release()).toBe('cancel');
    h.start();
    t = 5000;
    expect(h.progress()).toBe(1);
  });
});

describe('swipeOutcome', () => {
  it('swipe past threshold approves', () => {
    expect(SWIPE_THRESHOLD).toBe(0.35);
    expect(swipeOutcome(120, 300)).toBe('approve');
    expect(swipeOutcome(-120, 300)).toBe('decline');
  });
  it('short swipe does nothing', () => {
    expect(swipeOutcome(60, 300)).toBeNull();
    expect(swipeOutcome(-60, 300)).toBeNull();
    expect(swipeOutcome(500, 0)).toBeNull();
  });
});

describe('monthGrid', () => {
  it('month grid for 2026-12 starts Mon 30 Nov', () => {
    const g = monthGrid('2026-12', 1);
    expect(g).toHaveLength(42);
    expect(g[0]).toEqual({ date: '2026-11-30', inMonth: false });
    expect(g[1]).toEqual({ date: '2026-12-01', inMonth: true });
    expect(g[41].date).toBe('2027-01-10');
    expect(g.filter((c) => c.inMonth)).toHaveLength(31);
  });
});

describe('filterCommands', () => {
  const mk = (label: string) => ({ id: label, label, run: () => {} });
  it('command filter prefers word starts', () => {
    const out = filterCommands([mk('Settle'), mk('Leave planner'), mk('Other')], 'le');
    expect(out.map((i) => i.label)).toEqual(['Leave planner', 'Settle']);
  });
  it('keeps order stable and returns all for empty query', () => {
    const items = [mk('Beta'), mk('Alpha'), mk('Gamma')];
    expect(filterCommands(items, '').map((i) => i.label)).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(filterCommands(items, 'A').map((i) => i.label)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });
});
