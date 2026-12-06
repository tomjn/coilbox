/**
 * Whether the unit map draws shield circles and decloak circles, each
 * remembered between visits (#5651), as `unitMapRings.ts` does for range rings.
 *
 * A preference about how someone reads a map, not a fact about one replay, so
 * each goes to `localStorage` under one key for every replay. Both start off,
 * since a base full of shields would bury the units under circles.
 */

import { useMemo, useSyncExternalStore } from "react";
import type { ReplayTrackUnitType } from "./bindings";
import type { UnitCircles } from "./replayMapView/circles";

/** Parse a stored value. Only "on" is on, so nobody having chosen is off. */
export function storedCircles(raw: string | null): boolean {
  return raw === "on";
}

function createSwitch(key: string) {
  const listeners = new Set<() => void>();
  let current: boolean | undefined;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const snapshot = (): boolean => {
    if (current === undefined) {
      try {
        current = storedCircles(localStorage.getItem(key));
      } catch {
        // Storage unavailable (private mode or quota). It stays off.
        current = false;
      }
    }
    return current;
  };
  const use = (): [boolean, (next: boolean) => void] => {
    const on = useSyncExternalStore(subscribe, snapshot);
    return [
      on,
      (next) => {
        current = next;
        for (const listener of listeners) listener();
        try {
          localStorage.setItem(key, next ? "on" : "off");
        } catch {}
      },
    ];
  };
  return { use, reset: () => (current = undefined) };
}

const shields = createSwitch("coilbox.replayMap.shields");
const cloak = createSwitch("coilbox.replayMap.cloakRadius");

/** The remembered Shields choice, and a setter that remembers it. */
export const useUnitMapShields = shields.use;
/** The remembered Cloak radius choice, and a setter that remembers it. */
export const useUnitMapCloakRadius = cloak.use;

/** What the painters draw for these choices, or null with both off. The same
 *  object while nothing changes, so the painters draw again only on a change. */
export function useUnitCircles(
  types: readonly ReplayTrackUnitType[],
  shieldsOn: boolean,
  cloakOn: boolean,
): UnitCircles | null {
  return useMemo(
    () =>
      shieldsOn || cloakOn
        ? { types, shields: shieldsOn, cloak: cloakOn }
        : null,
    [types, shieldsOn, cloakOn],
  );
}

/** For tests: forget what was chosen, as a fresh session would. */
export function resetCirclesForTests(): void {
  shields.reset();
  cloak.reset();
}
