import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';

/**
 * Firebase web config is PUBLIC by design — these keys identify the project,
 * they are not secrets. Security is enforced entirely by the Realtime Database
 * rules (see database.rules.json), never by hiding this config.
 *
 * Which project a build talks to:
 *  - VITE_FB_* set (e.g. .env.local, or Netlify env vars for previews): that project.
 *  - Production build (Netlify CONTEXT=production) or a local build with nothing set:
 *    the committed production config below.
 *  - Any other Netlify build (deploy preview, branch deploy, dev) never falls back to
 *    production: vite.config.ts fails the build unless VITE_FB_* name the test project.
 */
const env = import.meta.env;
const context = typeof __BUILD_CONTEXT__ === 'string' ? __BUILD_CONTEXT__ : '';
const mayUseProduction = context === '' || context === 'production';

const PRODUCTION = {
  apiKey: 'AIzaSyAso9aBx4r3wm9vLjwPOKL_9pPADgUKCuw',
  authDomain: 'aced-attendance.firebaseapp.com',
  databaseURL: 'https://aced-attendance-default-rtdb.firebaseio.com',
  projectId: 'aced-attendance',
  storageBucket: 'aced-attendance.firebasestorage.app',
  messagingSenderId: '761035694486',
  appId: '1:761035694486:web:168baa3b39baa53688bdb7',
};
const pick = (v: string | undefined, prod: string) => v || (mayUseProduction ? prod : '');

export const firebaseConfig = {
  apiKey: pick(env.VITE_FB_API_KEY, PRODUCTION.apiKey),
  authDomain: pick(env.VITE_FB_AUTH_DOMAIN, PRODUCTION.authDomain),
  databaseURL: pick(env.VITE_FB_DATABASE_URL, PRODUCTION.databaseURL),
  projectId: pick(env.VITE_FB_PROJECT_ID, PRODUCTION.projectId),
  storageBucket: pick(env.VITE_FB_STORAGE_BUCKET, PRODUCTION.storageBucket),
  messagingSenderId: pick(env.VITE_FB_MESSAGING_SENDER_ID, PRODUCTION.messagingSenderId),
  appId: pick(env.VITE_FB_APP_ID, PRODUCTION.appId),
};

if (!firebaseConfig.databaseURL || !firebaseConfig.projectId) {
  // Unreachable on Netlify (the build fails first); a clear message beats a blank page.
  throw new Error(`No Firebase config for this ${context || 'local'} build: set the VITE_FB_* variables to the test project.`);
}

// Live unless explicitly disabled (VITE_FIREBASE_ENABLED=false) for a design-only preview.
export const FIREBASE_ENABLED = env.VITE_FIREBASE_ENABLED !== 'false';

export const app: FirebaseApp = initializeApp(firebaseConfig);
// initializeAuth instead of getAuth: getAuth also loads the popup/redirect resolver (Google's gapi
// script, an extra download on first load). Sign-in is email and password only, so it is not needed.
export const auth: Auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
export const db: Database = getDatabase(app);
