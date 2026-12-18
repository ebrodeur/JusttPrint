/**
 * What a click and a double-click on a model card do (Settings → Appearance → Mouse Clicks),
 * kept per person (`cardClicks`, JSON `{ single, double }`). Ctrl/Cmd- and Shift-clicks and
 * clicks while choosing (Select) are not affected.
 */
import { useSyncExternalStore } from 'react';
import { settings } from '../api';

export type ClickAction = 'none' | 'select' | 'details' | 'view';

export interface ClickPref {
  single: ClickAction;
  double: ClickAction;
}

export const CLICK_ACTIONS: { id: ClickAction; label: string; hint: string }[] = [
  { id: 'none', label: 'Disabled', hint: 'Nothing happens.' },
  { id: 'select', label: 'Select', hint: 'Selects the model and shows it in the details sidebar (its page when the sidebar is off).' },
  { id: 'details', label: 'View details', hint: "Opens the model's page." },
  { id: 'view', label: 'View model', hint: 'Opens the 3D preview of its shapes.' }
];

export const DEFAULT_CLICKS: ClickPref = { single: 'select', double: 'view' };

const KEY = 'cardClicks';
const isAction = (value: unknown): value is ClickAction => CLICK_ACTIONS.some((action) => action.id === value);

/** A saved value (JSON or an object) as a whole choice; anything missing or unknown is the default. */
export function parseClickPref(value: unknown): ClickPref {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (_) {
      raw = null;
    }
  }
  const given = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    single: isAction(given.single) ? given.single : DEFAULT_CLICKS.single,
    double: isAction(given.double) ? given.double : DEFAULT_CLICKS.double
  };
}

/**
 * Whether a click must wait to see if a second one follows: only when it leaves the grid (a page
 * or the preview) and a double-click does something else. Select runs at once; a double-click
 * after it still does its own action.
 */
export function waitsForDouble(pref: ClickPref): boolean {
  return (pref.single === 'details' || pref.single === 'view') && pref.double !== 'none' && pref.double !== pref.single;
}

let current: ClickPref = { ...DEFAULT_CLICKS };
const listeners = new Set<() => void>();

export const clickPref = () => current;

export function setClickPref(next: ClickPref) {
  current = parseClickPref(next);
  listeners.forEach((listener) => listener());
  return settings.save(KEY, JSON.stringify(current)).catch((error) => console.error('Error saving the mouse click setting:', error));
}

/** Read the saved choice (once, at startup). */
export async function loadClickPref() {
  try {
    current = parseClickPref(await settings.get<string | null>(KEY));
  } catch (_) {
    current = { ...DEFAULT_CLICKS };
  }
  listeners.forEach((listener) => listener());
}

export function useClickPref(): ClickPref {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current
  );
}
