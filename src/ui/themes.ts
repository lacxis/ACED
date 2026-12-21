export type ThemeName = 'aurora' | 'linen';

/** The app's existing dark/light switch maps onto the two themes: dark is Aurora, light is Linen. */
export function themeForScheme(scheme: 'dark' | 'light'): ThemeName {
  return scheme === 'dark' ? 'aurora' : 'linen';
}
