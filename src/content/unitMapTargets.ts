/**
 * Whether the unit map draws lines to targets and to builder work, remembered
 * between visits (#5653), as `unitMapBars.ts` does for bars.
 *
 * A preference about how someone reads a map, not a fact about one replay, so
 * each goes to `localStorage` under one key for every replay. Both start off,
 * as a big fight has hundreds of lines.
 */

import { useSyncExternalStore } from "react";

/** Parse a stored value. Only "on" is on, so nobody having chosen is off. */
export function storedLines(raw: string | null): boolean {
  return raw === "on";
}

function storedSwitch(key: string) {
  const listeners = new Set<() => void>();
  let current: boolean | undefined;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const snapshot = (): boolean => {
    if (current === undefined) {
      try {
        current = storedLines(localStorage.getItem(key));
      } catch {
        // Storage unavailable (private mode or quota). They stay off.
        current = false;
      }
    }
    return current;
  };
  const set = (next: boolean) => {
    current = next;
    for (const listener of listeners) listener();
    try {
      localStorage.setItem(key, next ? "on" : "off");
    } catch {}
  };
  return {
    subscribe,
    snapshot,
    set,
    reset() {
      current = undefined;
    },
  };
}

const weapons = storedSwitch("coilbox.replayMap.targets");
const builders = storedSwitch("coilbox.replayMap.builderWork");

/** The remembered Targets switch, and a setter that remembers it. */
export function useUnitMapTargetLines(): [boolean, (next: boolean) => void] {
  return [
    useSyncExternalStore(weapons.subscribe, weapons.snapshot),
    weapons.set,
  ];
}

/** The remembered Builder work switch, and a setter that remembers it. */
export function useUnitMapBuilderLines(): [boolean, (next: boolean) => void] {
  return [
    useSyncExternalStore(builders.subscribe, builders.snapshot),
    builders.set,
  ];
}

/** For tests: forget what was chosen, as a fresh session would. */
export function resetTargetLinesForTests(): void {
  weapons.reset();
  builders.reset();
}
