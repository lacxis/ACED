import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { VitePWA } from 'vite-plugin-pwa';

// Netlify sets CONTEXT during builds: production, deploy-preview, branch-deploy (or dev for
// `netlify dev`). Only a production build may fall back to the committed production Firebase
// config; any other Netlify build must bring its own VITE_FB_* (the test project) or it fails
// here, so a preview can never talk to the live database. Locally CONTEXT is unset.
const REQUIRED = ['VITE_FB_API_KEY', 'VITE_FB_AUTH_DOMAIN', 'VITE_FB_DATABASE_URL', 'VITE_FB_PROJECT_ID', 'VITE_FB_APP_ID'];

export default defineConfig(({ mode }) => {
  const context = process.env.CONTEXT ?? '';
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  if (context && context !== 'production') {
    const missing = REQUIRED.filter((k) => !env[k]);
    if (missing.length) {
      throw new Error(`Netlify ${context} build: set ${missing.join(', ')} to the TEST Firebase project for this context (see docs/setup/environments.md).`);
    }
    if (env.VITE_FB_PROJECT_ID === 'aced-attendance') {
      throw new Error(`Netlify ${context} build: VITE_FB_PROJECT_ID is the production project. Use the test project for this context.`);
    }
  }
  return {
    plugins: [
      react(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'prompt',
        injectRegister: false,
        manifest: {
          name: 'ACED Attendance',
          short_name: 'ACED',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          theme_color: '#0b1b4d',
          background_color: '#050a1f',
          icons: [
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'maskable-icon-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          // Press and hold the installed icon (Android): straight to the most-used screens.
          shortcuts: [
            { name: 'Clock in', short_name: 'Clock in', url: '/?from=shortcut', icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] },
            { name: 'Plan leave', short_name: 'Leave', url: '/leave?from=shortcut', icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] },
            { name: 'My month', short_name: 'My month', url: '/month?from=shortcut', icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] },
          ],
        },
        // Shell only: index.html, the entry and its static vendor chunks, entry CSS, the logo, icons. Everything else
        // under /assets (lazy screens, fonts) is cached at runtime by src/sw.ts once it is used.
        injectManifest: {
          globPatterns: ['index.html', 'assets/index-*.{js,css}', 'assets/react-*.js', 'assets/firebase-*.js', 'assets/aced-logo-*.webp', '*.{svg,png}'],
          globIgnores: ['**/*.map'],
        },
      }),
    ],
    resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
    define: { __BUILD_CONTEXT__: JSON.stringify(context) },
    test: {
      exclude: ['rules/**', 'node_modules/**'],
      // UI and data-layer tests need a DOM; everything else stays in node.
      environmentMatchGlobs: [
        ['src/ui/**/*.test.tsx', 'jsdom'],
        ['src/data/**/*.test.tsx', 'jsdom'],
        ['src/features/**/*.test.tsx', 'jsdom'],
      ],
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      manifest: true,
      rollupOptions: {
        output: {
          // Vendor code in its own long-cached chunks; the entry chunk keeps only app code.
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            // Messaging is only loaded when someone turns notifications on, so it stays out of the start-up chunk.
            if (/node_modules[\\/](@firebase[\\/](messaging|installations)|firebase[\\/]messaging)[\\/]/.test(id)) return undefined;
            if (/node_modules[\\/](firebase|@firebase)[\\/]/.test(id)) return 'firebase';
            if (/node_modules[\\/](react|react-dom|react-router|react-router-dom|@remix-run|scheduler)[\\/]/.test(id)) return 'react';
            return undefined;
          },
        },
      },
    },
  };
});
