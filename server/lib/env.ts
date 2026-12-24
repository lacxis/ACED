/** Server environment helpers: which site we are on, and which Firebase project we may touch. */

type Env = Record<string, string | undefined>;

/** The production Firebase project. Only the production Netlify context may use it. */
export const PRODUCTION_PROJECT = 'aced-attendance';

/**
 * Base URL for links in emails and invites. Netlify sets CONTEXT, URL (the site's main
 * address) and DEPLOY_PRIME_URL (this deploy's address). A preview links to itself;
 * production links to the main address. Locally: http://localhost:8888.
 */
export function siteUrl(env: Env = process.env): string {
  const url = env.CONTEXT === 'production'
    ? env.URL || env.DEPLOY_PRIME_URL
    : env.DEPLOY_PRIME_URL || env.URL;
  return (url || 'http://localhost:8888').replace(/\/+$/, '');
}

/**
 * Refuse to start a deploy preview, branch deploy or `netlify dev` against the production
 * database. Throws a plain Error (the handler logs it and answers 500 'server').
 * With CONTEXT unset (scripts, unit tests) nothing is checked.
 */
export function assertSafeProject(projectId: unknown, env: Env = process.env): void {
  const context = env.CONTEXT;
  if (context && context !== 'production' && projectId === PRODUCTION_PROJECT) {
    throw new Error(
      `config error: the ${context} context must not use the production Firebase project (${PRODUCTION_PROJECT}). ` +
      'Set FIREBASE_SERVICE_ACCOUNT and FIREBASE_DB_URL for this context to the test project.',
    );
  }
}
