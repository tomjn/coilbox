/**
 * What the walls gadgets of a map have to know of its rooms (issue #7516), beside what the ground
 * is. `room_walls.rs` writes it as `mapconfig/coilbox_rooms.lua`, and the top of
 * `lua/indoor-walls/luagaia/gadgets/coilbox_walls.lua` describes that file.
 */

import { DOOR_STATES } from "./mapDoc";
import { type RoomGrid, WALL_TOP } from "./roomGrid";
import type { RoomPieces } from "./roomPieces";

/** A door as a line across its opening. */
export interface WallDoor {
  id: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  state: string;
  /** How high the opening is, and how wide the way through, in elmos. */
  top: number;
  clear: number;
}

export interface PlacedWalls {
  /** For each quarter, as `RoomGrid.roofed`. */
  roofed: number[];
  /** How high the walls are above the floor, in elmos. */
  ceiling: number;
  doors: WallDoor[];
}

const STATES: readonly string[] = DOOR_STATES;

/** The walls of the rooms that a grid and its pieces were made from. */
export function placedWalls(
  { roofed, doors }: RoomGrid,
  { missing }: Pick<RoomPieces, "missing">,
): PlacedWalls {
  const bare = new Set(missing.map(({ door }) => door));
  return {
    ...{ roofed: Array.from(roofed), ceiling: WALL_TOP },
    doors: doors
      .filter(({ trouble }) => trouble !== "nowhere")
      .map(({ id, from, to, middle, state, top, clear }) => {
        // Through the middle of the frame, where the ground of a shut door is raised.
        const x = middle.x - (from.x + to.x) / 2;
        const z = middle.z - (from.z + to.z) / 2;
        return {
          ...{ id, x1: from.x + x, z1: from.z + z, x2: to.x + x, z2: to.z + z },
          // One with no frame has no leaf either, so it is an open way.
          state: STATES.includes(state) && !bare.has(id) ? state : "open",
          ...{ top, clear },
        };
      }),
  };
}
