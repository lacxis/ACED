export type SwRoute = 'precache' | 'navigate' | 'bypass';

const BYPASS_HOSTS = [/\.firebaseio\.com$/, /\.firebasedatabase\.app$/, /(^|\.)identitytoolkit\.googleapis\.com$/, /(^|\.)securetoken\.googleapis\.com$/];

/** Decides how the service worker treats a request. Pure so it can be tested without worker globals. */
export function shouldHandle(request: { url: string; method: string; mode: string }): SwRoute {
  if (request.method !== 'GET') return 'bypass';
  let url: URL;
  try { url = new URL(request.url); } catch { return 'bypass'; }
  if (url.pathname.startsWith('/.netlify/functions/')) return 'bypass';
  if (BYPASS_HOSTS.some((re) => re.test(url.hostname))) return 'bypass';
  if (request.mode === 'navigate') return 'navigate';
  return 'precache';
}

/**
 * Whether a response for an /assets/ URL may go into the runtime cache: only a real file. An error,
 * or an HTML page served under an asset URL (an SPA fallback after a deploy), must never be cached.
 */
export function cacheableAsset(response: Pick<Response, 'ok' | 'headers'>): boolean {
  return response.ok && !(response.headers.get('content-type') ?? '').toLowerCase().includes('text/html');
}
