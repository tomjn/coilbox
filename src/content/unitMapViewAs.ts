/**
 * Which side the unit map draws the match as seen by (#5748), shared by the
 * flat map and the 3D view so one choice holds in both modes.
 *
 * Unlike the rail's switches it is not kept in `localStorage`. A side is a
 * fact about one match, and "Team 2" in the next replay is somebody else, so a
 * fresh session starts with everyone.
 */

import { useSyncExternalStore } from "react";
import type { ReplayTrackHandle } from "./replayTrack";

const listeners = new Set<() => void>();
let current: number | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Set the ally team to view the match as, or null for everyone. */
export function setViewAs(next: number | null): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

const never = () => () => {};
const noSight = () => false;

/** Whether `handle`'s track says which sides saw each unit. False until a
 *  window with sight arrives, and always for a track without it. */
export function useTrackHasSight(handle: ReplayTrackHandle | null): boolean {
  return useSyncExternalStore(
    handle ? handle.subscribe : never,
    handle ? handle.hasSight : noSight,
  );
}

/**
 * The ally team to draw `handle`'s match as seen by, or null for everyone. Null
 * too when the track has no sight, or the chosen side is not in this match.
 */
export function useViewAs(handle: ReplayTrackHandle | null): number | null {
  const chosen = useSyncExternalStore(subscribe, () => current);
  const sight = useTrackHasSight(handle);
  if (!handle || !sight || chosen === null) return null;
  return handle.header.teams.some((team) => team.allyTeam === chosen)
    ? chosen
    : null;
}

/** For tests: forget what was chosen, as a fresh session would. */
export function resetViewAsForTests(): void {
  current = null;
}
