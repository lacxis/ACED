export interface Geofence { enabled: boolean; lat: number; lng: number; radiusM: number; label?: string }
export interface Position { lat: number; lng: number; accuracy?: number }

/** Great-circle distance in metres (haversine). */
export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Is this reading inside the fence? The GPS accuracy radius is given the benefit of
 * the doubt (so a slightly-off fix near the edge isn't falsely rejected).
 */
export function evaluateGeofence(pos: Position, gf: Pick<Geofence, 'lat' | 'lng' | 'radiusM'>): { distance: number; within: boolean } {
  const d = distanceMeters(pos.lat, pos.lng, gf.lat, gf.lng);
  const margin = pos.accuracy ?? 0;
  return { distance: Math.round(d), within: d - margin <= gf.radiusM };
}

/** Promise wrapper over the browser Geolocation API. Rejects if denied/unavailable. */
export function getPosition(timeout = 12000): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) { reject(new Error('unsupported')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout, maximumAge: 0 },
    );
  });
}
