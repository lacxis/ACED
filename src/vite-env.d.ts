/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Netlify's CONTEXT at build time ('production', 'deploy-preview', 'branch-deploy', 'dev'), or '' locally. */
declare const __BUILD_CONTEXT__: string;
