// Bundle budget check. Run after `npm run build`: node scripts/check-bundle.mjs
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIST = 'dist';
const ENTRY_BUDGET = 346_000; // bytes, minified entry chunk
const kB = (n) => `${(n / 1000).toFixed(1)} kB`;

const manifest = JSON.parse(readFileSync(join(DIST, '.vite', 'manifest.json'), 'utf8'));
const entry = Object.values(manifest).find((c) => c.isEntry && c.file.endsWith('.js'));
if (!entry) {
  console.error('check-bundle: no entry chunk in manifest');
  process.exit(1);
}

const size = (file) => statSync(join(DIST, file)).size;
const seen = new Set();
// What the first load needs: the entry, its static imports, their CSS and images (the logo). Fonts are
// left out on purpose: they are cached at runtime once used (the check below fails if they are precached).
const isFont = (f) => /\.woff2?$/.test(f);
const shellFiles = new Set();
(function walk(chunk) {
  if (seen.has(chunk.file)) return;
  seen.add(chunk.file);
  shellFiles.add(chunk.file);
  for (const f of [...(chunk.css ?? []), ...(chunk.assets ?? []).filter((a) => !isFont(a))]) shellFiles.add(f);
  for (const key of chunk.imports ?? []) walk(manifest[key]);
})(entry);

const entrySize = size(entry.file);
const initialTotal = [...seen].reduce((sum, f) => sum + size(f), 0);
console.log(`entry chunk ${entry.file}: ${entrySize} bytes (${kB(entrySize)}), budget ${ENTRY_BUDGET}`);
console.log(`initial JS (entry + static imports, ${seen.size} files): ${initialTotal} bytes (${kB(initialTotal)})`);

let failed = false;
if (entrySize > ENTRY_BUDGET) {
  console.error(`FAIL: entry chunk is ${entrySize - ENTRY_BUDGET} bytes over budget`);
  failed = true;
}

const jsFiles = readdirSync(join(DIST, 'assets')).filter((f) => f.endsWith('.js'));
// The Firebase client SDK's own error text mentions "firebase-admin"; that is not the package.
const SDK_MESSAGE = 'instead of "firebase-admin"';
for (const f of jsFiles) {
  if (readFileSync(join(DIST, 'assets', f), 'utf8').replaceAll(SDK_MESSAGE, '').includes('firebase-admin')) {
    console.error(`FAIL: client chunk assets/${f} contains "firebase-admin"`);
    failed = true;
  }
}

// The service worker precaches the app shell only: no fonts, no lazy route chunks.
const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
const urls = [...new Set([...sw.matchAll(/"url":"([^"]+)"/g)].map((m) => m[1]))];
const precacheBytes = urls.reduce((sum, u) => { try { return sum + size(u); } catch { return sum; } }, 0);
console.log(`precache: ${urls.length} entries, ${precacheBytes} bytes (${kB(precacheBytes)})`);
const lazy = Object.values(manifest).filter((c) => c.isDynamicEntry && !c.isEntry).map((c) => c.file);
for (const u of urls) {
  if (u.endsWith('.woff2') || u.endsWith('.woff') || lazy.includes(u)) {
    console.error(`FAIL: service worker precaches ${u} (fonts and lazy chunks load at runtime)`);
    failed = true;
  }
}
if (urls.length === 0) { console.error('FAIL: no precache entries found in dist/sw.js'); failed = true; }
// Everything the first load needs must be precached, or the app cannot start offline.
const precached = new Set(urls.map((u) => u.replace(/^\//, '')));
for (const f of shellFiles) {
  if (!precached.has(f)) {
    console.error(`FAIL: ${f} is loaded by the entry but not precached by the service worker`);
    failed = true;
  }
}
console.log(`shell files precached: ${[...shellFiles].filter((f) => precached.has(f)).length}/${shellFiles.size}`);

process.exit(failed ? 1 : 0);
