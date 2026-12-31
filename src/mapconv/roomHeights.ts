/**
 * How high the ground of a map with rooms is, as `heights.rs` makes it. The 3D view has it for what
 * stands on the ground, and draws the rooms at it.
 */

import type { FeatureGround } from "@/lib/mapFeatures/featuresLayer";
import type { MapPoint } from "./mapDoc";
import { DROP, FLOOR, type RoomGrid, SOLID, stateAt } from "./roomGrid";
import { type Below, DROP_BOTTOM } from "./roomGround";

/** How much higher than the floors solid is, in elmos: `RIDGE` in `heights.rs`. */
export const SOLID_TOP = 48;
/** How far the floors are over their height, so that flat ground under them does not show. */
export const OVER = 1;
/** How far the bottom of a drop is below the floors at least: `LEAST_DROP` in `heights.rs`. */
const LEAST_DROP = 48;

/** The lowest ground of the land that the view draws, in elmos. */
export function lowestOf({ field, minHeight, maxHeight }: FeatureGround) {
  let least = 1;
  for (const one of field.samples) if (one < least) least = one;
  return minHeight + least * (maxHeight - minHeight);
}

/** The height of the bottom of the drops, in elmos, on a map whose lowest ground is at `lowest`. */
export function dropBottom(
  { state }: Pick<RoomGrid, "state">,
  height: number,
  lowest: number,
): number {
  const most = state.includes(FLOOR) ? height - LEAST_DROP : height;
  return Math.min(Math.max(DROP_BOTTOM, lowest), most);
}

/** Where the ground of rooms is. */
export interface RoomLevels {
  grid: RoomGrid;
  /** The height of the floors, in elmos. */
  height: number;
  /** That of the bottom of the drops. */
  bottom: number;
  below: Below;
}

/** The height of the ground with the rooms on it. `lift` is how much higher than they are the rooms
 *  are drawn. */
export const groundWithRooms =
  (
    { grid, height, bottom, below }: RoomLevels,
    landAt: (at: MapPoint) => number,
    lift = 0,
  ) =>
  (at: MapPoint): number => {
    const state = stateAt(grid, at);
    if (state === FLOOR) return height + OVER + lift;
    if (state === SOLID) return height + SOLID_TOP + lift;
    if (state !== DROP) return landAt(at);
    // The land in a drop is that of the map, and nothing is drawn over it.
    return below === "land" ? bottom : bottom + lift;
  };
