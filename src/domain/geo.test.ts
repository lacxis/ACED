import { describe, it, expect } from 'vitest';
import { distanceMeters, evaluateGeofence } from './geo';

describe('distanceMeters', () => {
  it('is ~0 for the same point', () => {
    expect(distanceMeters(6.5244, 3.3792, 6.5244, 3.3792)).toBeLessThan(1);
  });
  it('matches a known short distance (~111 m per 0.001° of latitude)', () => {
    const d = distanceMeters(6.5244, 3.3792, 6.5254, 3.3792);
    expect(d).toBeGreaterThan(100);
    expect(d).toBeLessThan(125);
  });
});

describe('evaluateGeofence', () => {
  const office = { lat: 6.5244, lng: 3.3792, radiusM: 150 };
  it('accepts a reading inside the radius', () => {
    expect(evaluateGeofence({ lat: 6.5245, lng: 3.3793 }, office).within).toBe(true);
  });
  it('rejects a reading well outside the radius', () => {
    expect(evaluateGeofence({ lat: 6.6000, lng: 3.4000 }, office).within).toBe(false);
  });
  it('gives GPS accuracy the benefit of the doubt near the edge', () => {
    // ~200 m away but with a 100 m accuracy margin → treated as within 150 m
    const near = { lat: 6.5262, lng: 3.3792, accuracy: 100 };
    const r = evaluateGeofence(near, office);
    expect(r.distance).toBeGreaterThan(150);
    expect(r.within).toBe(true);
  });
});
