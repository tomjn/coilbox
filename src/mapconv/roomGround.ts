/**
 * What Compile is given of the rooms of a map (issue #7503): the grid that `roomGrid.ts` works
 * out, and what each floor is laid with. `room_ground.rs` draws it and puts it on the heightmap.
 */

import type { FloorPaint } from "./floorPaint";
import type { MapPoint, Rooms, SpotLook } from "./mapDoc";
import { gridOf } from "./roomDraw";
import type { PlacedZone } from "./roomFloors";
import { DROP, FLOOR, LAND, laidBy, type RoomGrid } from "./roomGrid";
import type { PlacedLight } from "./roomLights";
import { type RoomPieces, roomPieces } from "./roomPieces";
import { type PlacedWalls, placedWalls } from "./roomWalls";

/** What a floor is laid with, as `room_ground.rs` has it. That also has a second metal, 2, and
 *  hexagons, which add 4 to any of them. Issue #7505 lets an author choose those. */
export const LIGHT = 0;
export const DARK = 1;

/** The height of the bottom of a drop, in elmos. Where all ground of a map is higher, Rust takes
 *  the lowest of that. */
export const DROP_BOTTOM = 20;

/** A metal spot or a vent on a floor, as `Spot` in `room_ground.rs`. */
export interface PlacedSpot extends MapPoint {
  kind: SpotLook | "vent";
}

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
  style: RoomStyle;
  /** What is under the drops, as `below.rs` has it. */
  below: Below;
  /** Whether the author wants the game's weather in the rooms. */
  weather?: boolean;
  /** Which plates the floors and the solid are made of. Absent for 0. */
  seed?: number;
  /** Ground that is as high as solid, each by its four corners in order. It holds up what fills
   *  a doorway beside its frame, and the leaf of a door that is shut. */
  raised: [number, number][][];
  /** The metal spots and the vents on floors, which get hexagons and light round them. */
  spots?: PlacedSpot[];
  /** What lies on the floors, from the bottom to the top, and the paint over it. */
  zones?: PlacedZone[];
  paint?: FloorPaint[];
  /** What the lamps throw on the floors. */
  lights?: PlacedLight[];
  /** For the gadgets that make a wall stop sight, shots and aircraft. */
  walls: PlacedWalls;
}

/** The styles, as `scripts/indoor-kit/styles.mjs` and `styles.rs` have them. */
export const ROOM_STYLES = [
  ...(["military", "flagship", "research", "dim"] as const),
];
export type RoomStyle = (typeof ROOM_STYLES)[number];

/** The style of the rooms. One of a later version counts as the first. */
export const styleOf = ({ style }: Pick<Rooms, "style">): RoomStyle =>
  ROOM_STYLES.find((one) => one === style) ?? ROOM_STYLES[0];

/** What can be under the drops of a map: the stars, a deep haze, other decks far down in one, or
 *  the author's own ground. */
export const BELOWS = [...(["space", "haze", "decks", "land"] as const)];
export type Below = (typeof BELOWS)[number];

const BELOW_OF: Record<RoomStyle, Below> = {
  ...{ military: "decks", flagship: "space", research: "haze", dim: "haze" },
};

/** What the author chose for under the drops. One of a later version counts as none. */
export const chosenBelow = ({ below }: Pick<Rooms, "below">) =>
  BELOWS.find((one) => one === below);

/** What is under the drops, by the style where the author chose nothing. */
export const belowOf = (rooms: Pick<Rooms, "below" | "style">): Below =>
  chosenBelow(rooms) ?? BELOW_OF[styleOf(rooms)];

/** Whether any of the map is a drop. */
export const hasDrop = ({ state }: { state: RoomGrid["state"] | number[] }) =>
  state.includes(DROP);

interface Size {
  width: number;
  height: number;
}

const known = new WeakMap<Rooms, Size & { made: RoomPieces }>();

/** The pieces of the rooms on a map of a size in elmos, kept for as long as the rooms are there. */
export function piecesOf(rooms: Rooms, { width, height }: Size): RoomPieces {
  const before = known.get(rooms);
  if (before?.width === width && before.height === height) return before.made;
  const made = roomPieces(gridOf(rooms, { width, height }), rooms);
  known.set(rooms, { width, height, made });
  return made;
}

/** A seed as Rust takes it: a whole number from 0 on, of 32 bits. */
const seedOf = (seed: number) => Math.trunc(seed) >>> 0;

/** Whether any shape lays more than land. One of a kind that is not known yet lays nothing. */
export const hasLaidRooms = (rooms: Rooms | undefined) =>
  !!rooms?.shapes.some((shape) => laidBy(shape));

/** The rooms for a map of a size in elmos, or undefined where they lay nothing. */
export function placedRooms(
  rooms: Rooms | undefined,
  folder: string,
  size: Size,
): PlacedRooms | undefined {
  if (!rooms || !hasLaidRooms(rooms)) return undefined;
  const grid = gridOf(rooms, size);
  const { across, down, state, dark } = grid;
  if (state.every((one) => one === LAND)) return undefined;
  const pieces = piecesOf(rooms, size);
  return {
    ...{ folder, across, down, state: Array.from(state) },
    floors: Array.from(state, (one, n) =>
      one === FLOOR && dark[n] ? DARK : LIGHT,
    ),
    ...{ height: rooms.height, drop: DROP_BOTTOM, style: styleOf(rooms) },
    below: belowOf(rooms),
    ...(rooms.weather && { weather: true }),
    ...(rooms.seed !== undefined && { seed: seedOf(rooms.seed) }),
    raised: pieces.raised.map(({ corners }) =>
      corners.map(({ x, z }: MapPoint): [number, number] => [x, z]),
    ),
    walls: placedWalls(grid, pieces),
  };
}
