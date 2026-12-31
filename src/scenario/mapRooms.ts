/**
 * What a mission may not put on an indoor map: a building in a wall, over a drop or in a doorway
 * (issue #7510). The map's own gadget refuses such a building to builders, and does not hear of
 * one that a mission makes.
 *
 * And what the editor calls the doors of a map. `readMapRooms.ts` reads them.
 */

import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";
import { quarterAt } from "@/mapconv/roomQuarters";
import type { ScenarioDoor } from "./model";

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
  /** How wide the way through is, in elmos. The length of the line if left out. */
  clear?: number;
  /** False for one without leaves, which is an open way for good. */
  moves?: boolean;
}

const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

function parseDoor(raw: unknown): MapDoor | null {
  const door = record(raw);
  if (!door) return null;
  const { id, name, x1, z1, x2, z2, state, clear } = door;
  if (typeof id !== "string" && typeof id !== "number") return null;
  if (![x1, z1, x2, z2].every(isNumber)) return null;
  return {
    id,
    ...(typeof name === "string" && name.trim() && { name: name.trim() }),
    ...({ x1, z1, x2, z2 } as Pick<MapDoor, "x1" | "z1" | "x2" | "z2">),
    state: typeof state === "string" ? state : "open",
    ...(isNumber(clear) && { clear }),
    ...(!door.leaf && { moves: false }),
  };
}

/** The table of `mapconfig/coilbox_rooms.lua`, or null when it is not one. */
export function parseMapRooms(
  value: unknown,
  deformable: boolean,
): MapRooms | null {
  const file = record(value);
  if (!file || !isNumber(file.across) || !isNumber(file.down)) return null;
  const { across, down, rows, doors } = file;
  if (!Array.isArray(rows) || !rows.every((row) => typeof row === "string"))
    return null;
  // A Lua table with nothing in it can come as an object.
  const list = Array.isArray(doors) ? doors : [];
  return {
    ...{ deformable, across, down, rows },
    doors: list.map(parseDoor).filter((door) => door !== null),
  };
}

export const doorMiddle = ({ x1, z1, x2, z2 }: MapDoor) => ({
  x: (x1 + x2) / 2,
  z: (z1 + z2) / 2,
});

/**
 * What to call each door of a map, by its id. An author of a map need not name a door, and its id
 * is a UUID, so one without a name goes by its place: the doors are counted from north to south,
 * and from west to east in a row. All count, so naming one changes no other. A name that is there
 * twice gets a number too.
 */
export function doorLabels(doors: readonly MapDoor[]): Map<string, string> {
  const placed = doors
    .map((door) => ({ door, at: doorMiddle(door) }))
    .sort((a, b) => a.at.z - b.at.z || a.at.x - b.at.x);
  const labels = new Map<string, string>();
  const taken = new Set<string>();
  // Those with a name first, or one called "Door 2" could lose it to the second door.
  const isNamed = ({ door }: (typeof placed)[number]) => !!door.name;
  for (const one of [...placed].sort((a, b) => +isNamed(b) - +isNamed(a))) {
    const number = placed.indexOf(one) + 1;
    const first = one.door.name ?? t`Door ${number}`;
    let label = first;
    for (let n = 2; taken.has(label); n++) label = `${first} (${n})`;
    taken.add(label);
    labels.set(String(one.door.id), label);
  }
  return labels;
}

const STATES: Record<string, MessageDescriptor> = {
  open: msg({ message: "Open", context: "a door" }),
  shut: msg({ message: "Shut", context: "a door" }),
  barrier: msg({ message: "Barrier", context: "a door" }),
  broken: msg({ message: "Broken", context: "a door" }),
};

/** A state by its name on screen. The gadgets of the map take one they do not know for open. */
export const doorStateLabel = (state: string): string =>
  i18n._(STATES[state] ?? STATES.open);

/** How a door of a mission starts. */
export const doorStartLabel = ({ starts }: ScenarioDoor): string =>
  starts ? doorStateLabel(starts) : t`As on the map`;

/** How wide a door is and where, to tell it from the others. */
export function doorPlace(door: MapDoor): string {
  const { x, z } = doorMiddle(door);
  const [across, down] = [Math.round(x), Math.round(z)];
  const wide = Math.round(
    door.clear ?? Math.hypot(door.x2 - door.x1, door.z2 - door.z1),
  );
  return t`${wide} wide · x ${across}, z ${down}`;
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
