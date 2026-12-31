/**
 * What Compile is given of the rooms of a map (issue #7503): the grid that `roomGrid.ts` works
 * out, and what each floor is laid with. `room_ground.rs` draws it and puts it on the heightmap.
 */

import type { Rooms } from "./mapDoc";
import { FLOOR, LAND, laidBy, roomGrid } from "./roomGrid";
import { isHall } from "./roomShapes";

/** What a floor is laid with, as `room_ground.rs` has it. That also has a second metal, 2, and
 *  hexagons, which add 4 to any of them. Issue #7505 lets an author choose those. */
export const LIGHT = 0;
export const DARK = 1;

/** The height of the bottom of a drop, in elmos. Where all ground of a map is higher, Rust takes
 *  the lowest of that. */
export const DROP_BOTTOM = 20;

export interface PlacedRooms {
  /** The project's folder. */
  folder: string;
  /** How many squares of 64 elmos there are from west to east, and from north to south. */
  across: number;
  down: number;
  /** Four for each square, as `RoomGrid.state`. */
  state: number[];
  /** What each of them is laid with. */
  floors: number[];
  /** How high the floors are, in elmos above the water. */
  height: number;
  drop: number;
  /** One of the styles in `scripts/indoor-kit/styles.mjs`. */
  style: string;
}

/** Whether any shape lays more than land. One of a kind that is not known yet lays nothing. */
export const hasLaidRooms = (rooms: Rooms | undefined) =>
  !!rooms?.shapes.some((shape) => laidBy(shape));

/** The rooms for a map of a size in elmos, or undefined where they lay nothing. */
export function placedRooms(
  rooms: Rooms | undefined,
  folder: string,
  size: { width: number; height: number },
): PlacedRooms | undefined {
  if (!rooms || !hasLaidRooms(rooms)) return undefined;
  const { across, down, state, shape } = roomGrid(rooms, size);
  if (state.every((one) => one === LAND)) return undefined;
  const isDark = rooms.shapes.map(isHall);
  return {
    ...{ folder, across, down, state: Array.from(state) },
    floors: Array.from(state, (one, n) =>
      one === FLOOR && isDark[shape[n]] ? DARK : LIGHT,
    ),
    ...{ height: rooms.height, drop: DROP_BOTTOM, style: "military" },
  };
}
