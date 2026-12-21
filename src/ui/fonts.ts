import type { ThemeName } from './themes';

// Latin subset only, only the weights the design uses. Vite turns each dynamic import into its own
// chunk, so the theme that is not in use costs nothing until it is switched on.
const loaders: Record<ThemeName, () => Promise<unknown>> = {
  aurora: () => Promise.all([
    import('@fontsource/unbounded/latin-500.css'),
    import('@fontsource/unbounded/latin-600.css'),
    import('@fontsource/manrope/latin-400.css'),
    import('@fontsource/manrope/latin-500.css'),
    import('@fontsource/manrope/latin-600.css'),
    import('@fontsource/manrope/latin-700.css'),
  ]),
  linen: () => Promise.all([
    import('@fontsource/fraunces/latin-500.css'),
    import('@fontsource/fraunces/latin-600.css'),
    import('@fontsource/fraunces/latin-500-italic.css'),
    import('@fontsource/instrument-sans/latin-400.css'),
    import('@fontsource/instrument-sans/latin-500.css'),
    import('@fontsource/instrument-sans/latin-600.css'),
  ]),
};

const loaded = new Map<ThemeName, Promise<void>>();

export function loadThemeFonts(theme: ThemeName): Promise<void> {
  let p = loaded.get(theme);
  if (!p) {
    p = loaders[theme]().then(() => undefined);
    // A failed load (offline) must not poison the cache; fonts fall back to the system stack.
    p.catch(() => loaded.delete(theme));
    loaded.set(theme, p);
  }
  return p;
}
