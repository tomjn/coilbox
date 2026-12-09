/**
 * Whether the replay's 3D map draws the map's own features, its trees and
 * rocks (#5840), remembered between visits as `unitMapDrawings.ts` does for
 * its switch. Wrecks are drawn either way, as they are part of the match.
 *
 * A preference about how someone reads a map, not a fact about one replay, so
 * it goes to `localStorage` under one key for every replay. It starts on.
 */

import { useSyncExternalStore } from "react";

const KEY = "coilbox.replayMap.mapFeatures";

/** Parse a stored value. Only "off" is off, so nobody having chosen is on. */
export function storedMapFeatures(raw: string | null): boolean {
  return raw !== "off";
}

const listeners = new Set<() => void>();
let current: boolean | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): boolean {
  if (current === undefined) {
    try {
      current = storedMapFeatures(localStorage.getItem(KEY));
    } catch {
      // Storage unavailable (private mode or quota). It stays on.
      current = true;
    }
  }
  return current;
}

/** The remembered Map features choice, and a setter that remembers it. */
export function useUnitMapFeatures(): [boolean, (next: boolean) => void] {
  const on = useSyncExternalStore(subscribe, snapshot);
  return [
    on,
    (next) => {
      current = next;
      for (const listener of listeners) listener();
      try {
        localStorage.setItem(KEY, next ? "on" : "off");
      } catch {}
    },
  ];
}

/** For tests: forget what was chosen, as a fresh session would. */
export function resetMapFeaturesForTests(): void {
  current = undefined;
}
