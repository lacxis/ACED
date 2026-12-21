/** The gallery exists in dev and in Netlify previews, never in a production build (or a plain local build). */
export function galleryEnabled(env: { dev: boolean; context: string }): boolean {
  return env.dev || (env.context !== '' && env.context !== 'production');
}
