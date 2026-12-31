/**
 * What the Rooms tool works out from a gesture (issue #7502): what a shape is called and laid as,
 * where the next corner goes, how far a hall reaches, and which wall a door goes to.
 */

import { t } from "@lingui/core/macro";
import { DOOR_WIDTHS } from "@/lego/indoorPieces";
import type { Hall, MapPoint, RoomShape, Rooms } from "./mapDoc";
import type { OnSide } from "./roomEdits";
import {
  FLOOR,
  heldAt,
  isInside,
  LAND,
  passageWidth,
  quarterAt,
  type RoomGrid,
  roomGrid,
  SOLID,
  stateAt,
} from "./roomGrid";
import {
  doorSides,
  isHall,
  isRoom,
  isSlanted,
  leftOf,
  outlineOf,
  placeOn,
  type Side,
  SQUARE,
  STEP,
  stretchesOf,
} from "./roomShapes";

/** What a new shape can be laid as. The first two are floor, with solid round it or with none. */
export const LAYS = ["walled", "deck", "solid", "drop", "land"] as const;
export type Lay = (typeof LAYS)[number];

/** The widths that are offered, in elmos. */
export const HALL_WIDTHS = [128, 256, 384];
export { DOOR_WIDTHS };
/** How far the corners of a room are cut back, in elmos. 0 is a square one. */
export const CUTS = [0, 64, 128, 192];
/** How thick the solid round a new room is, in elmos. */
export const NEW_BORDER = SQUARE;

/** What a shape is laid as, or null for one of a later version. */
export function layOf(shape: RoomShape): Lay | null {
  if (!isRoom(shape) && !isHall(shape)) return null;
  if (shape.is === "floor") return shape.border ? "walled" : "deck";
  return LAYS.find((one) => one === shape.is) ?? null;
}

/** The fields of a shape that make it one of these. One that has solid round it keeps how thick
 *  that is. */
export const laidAs = (lay: Lay, border = NEW_BORDER) =>
  lay === "walled" || lay === "deck"
    ? { is: "floor", border: lay === "walled" ? border : undefined }
    : { is: lay, border: undefined };

/** What each shape is called: its own name, or its kind and the number that it is of that. */
export function shapeNames(shapes: readonly RoomShape[]): string[] {
  const counts = new Map<string, number>();
  return shapes.map((shape) => {
    const lay = layOf(shape);
    const isFloor = lay === "walled" || lay === "deck";
    const kind = isFloor && isHall(shape) ? "hall" : (lay ?? "unknown");
    const number = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, number);
    if (shape.name) return shape.name;
    switch (kind) {
      case "walled":
        return t`Room ${number}`;
      case "hall":
        return t`Hall ${number}`;
      case "deck":
        return t({ message: `Deck ${number}`, context: "a floor" });
      case "solid":
        return t`Solid ${number}`;
      case "drop":
        return t`Drop ${number}`;
      case "land":
        return t`Land ${number}`;
      default:
        return t`Unknown ${number}`;
    }
  });
}

const grids = new WeakMap<
  RoomShape[],
  { grid: RoomGrid; width: number; height: number }
>();

/** {@link roomGrid}, kept for as long as the shapes are there. */
export function gridOf(
  { shapes }: Pick<Rooms, "shapes">,
  { width, height }: { width: number; height: number },
): RoomGrid {
  const known = grids.get(shapes);
  if (known?.width === width && known.height === height) return known.grid;
  const grid = roomGrid({ shapes }, { width, height });
  grids.set(shapes, { grid, width, height });
  return grid;
}

export const toSquare = (at: number) => Math.round(at / SQUARE) * SQUARE + 0;

export const toCorner = ({ x, z }: MapPoint): MapPoint => ({
  x: toSquare(x),
  z: toSquare(z),
});

/** The corner of a square that a straight or slanted side from `from` reaches and that is nearest
 *  to the pointer. */
export function nextCorner(from: MapPoint, pointer: MapPoint): MapPoint {
  const [x, z] = [pointer.x - from.x, pointer.z - from.z];
  let best = from;
  let nearest = Number.POSITIVE_INFINITY;
  for (const dir of [
    { x: 1, z: 0 },
    { x: 0, z: 1 },
    { x: 1, z: 1 },
    { x: 1, z: -1 },
  ]) {
    const along = (x * dir.x + z * dir.z) / (isSlanted(dir) ? 2 : 1);
    const squares = toSquare(along);
    const to = { x: from.x + dir.x * squares, z: from.z + dir.z * squares };
    const away = Math.hypot(to.x - pointer.x, to.z - pointer.z);
    if (away >= nearest) continue;
    [best, nearest] = [to, away];
  }
  return best;
}

/** How many squares of solid a hall goes on through at its ends. The solid round the rooms of the
 *  mockups is two thick. */
const REACH = 2;

/** The points of a hall with an end that stops in or before the wall of a room taken on to its
 *  floor, so that the two are joined. */
export function reachingFloor(
  points: readonly MapPoint[],
  grid: RoomGrid,
): MapPoint[] {
  const all = points.map(({ x, z }) => ({ x, z }));
  const takeOn = (end: MapPoint, before: MapPoint) => {
    const dir = {
      x: Math.sign(end.x - before.x),
      z: Math.sign(end.z - before.z),
    };
    for (let n = 0; n <= REACH; n++) {
      const to = {
        x: end.x + dir.x * n * SQUARE,
        z: end.z + dir.z * n * SQUARE,
      };
      const there = stateAt(grid, { x: to.x + dir.x * 8, z: to.z + dir.z * 8 });
      if (there === FLOOR) return to;
      if (there !== SOLID) return end;
    }
    return end;
  };
  if (all.length < 2) return all;
  const first = takeOn(all[0], all[1]);
  const last = takeOn(all[all.length - 1], all[all.length - 2]);
  return [first, ...all.slice(1, -1), last];
}

/** The next points of a hall from `from` to the pointer: one, or two where the pointer is over a
 *  floor that one line does not reach. */
export function nextPoints(
  from: MapPoint,
  pointer: MapPoint,
  grid: RoomGrid | null,
): MapPoint[] {
  const to = nextCorner(from, pointer);
  if (!grid || stateAt(grid, pointer) !== FLOOR) return [to];
  const [, end] = reachingFloor([from, to], grid);
  const isThere = (at: MapPoint) =>
    [STEP, -STEP].some((x) =>
      [STEP / 2, -STEP / 2].some(
        (z) => stateAt(grid, { x: at.x + x, z: at.z + z }) === FLOOR,
      ),
    );
  if (end && isThere(end)) return [to];
  const last = toCorner(pointer);
  const isWide = Math.abs(last.x - from.x) >= Math.abs(last.z - from.z);
  return [isWide ? { x: last.x, z: from.z } : { x: from.x, z: last.z }, last];
}

/** How far along a side a place is and how far to the left of it, in steps. */
function onLine({ origin, dir }: Side, { x, z }: MapPoint) {
  const long = STEP * (dir.x * dir.x + dir.z * dir.z);
  const left = leftOf(dir);
  const by = { x: x - origin.x, z: z - origin.z };
  return {
    along: (by.x * dir.x + by.z * dir.z) / long,
    out: (by.x * left.x + by.z * left.z) / long,
  };
}

const isWalkable = (state: number) => state === FLOOR || state === LAND;

/** Whether a door across a hall has floor before and behind it and something that holds at both
 *  of its ends. */
function standsWell(grid: RoomGrid, hall: Hall, side: Side, at: number) {
  const middle = placeOn(side, at);
  const left = leftOf(side.dir);
  const by = (along: number, out: number) =>
    stateAt(grid, {
      x: middle.x + side.dir.x * along + left.x * out,
      z: middle.z + side.dir.z * along + left.z * out,
    });
  const out = hall.width / 2 + 8;
  return (
    [8, -8].every((along) => by(along, 4) === FLOOR) &&
    [out, -out].every((out) => ![8, -8].every((n) => isWalkable(by(n, out))))
  );
}

/** Whether a door in a side of a room leads from one floor to another or to the land: through solid,
 *  or in an opening that it fills. Null where it would be of no use, in the middle of a floor. */
function leadsOut(
  grid: RoomGrid,
  side: Side,
  at: number,
  width: number,
): boolean | null {
  const middle = placeOn(side, at);
  const out = leftOf(side.dir);
  const by = (along: number, aside: number) =>
    stateAt(grid, {
      x: middle.x + side.dir.x * along + out.x * aside,
      z: middle.z + side.dir.z * along + out.z * aside,
    });
  // Beside the middle, which can be at a corner of four squares.
  const [left, right] = [by(4, 8), by(4, -8)];
  if (left !== FLOOR && right !== FLOOR) return null;
  if (isWalkable(left) && isWalkable(right)) {
    const end = passageWidth(width) / 2 + 8;
    const fills = [end, -end].every(
      (along) => ![8, -8].every((aside) => isWalkable(by(along, aside))),
    );
    return fills || null;
  }
  const way = left === FLOOR ? -1 : 1;
  let far = 8;
  while (by(4, way * far) === SOLID) far += STEP;
  return isWalkable(by(4, way * far));
}

/** How far from the pointer a door still goes to a wall, and how far along a hall it goes to
 *  where it stands well, in elmos. */
export const DOOR_REACH = 160;

export interface DoorSpot extends OnSide {
  shape: string;
}

/** Where a click puts a door: across the hall under the pointer, or in the nearest wall of a
 *  room. */
export function doorSpot(
  rooms: Pick<Rooms, "shapes">,
  grid: RoomGrid,
  pointer: MapPoint,
  width: number,
): DoorSpot | null {
  for (const shape of rooms.shapes.toReversed()) {
    if (!isHall(shape) || shape.is !== "floor") continue;
    for (const side of stretchesOf(shape)) {
      const { along, out } = onLine(side, pointer);
      if (along < 0 || along > side.end) continue;
      if (Math.abs(out) > shape.width / 2 / STEP) continue;
      const nearest = Math.round(along);
      for (let n = 0; n * STEP <= DOOR_REACH; n++)
        for (const at of n === 0 ? [nearest] : [nearest - n, nearest + n])
          if (at >= 0 && at <= side.end && standsWell(grid, shape, side, at))
            return { shape: shape.id, from: side.from, at };
    }
  }
  let best: DoorSpot | null = null;
  let reach = DOOR_REACH;
  /** One over a drop leads nowhere, so it is only for where there is no other. */
  let isGood = false;
  for (const shape of rooms.shapes) {
    if (!isRoom(shape) || shape.is !== "floor") continue;
    for (const side of doorSides(shape)) {
      const { at } = heldAt(side, onLine(side, pointer).along, width);
      const place = placeOn(side, at);
      const away = Math.hypot(place.x - pointer.x, place.z - pointer.z);
      if (away > DOOR_REACH) continue;
      const leads = leadsOut(grid, side, at, width);
      if (leads === null || (isGood && !leads)) continue;
      if (away > reach && isGood === leads) continue;
      [reach, isGood] = [away, leads];
      const { from, on } = side;
      best = { shape: shape.id, from, ...(on !== undefined && { on }), at };
    }
  }
  return best;
}

/** The shape on top at a place, or null for bare land. */
export function shapeAt(
  { shapes }: Pick<Rooms, "shapes">,
  grid: RoomGrid,
  at: MapPoint,
): RoomShape | null {
  const n = quarterAt(grid, at);
  return n < 0 ? null : (shapes[grid.shape[n]] ?? null);
}

/** The outline of a shape, two places for each piece. The sides of a hall go on into its bends, and
 *  what lies inside of it is left out. */
export function outlinePieces(shape: RoomShape): [MapPoint, MapPoint][] {
  const { polygons, sides } = outlineOf(shape);
  if (!isHall(shape))
    return sides.map((side) => [
      placeOn(side, side.start),
      placeOn(side, side.end),
    ]);
  const isIn = (at: MapPoint) => polygons.some((one) => isInside(one, at));
  return sides.flatMap((side) => {
    const out = leftOf(side.dir);
    const pieces: [MapPoint, MapPoint][] = [];
    for (let at = side.start; at < side.end; at++) {
      const { x, z } = placeOn(side, at + 0.5);
      const beside = [1, -1].map((n) => ({
        x: x + out.x * n,
        z: z + out.z * n,
      }));
      if (beside.every(isIn)) continue;
      pieces.push([placeOn(side, at), placeOn(side, at + 1)]);
    }
    return pieces;
  });
}

export type EdgeKind = "wall" | "deck";

/** Every piece of an edge that has a wall or a deck edge, two places for each. They are as long as
 *  a side of a square or half of its diagonal, so they can follow the ground. */
export function edgePieces(
  { across, down, state }: RoomGrid,
  each: (
    kind: EdgeKind,
    ax: number,
    az: number,
    bx: number,
    bz: number,
  ) => void,
) {
  const edge = (
    a: number,
    b: number,
    [ax, az, bx, bz]: [number, number, number, number],
  ) => {
    if (a === b || (a !== FLOOR && b !== FLOOR)) return;
    const other = a === FLOOR ? b : a;
    if (other !== LAND) each(other === SOLID ? "wall" : "deck", ax, az, bx, bz);
  };
  const END = -1;
  for (let j = 0; j < down; j++)
    for (let i = 0; i < across; i++) {
      const n = (j * across + i) * 4;
      const north = state[n];
      const east = state[n + 1];
      const south = state[n + 2];
      const west = state[n + 3];
      const [x, z] = [i * SQUARE, j * SQUARE];
      const [x1, z1] = [x + SQUARE, z + SQUARE];
      const [mx, mz] = [x + STEP, z + STEP];
      if (north !== east || east !== south || south !== west) {
        edge(west, north, [x, z, mx, mz]);
        edge(north, east, [x1, z, mx, mz]);
        edge(east, south, [x1, z1, mx, mz]);
        edge(south, west, [x, z1, mx, mz]);
      }
      if (j === 0) edge(north, END, [x, z, x1, z]);
      if (i === 0) edge(west, END, [x, z, x, z1]);
      const beside = i + 1 < across ? state[n + 7] : END;
      edge(east, beside, [x1, z, x1, z1]);
      const below = j + 1 < down ? state[n + across * 4] : END;
      edge(south, below, [x, z1, x1, z1]);
    }
}

/** The lowest that the bottom of a drop goes, in elmos above the water. It is at the lowest ground
 *  of the map where that is higher. */
const LOWEST_BOTTOM = 20;
/** What has to be under a deck for a drop that looks deep, and the height of the floors that is
 *  offered where there is less. */
const DEEP_ENOUGH = 380;
export const RAISED_FLOORS = 400;

/** The least depth that has lower decks, as `below.rs` has it. */
const LOWER_DECKS_DEPTH = 200;

/** The lowest floors that have lower decks under them, or null where the floors are high enough. */
export function floorsForLowerDecks(
  { height }: Pick<Rooms, "height">,
  lowestGround: number,
): number | null {
  const least = Math.max(LOWEST_BOTTOM, lowestGround) + LOWER_DECKS_DEPTH;
  return height >= least ? null : Math.ceil(least / 8) * 8;
}

/** Whether to offer higher floors: there is a deck edge with too little under it. */
export function isShallow(
  rooms: Rooms,
  grid: RoomGrid,
  lowestGround: number,
): boolean {
  const bottom = Math.max(LOWEST_BOTTOM, lowestGround);
  if (rooms.height >= RAISED_FLOORS || rooms.height - bottom >= DEEP_ENOUGH)
    return false;
  let hasEdge = false;
  edgePieces(grid, (kind) => {
    hasEdge ||= kind === "deck";
  });
  return hasEdge;
}
