/**
 * The UI's color scheme: light, dark or the system's, saved as uiColorScheme under Settings → Theme,
 * each person their own. The accent is coral in both (tokens.css); the accent themes of 9.x
 * (uiTheme) are gone. A color theme (COLOR_THEMES, styles/color-themes.css) is saved in the same
 * setting: it is light or dark by design and recolors the tokens on top of that scheme.
 */

export type ColorScheme = 'dark' | 'light';

/** Color themes: each one's name, the scheme it builds on and its --jp-bg (the browser toolbar). */
export const COLOR_THEMES = {
  'print-farm': { label: 'Print Farm', scheme: 'dark', background: '#141414' },
  blueprint: { label: 'Blueprint', scheme: 'dark', background: '#0b1626' },
  'neon-night': { label: 'Neon Night', scheme: 'dark', background: '#0f0d17' },
  workshop: { label: 'Workshop', scheme: 'light', background: '#f4efe6' },
  nordic: { label: 'Nordic', scheme: 'light', background: '#eceff4' },
  forest: { label: 'Forest', scheme: 'light', background: '#eef2ee' }
} as const satisfies Record<string, { label: string; scheme: ColorScheme; background: string }>;
export type ColorThemeId = keyof typeof COLOR_THEMES;

export type ColorSchemePreference = ColorScheme | 'system' | ColorThemeId;

const isColorTheme = (value: unknown): value is ColorThemeId => typeof value === 'string' && Object.hasOwn(COLOR_THEMES, value);

/** Where the page remembers the scheme, so color-scheme.js can set it before the first paint. */
export const SCHEME_STORAGE_KEY = 'jp-color-scheme';

/** The browser toolbar's color for each scheme (tokens.css --jp-bg). */
export const SCHEME_BACKGROUNDS: Record<ColorScheme, string> = { light: '#eef1f5', dark: '#11161d' };

/** A saved preference, cleaned up: anything unknown is light (Bento is light first). */
export function schemePreference(value: unknown): ColorSchemePreference {
  return value === 'dark' || value === 'system' || isColorTheme(value) ? value : 'light';
}

/** The scheme a preference gives now: 'system' follows the computer's setting; a color theme has its own. */
export function resolveScheme(preference: ColorSchemePreference, systemPrefersLight: boolean): ColorScheme {
  if (preference === 'system') return systemPrefersLight ? 'light' : 'dark';
  if (isColorTheme(preference)) return COLOR_THEMES[preference].scheme;
  return preference;
}

const systemPrefersLight = () => typeof window === 'undefined' || !window.matchMedia?.('(prefers-color-scheme: dark)').matches;

let currentPreference: ColorSchemePreference = 'light';

/** The scheme on the page now. */
export function currentScheme(): ColorScheme {
  return document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light';
}

/** Set the color scheme and remember it for the next page load. */
export function applyColorScheme(value: unknown) {
  currentPreference = schemePreference(value);
  const scheme = resolveScheme(currentPreference, systemPrefersLight());
  const root = document.documentElement;
  root.dataset.colorScheme = scheme;
  if (isColorTheme(currentPreference)) root.dataset.colorTheme = currentPreference;
  else delete root.dataset.colorTheme;
  // The browser's toolbar and the phone's status bar match the page.
  const background = isColorTheme(currentPreference) ? COLOR_THEMES[currentPreference].background : SCHEME_BACKGROUNDS[scheme];
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  try {
    localStorage.setItem(SCHEME_STORAGE_KEY, currentPreference);
  } catch {
    // Private windows may refuse storage: the scheme still applies after the settings load.
  }
}

declare global {
  interface Window {
    applyColorScheme?: (preference: string) => void;
  }
}

if (typeof window !== 'undefined') {
  window.applyColorScheme = (preference) => applyColorScheme(preference);
  // "Match system" follows the computer switching between light and dark.
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (currentPreference === 'system') applyColorScheme('system');
  });
}
