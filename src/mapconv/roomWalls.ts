/**
 * What the walls gadgets of a map have to know of its rooms (issue #7516), beside what the ground
 * is. `room_walls.rs` writes it as `mapconfig/coilbox_rooms.lua`, and the top of
 * `lua/indoor-walls/luagaia/gadgets/coilbox_walls.lua` describes that file.
 */

import type { PlacedFeature } from "@/lego/indoorPieces";
import { DOOR_STATES } from "./mapDoc";
import { type RoomGrid, WALL_TOP } from "./roomGrid";
import type { DoorMade, RoomPieces } from "./roomPieces";

/** What a door can show, by the names that `coilbox_walls_doors.lua` has for it. The last three are
 *  its lamps. */
export type DoorPart = "leaf" | "bar" | "open" | "shut" | "broken";

/** A door as a line across its opening. */
export interface WallDoor {
  id: string;
  name?: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  state: string;
  /** How high the opening is, and how wide the way through, in elmos. */
  top: number;
  clear: number;
  /** The ground that rises when it shuts, by its corners in order, and its features. A door
   *  without them never moves. */
  leaf?: [number, number][];
  parts?: Record<DoorPart, Pick<PlacedFeature, "name" | "x" | "z">>;
}

export interface PlacedWalls {
  /** For each quarter, as `RoomGrid.roofed`. */
  roofed: number[];
  /** How high the walls are above the floor, in elmos. */
  ceiling: number;
  doors: WallDoor[];
}

const STATES: readonly string[] = DOOR_STATES;

/** What of a door moves. */
function movingOf({ name, leaf, parts }: DoorMade) {
  const at = ({ name, x, z }: PlacedFeature) => ({ name, x, z });
  const { open, shut, broken } = parts.lamps;
  return {
    ...(name !== undefined && { name }),
    leaf: leaf.map(({ x, z }): [number, number] => [x, z]),
    parts: {
      ...{ leaf: at(parts.leaf), bar: at(parts.bar) },
      ...{ open: at(open), shut: at(shut), broken: at(broken) },
    },
  };
}

/** The walls of the rooms that a grid and its pieces were made from. */
export function placedWalls(
  { roofed, doors }: RoomGrid,
  { doors: made }: Pick<RoomPieces, "doors">,
): PlacedWalls {
  const moving = new Map(made.map((door) => [door.id, movingOf(door)]));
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
          state: STATES.includes(state) && moving.has(id) ? state : "open",
          ...{ top, clear, ...moving.get(id) },
        };
      }),
  };
}
