/**
 * Whether the replay page's timeline dock is folded down to its transport row
 * and scrubber (#5720), remembered between replays.
 *
 * A preference about how someone reads a replay, not a fact about one, so it
 * goes to `localStorage` under one key for every replay, as `unitMapRings.ts`
 * does for range rings.
 */

import { useSyncExternalStore } from "react";

const KEY = "coilbox.replayMap.dockFolded";

/** Parse a stored value. Only "on" is folded, so nobody having chosen is open. */
export function storedDockFolded(raw: string | null): boolean {
  return raw === "on";
}

function readStored(): boolean {
  try {
    return storedDockFolded(localStorage.getItem(KEY));
  } catch {
    // Storage unavailable (private mode or quota). It stays open.
    return false;
  }
}

const listeners = new Set<() => void>();
let current: boolean | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): boolean {
  if (current === undefined) current = readStored();
  return current;
}

/** The remembered choice, and a setter that remembers it. */
export function useDockFolded(): [boolean, (next: boolean) => void] {
  const folded = useSyncExternalStore(subscribe, snapshot);
  return [
    folded,
    (next) => {
      current = next;
      for (const listener of listeners) listener();
      try {
        localStorage.setItem(KEY, next ? "on" : "off");
      } catch {}
    },
  ];
}

/** For tests: forget what was chosen, as a reload of the page would. */
export function resetDockFoldedForTests(): void {
  current = undefined;
}
