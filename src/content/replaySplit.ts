/**
 * How the replay page shares its width between the map and the panels in two
 * columns (#5723), and the rules for changing it.
 *
 * The choice is stored as the map's share of the width, so a split chosen in
 * one window reads the same in another. It is clamped each time it is drawn
 * and never written back for it, so a share squeezed by a narrow window comes
 * back when the window grows. Nothing stored is the even split the page had
 * before the divider. It goes to `localStorage` under one key for every
 * replay, as `replayDockFold.ts` does.
 */

import { useSyncExternalStore } from "react";

const KEY = "coilbox.replayPage.mapShare";

/**
 * The narrowest the map column goes: 36rem, the width at which the map card's
 * rail sits beside the map rather than under it (`@xl` in `ReplayMapRail`).
 */
export const MAP_MIN = 576;

/**
 * The narrowest the panels column goes: 28rem. The tab list wraps onto a
 * second line when it does not fit (#5744), and the unit table's name column (12rem) keeps room for a few numbers before
 * the table scrolls sideways, as it already does when it is wider than that.
 */
export const PANEL_MIN = 448;

/** How far one arrow press moves the divider, the same step as the member list's. */
export const KEY_STEP = 24;

/** The widest the map goes in `available` pixels. Never below its own minimum. */
export function maxMapWidth(available: number): number {
  return Math.max(MAP_MIN, available - PANEL_MIN);
}

/** Bring a map width inside the limits for `available` pixels of row. */
export function clampMapWidth(width: number, available: number): number {
  return Math.round(Math.min(Math.max(width, MAP_MIN), maxMapWidth(available)));
}

/**
 * The map's width for a stored share, or the even split when nothing is
 * stored or the stored value is not a share.
 */
export function mapWidthFor(share: number | null, available: number): number {
  const usable =
    share !== null && Number.isFinite(share) && share > 0 && share < 1;
  return clampMapWidth((usable ? share : 0.5) * available, available);
}

/**
 * The map's width after a key press on the divider, or null for a key it does
 * not use. The map is on the left, so the left arrow narrows it.
 */
export function stepMapWidth(
  width: number,
  key: string,
  available: number,
): number | null {
  switch (key) {
    case "ArrowLeft":
      return clampMapWidth(width - KEY_STEP, available);
    case "ArrowRight":
      return clampMapWidth(width + KEY_STEP, available);
    case "Home":
      return MAP_MIN;
    case "End":
      return maxMapWidth(available);
    default:
      return null;
  }
}

/** Parse a stored value. Anything that is not a share is nothing stored. */
export function storedMapShare(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n < 1 ? n : null;
}

function readStored(): number | null {
  try {
    return storedMapShare(localStorage.getItem(KEY));
  } catch {
    // Storage unavailable (private mode or quota). The even split.
    return null;
  }
}

const listeners = new Set<() => void>();
let current: number | null | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): number | null {
  if (current === undefined) current = readStored();
  return current;
}

/** The remembered share, and a setter that remembers it. Null is the even split. */
export function useMapShare(): [number | null, (next: number | null) => void] {
  const share = useSyncExternalStore(subscribe, snapshot);
  return [
    share,
    (next) => {
      current = next;
      for (const listener of listeners) listener();
      try {
        if (next === null) localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, String(next));
      } catch {}
    },
  ];
}

/** For tests: forget what was chosen, as a reload of the page would. */
export function resetMapShareForTests(): void {
  current = undefined;
}
