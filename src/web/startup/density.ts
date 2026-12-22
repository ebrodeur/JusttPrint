/**
 * Layout density: Comfortable (the standard sizes) or Compact (smaller cards, type and controls,
 * so more fits on a screen). Saved as uiDensity under Settings → Theme, each person their own.
 * Compact sets data-density="compact" on <html> (styles/density.css) and smaller model cards in
 * the grid (grid/layout.ts).
 */
import { useSyncExternalStore } from 'react';

export type Density = 'comfortable' | 'compact';

/** Where the page remembers the density, so color-scheme.js can set it before the first paint. */
export const DENSITY_STORAGE_KEY = 'jp-density';

/** A saved preference, cleaned up: anything unknown is comfortable. */
export function densityPreference(value: unknown): Density {
  return value === 'compact' ? 'compact' : 'comfortable';
}

let current: Density = typeof document === 'undefined' ? 'comfortable' : densityPreference(document.documentElement.dataset.density);
const listeners = new Set<() => void>();

/** The density on the page now. */
export function getDensity(): Density {
  return current;
}

/** The density, re-rendering when it changes (the grid lays out its cards again). */
export function useDensity(): Density {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getDensity);
}

/** Set the density and remember it for the next page load. */
export function applyDensity(value: unknown) {
  const next = densityPreference(value);
  if (next === 'compact') document.documentElement.dataset.density = 'compact';
  else delete document.documentElement.dataset.density;
  try {
    localStorage.setItem(DENSITY_STORAGE_KEY, next);
  } catch {
    // Private windows may refuse storage: the density still applies after the settings load.
  }
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}
