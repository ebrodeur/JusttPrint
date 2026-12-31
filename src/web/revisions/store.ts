import { useSyncExternalStore } from 'react';
import { revisionsApi } from '../api';
import { onServerEvent } from '../page';

/*
 * Which models are revised and their current revision (fork; src/server/model-revisions.js), for
 * the "Rev 1.2" chips on cards and pages: loaded once, then again when revisions change.
 */

let revised: Record<string, string> = {};
let started = false;
let timer = 0;
const listeners = new Set<() => void>();

function reload() {
  revisionsApi.revisedModels().then(
    (next) => {
      revised = next || {};
      listeners.forEach((listener) => listener());
    },
    () => {}
  );
}

function startFollowing() {
  if (started) return;
  started = true;
  reload();
  const soon = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(reload, 500);
  };
  onServerEvent('revisions-changed', soon);
  onServerEvent('refresh-grid', soon);
}

const subscribe = (listener: () => void) => {
  startFollowing();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The model's current revision ("1.2"), or null when it is not revised. */
export function useRevisionOf(filePath: string | null | undefined): string | null {
  return useSyncExternalStore(subscribe, () => (filePath ? revised[filePath] || null : null));
}
