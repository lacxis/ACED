const KEY = 'aced-device-id';
const VALID = /^[A-Za-z0-9_-]{22}$/;

let cached: string | null = null;

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); // 16 bytes → 22 chars
}

/** This device's stable id (22-char base64url), kept in localStorage; the server records clock syncs per device. */
export function getDeviceId(): string {
  if (cached) return cached;
  let id: string | null = null;
  try { id = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (!id || !VALID.test(id)) {
    id = newId();
    try { localStorage.setItem(KEY, id); } catch { /* keep it for this session only */ }
  }
  cached = id;
  return id;
}
