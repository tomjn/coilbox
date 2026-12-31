/**
 * What a mission may not put on an indoor map: a building in a wall, over a drop or in a doorway
 * (issue #7510). The map's own gadget refuses such a building to builders, and does not hear of
 * one that a mission makes.
 */

import { quarterAt } from "@/mapconv/roomQuarters";

/** What `mapconfig/coilbox_rooms.lua` in a map says, and whether the map's ground can change. The
 *  top of `lua/indoor-walls/luagaia/gadgets/coilbox_walls.lua` describes that file. */
export interface MapRooms {
  /** False for a map with `notDeformable`. No door moves on it. */
  deformable: boolean;
  /** Squares of 64 elmos. */
  across: number;
  down: number;
  /** A string for each row, with a letter for each quarter of a square: `s` for solid and `d`
   *  for a drop. */
  rows: string[];
  doors: MapDoor[];
}

export interface MapDoor {
  /** The id that a scenario's door names. */
  id: string | number;
  name?: string;
  /** The ends of its line. */
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  state: string;
}

/** Where a building stands, and its size in squares of 16 elmos before it is turned. */
export interface Building {
  x: number;
  z: number;
  facing: number;
  across: number;
  deep: number;
}

const SQUARE = 16;
/** How far to each side of a door's line nobody builds. */
const DOORWAY = 32;
/** What a square covers by less than this is free. */
const TOUCH = 0.5;
/** A place in each quarter of a square of 16, in squares. */
const SIDES = [
  [0.5, 0.1],
  [0.9, 0.5],
  [0.5, 0.9],
  [0.1, 0.5],
];

/** The middle of a building on one axis, as the engine puts it on its build grid. */
const snapped = (at: number, size: number) =>
  size % 2 === 1
    ? Math.floor(at / SQUARE) * SQUARE + SQUARE / 2
    : Math.floor((at + SQUARE / 2) / SQUARE) * SQUARE;

/** The middles of the squares under a building. */
function squaresUnder({ x, z, facing, across, deep }: Building) {
  const [wide, long] = facing % 2 === 1 ? [deep, across] : [across, deep];
  const west = snapped(x, wide) - (wide * SQUARE) / 2;
  const north = snapped(z, long) - (long * SQUARE) / 2;
  return Array.from({ length: wide * long }, (_, n) => ({
    x: west + ((n % wide) + 0.5) * SQUARE,
    z: north + (Math.floor(n / wide) + 0.5) * SQUARE,
  }));
}

/** Whether a square has a part in the opening of a door or right in front of it. */
function isInDoorway(door: MapDoor, square: { x: number; z: number }) {
  const [dx, dz] = [door.x2 - door.x1, door.z2 - door.z1];
  const long = Math.hypot(dx, dz);
  if (long < TOUCH) return false;
  const x = square.x - (door.x1 + door.x2) / 2;
  const z = square.z - (door.z1 + door.z2) / 2;
  const reach = ((SQUARE / 2) * (Math.abs(dx) + Math.abs(dz))) / long - TOUCH;
  return (
    Math.abs(x * dx + z * dz) / long < long / 2 + reach &&
    Math.abs(x * dz - z * dx) / long < DOORWAY + reach
  );
}

/** What a building stands in: a door, `"solid"` for a wall or a drop, or null for neither. */
export function builtInto(
  rooms: MapRooms,
  building: Building,
): MapDoor | "solid" | null {
  const squares = squaresUnder(building);
  const door = rooms.doors.find((one) =>
    squares.some((square) => isInDoorway(one, square)),
  );
  if (door) return door;
  const isBlocked = (x: number, z: number) => {
    const n = quarterAt(rooms, { x, z });
    const perRow = rooms.across * 4;
    const letter = rooms.rows[Math.floor(n / perRow)]?.[n % perRow];
    return letter === "s" || letter === "d";
  };
  return squares.some(({ x, z }) =>
    SIDES.some(([a, b]) =>
      isBlocked(x + (a - 0.5) * SQUARE, z + (b - 0.5) * SQUARE),
    ),
  )
    ? "solid"
    : null;
}
