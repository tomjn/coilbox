/**
 * What the drawn rooms of a map come to (issue #7502): a grid of squares, the edges between
 * floor, solid, drop and land, and the places of the doors. None of it is saved.
 *
 * A square is 64 elmos, and its diagonals split it into four quarters, so that an edge can run
 * at 45 degrees. The quarters are north, east, south and west, 0 to 3, as in the file that the
 * walls gadget of issue #7516 reads.
 */

import type { MapPoint, RoomDoor, RoomShape, Rooms } from "./mapDoc";
import {
  besides,
  DROP,
  END,
  FLOOR,
  type GridSize,
  indexAt,
  LAND,
  quarterAt,
  SOLID,
} from "./roomQuarters";
import {
  doorSides,
  isHall,
  isRoom,
  isSlanted,
  leftOf,
  outlineOf,
  placeOn,
  type Side,
  type SideName,
  SQUARE,
  STEP,
  sameSide,
  signedArea,
} from "./roomShapes";
import { fillSolidGaps } from "./solidGaps";

export { DROP, END, FLOOR, LAND, quarterAt, SOLID } from "./roomQuarters";

/** How high the walls and the openings in them are above the floor, in elmos. */
export const WALL_TOP = 57;

/**
 * The least of solid between two floors, in elmos. The ground inside a wall is at its full height
 * from 11 elmos behind its line, and the thinnest slanted wall of the grid, 45.25 elmos, then has
 * a top wide enough to stop sight and shots. The thinnest straight wall is 64. Only where two
 * floors touch at a corner is there less, and {@link thinSolid} finds those places.
 */
export const LEAST_SOLID = 45;

export type DoorTrouble =
  /** A drop or the end of the map is behind it, or something stands in it. */
  | "nowhere"
  /** Its frame is wider than its side, its hall or the opening behind it. */
  | "short"
  /** There is floor or land beside its frame, so one can walk round it. */
  | "loose";

/** A door where it stands. */
export interface DoorPlace {
  id: string;
  /** The id of the shape that it is saved in. */
  shape: string;
  /** Across the opening from one end to the other. They are at solid, but for a door that is
   *  loose or on a deck. */
  from: MapPoint;
  to: MapPoint;
  /** Where the middle of its frame is. In a side of a room that is in the opening, half of its
   *  first row behind the side, because a frame on the side would stand in the room. */
  middle: MapPoint;
  slanted: boolean;
  /** As saved. Any that is not in `DOOR_STATES` counts as open. */
  state: string;
  /** How wide the way through is, in elmos. */
  clear: number;
  /** How high the opening is above the floor, in elmos. */
  top: number;
  trouble?: DoorTrouble;
}

export interface RoomGrid {
  /** How many squares there are from west to east, and from north to south. */
  across: number;
  down: number;
  /** Four for each square: {@link LAND}, {@link FLOOR}, {@link SOLID} or {@link DROP}. */
  state: Uint8Array;
  /** 1 for floor that is closed from above, with walls round it. 0 for a deck and for all that
   *  is no floor. */
  roofed: Uint8Array;
  /** The shape that laid each quarter, by its place in the list, or -1. */
  shape: Int16Array;
  /** 1 for the dark floor of a hall. One that is drawn on into a room leaves the floor there. */
  dark: Uint8Array;
  /** The doors that have a place, from the bottom shape to the top one. */
  doors: DoorPlace[];
  /** The ids of doors that have none. */
  lostDoors: string[];
}

/** A place inside each quarter, in squares. No line between two quarters goes through one. */
const INSIDE = [
  { x: 0.5, z: 0.2 },
  { x: 0.8, z: 0.5 },
  { x: 0.5, z: 0.8 },
  { x: 0.2, z: 0.5 },
];

const LAYS = new Map([
  ["floor", FLOOR],
  ["solid", SOLID],
  ["drop", DROP],
  ["land", LAND],
]);

/** What a shape lays, or undefined for one that lays nothing. */
export const laidBy = (shape: RoomShape) =>
  isRoom(shape) || isHall(shape) ? LAYS.get(shape.is) : undefined;

export function isInside(polygon: readonly MapPoint[], { x, z }: MapPoint) {
  let inside = false;
  for (let n = 0, last = polygon.length - 1; n < polygon.length; last = n++) {
    const [a, b] = [polygon[n], polygon[last]];
    if (
      a.z > z !== b.z > z &&
      x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x
    )
      inside = !inside;
  }
  return inside;
}

/** What is at a place. */
export function stateAt(grid: RoomGrid, at: MapPoint): number {
  const n = quarterAt(grid, at);
  return n < 0 ? END : grid.state[n];
}

/** Quarters by square, in a box of squares that can reach over the edge of the map. */
interface Mask {
  west: number;
  north: number;
  across: number;
  down: number;
  bits: Uint8Array;
}

/** The quarters that polygons cover, no further than `reach` squares off the map. */
function maskOf(
  polygons: readonly MapPoint[][],
  { across, down }: GridSize,
  reach: number,
): Mask {
  const all = polygons.flat();
  const range = (axis: "x" | "z", size: number) => {
    const values = all.map((at) => at[axis] / SQUARE);
    const from = Math.max(-reach, Math.floor(Math.min(...values)));
    const to = Math.min(size + reach, Math.ceil(Math.max(...values)));
    return [from, Math.max(0, to - from)] as const;
  };
  const [west, wide] = range("x", across);
  const [north, high] = range("z", down);
  const bits = new Uint8Array(wide * high * 4);
  const boxes = polygons.map((polygon) => ({
    polygon,
    low: Math.min(...polygon.map(({ z }) => z)),
    high: Math.max(...polygon.map(({ z }) => z)),
  }));
  for (let j = 0; j < high; j++) {
    const [top, bottom] = [(north + j) * SQUARE, (north + j + 1) * SQUARE];
    const near = boxes.filter((one) => one.low < bottom && one.high > top);
    for (let i = 0; near.length > 0 && i < wide; i++)
      for (let q = 0; q < 4; q++) {
        const at = {
          x: (west + i + INSIDE[q].x) * SQUARE,
          z: (north + j + INSIDE[q].z) * SQUARE,
        };
        if (near.some(({ polygon }) => isInside(polygon, at)))
          bits[(j * wide + i) * 4 + q] = 1;
      }
  }
  return { west, north, across: wide, down: high, bits };
}

/** The mask with every quarter that is at most `by` whole squares along each axis from the same
 *  quarter of one in it. */
function widened(mask: Mask, by: number): Mask {
  const spread = (from: Mask, x: number, z: number): Mask => {
    const across = from.across + 2 * x;
    const down = from.down + 2 * z;
    const bits = new Uint8Array(across * down * 4);
    for (const [n, bit] of from.bits.entries()) {
      if (!bit) continue;
      const square = n >> 2;
      const i = square % from.across;
      const j = (square - i) / from.across;
      for (let dz = 0; dz <= 2 * z; dz++)
        for (let dx = 0; dx <= 2 * x; dx++)
          bits[((j + dz) * across + i + dx) * 4 + (n & 3)] = 1;
    }
    return { west: from.west - x, north: from.north - z, across, down, bits };
  };
  return spread(spread(mask, by, 0), 0, by);
}

/** Calls `lay` with each quarter of the map that is in a mask. */
function eachIn(mask: Mask, grid: GridSize, lay: (n: number) => void) {
  for (const [n, bit] of mask.bits.entries()) {
    if (!bit) continue;
    const square = n >> 2;
    const i = square % mask.across;
    const j = (square - i) / mask.across;
    const at = indexAt(grid, mask.west + i, mask.north + j, n & 3);
    if (at >= 0) lay(at);
  }
}

/**
 * Which floors are closed from above. One with solid laid round it is. Any other goes by its own
 * edge: a yard cut into solid is a room too, and one with more drop or land round it is a deck. One
 * that lies in other floors is what those are.
 */
function roofedBy(grid: RoomGrid, shapes: readonly RoomShape[]): Uint8Array {
  const { state, shape } = grid;
  const closed = shapes.map((one): boolean | undefined =>
    laidBy(one) === FLOOR && Number(one.border ?? 0) > 0 ? true : undefined,
  );
  /** How much of the edge of each shape that is not decided has walls, less what has none. */
  const weigh = (of: (beside: number) => number) => {
    const sums = shapes.map(() => 0);
    for (let n = 0; n < state.length; n++) {
      if (state[n] !== FLOOR || closed[shape[n]] !== undefined) continue;
      for (const [side, beside] of besides(grid, n).entries())
        if (beside >= 0 && shape[beside] !== shape[n])
          sums[shape[n]] += of(beside) * (side === 0 ? Math.SQRT2 : 1);
    }
    return sums;
  };
  const decide = (sums: number[]) => {
    let changed = false;
    for (const [n, sum] of sums.entries())
      if (closed[n] === undefined && Math.abs(sum) > 1e-6) {
        closed[n] = sum > 0;
        changed = true;
      }
    return changed;
  };
  decide(
    weigh((beside) => {
      if (state[beside] === FLOOR) return 0;
      return state[beside] === SOLID ? 1 : -1;
    }),
  );
  const ofFloor = (beside: number) => {
    const other = state[beside] === FLOOR ? closed[shape[beside]] : undefined;
    if (other === undefined) return 0;
    return other ? 1 : -1;
  };
  while (closed.includes(undefined) && decide(weigh(ofFloor)));
  return Uint8Array.from(state, (what, n) =>
    what === FLOOR && closed[shape[n]] ? 1 : 0,
  );
}

/** How wide the frame of a door is, which stands in a post of at least 16 elmos at each side,
 *  and the opening that it fills: 128, 256 or 384. */
export const POSTS = 32;
export const passageWidth = (width: number) =>
  Math.ceil((width + POSTS) / (2 * SQUARE)) * 2 * SQUARE;

/** The middle of a door on a side of a room, in steps, with its opening on the grid and on the
 *  side. */
export function heldAt({ start, end, dir }: Side, at: number, width: number) {
  const half = passageWidth(width) / SQUARE;
  const grid = isSlanted(dir) ? 1 : 2;
  const whole = (n: number) => Math.round(n / grid) * grid;
  const fits = end - start >= 2 * half;
  return fits
    ? { at: Math.min(end - half, Math.max(start + half, whole(at))), fits }
    : { at: Math.floor((start + end) / 2 / grid) * grid, fits };
}

/** The quarters of one row across an opening, `row` rows out from its side. */
function quartersOf(
  grid: GridSize,
  middle: MapPoint,
  dir: MapPoint,
  out: MapPoint,
  half: number,
  row: number,
): number[] {
  const slanted = isSlanted(dir);
  // A row is a square deep, or on a slanted side as deep as half the diagonal of one.
  const size = slanted ? 1 : 2;
  const cells = Array.from({ length: (2 * half) / size }, (_, n) => {
    const along = (n + 0.5) * size - half;
    const away = (row + 0.5) * size;
    return {
      x: middle.x + (dir.x * along + out.x * away) * STEP,
      z: middle.z + (dir.z * along + out.z * away) * STEP,
    };
  });
  const near = STEP / 2;
  return cells.flatMap(({ x, z }) => {
    const all = [
      { x, z: z - near },
      { x: x + near, z },
      { x, z: z + near },
      { x: x - near, z },
    ];
    // The middle of a slanted cell is on a side of a square, with a quarter on each side of it.
    const own = !slanted
      ? all
      : Number.isInteger(z / SQUARE)
        ? [all[0], all[2]]
        : [all[1], all[3]];
    return own.map((at) => quarterAt(grid, at));
  });
}

/** Whether one can walk there: on a floor, or on the land outside. */
const isWalkable = (state: number) => state === FLOOR || state === LAND;

/** Opens the solid behind a door in a side of a room, up to a floor or the land outside. Gives
 *  false where a drop or the end of the map comes first, and then opens nothing. */
function openedAt(
  grid: RoomGrid,
  row: (n: number) => number[],
  lay: (n: number) => void,
): boolean {
  const is = (n: number) => (n < 0 ? END : grid.state[n]);
  const solid: number[] = [];
  let met: number | null = null;
  let last = Number.POSITIVE_INFINITY;
  for (let depth = 0; ; depth++) {
    const quarters = row(depth);
    const walls = quarters.filter((n) => is(n) === SOLID);
    if (quarters.every((n) => isWalkable(is(n)))) break;
    const other = quarters.some((n) => is(n) !== SOLID && !isWalkable(is(n)));
    // Past the first place to walk on it goes on only through a slanted wall, of which each row has less.
    if (met !== null && (other || walls.length >= last)) {
      solid.length = met;
      break;
    }
    if (other) return false;
    if (met === null && walls.length < quarters.length) met = solid.length;
    last = walls.length;
    solid.push(...walls);
  }
  solid.forEach(lay);
  return true;
}

/** Puts the doors in their places and opens the solid behind those in the sides of rooms. */
function placeDoors(grid: RoomGrid, shapes: readonly RoomShape[]) {
  const placed: (() => DoorPlace)[] = [];
  for (const [n, shape] of shapes.entries()) {
    if ((!isRoom(shape) && !isHall(shape)) || !shape.doors?.length) continue;
    const sides = doorSides(shape);
    for (const door of shape.doors) {
      const side = sides.find((one) => sameSide(one, door));
      if (!side || laidBy(shape) !== FLOOR) {
        grid.lostDoors.push(door.id);
        continue;
      }
      const place = isHall(shape)
        ? () => acrossHall(grid, side, door, shape.width)
        : inSide(grid, side, door, n, signedArea(shape.corners) > 0);
      placed.push(() => ({ shape: shape.id, ...place() }));
    }
  }
  // An opening can be beside a door that is before it in the list, so all are made first.
  grid.doors = placed.map((place) => place());
}

/** Whether one can walk round the end of a door: all is floor or land there, from the one side of
 *  the door to the other. `on` is the way in which the door would go on. */
const isLoose = (grid: RoomGrid, end: MapPoint, on: MapPoint) => {
  const aside = leftOf(on);
  return [
    [4, 8],
    [8, 4],
    [8, -4],
    [4, -8],
  ].every(([far, by]) =>
    isWalkable(
      stateAt(grid, {
        x: end.x + on.x * far + aside.x * by,
        z: end.z + on.z * far + aside.z * by,
      }),
    ),
  );
};

function inSide(
  grid: RoomGrid,
  side: Side,
  door: RoomDoor,
  shape: number,
  clockwise: boolean,
): () => Omit<DoorPlace, "shape"> {
  const { at, fits } = heldAt(side, door.at, door.width);
  const half = passageWidth(door.width) / SQUARE;
  const left = leftOf(side.dir);
  const out = clockwise ? left : leftOf(leftOf(left));
  const middle = placeOn(side, at);
  const row = (away: number) =>
    quartersOf(grid, middle, side.dir, out, half, away);
  const isFloor = (quarter: number) => grid.state[quarter] === FLOOR;
  // Another shape can lie over the floor in front of it.
  const inFront = row(-1);
  const leads =
    (fits ? inFront.every(isFloor) : inFront.some(isFloor)) &&
    openedAt(grid, row, (quarter) => {
      grid.state[quarter] = FLOOR;
      grid.roofed[quarter] = 1;
      grid.shape[quarter] = shape;
    });
  const ends = [placeOn(side, at - half), placeOn(side, at + half)];
  const behind = isSlanted(side.dir) ? STEP / 2 : STEP;
  const frame = {
    x: middle.x + out.x * behind,
    z: middle.z + out.z * behind,
  };
  const back = leftOf(leftOf(side.dir));
  return () => {
    let trouble: DoorTrouble | false = false;
    if (!leads) trouble = "nowhere";
    else if (!fits || !row(0).every((n) => isWalkable(grid.state[n])))
      trouble = "short";
    else if (isLoose(grid, ends[0], back) || isLoose(grid, ends[1], side.dir))
      trouble = "loose";
    return doorPlace(door, side, ends, frame, trouble);
  };
}

function acrossHall(grid: RoomGrid, side: Side, door: RoomDoor, width: number) {
  const middle = placeOn(side, Math.min(side.end, Math.max(0, door.at)));
  const left = leftOf(side.dir);
  const reach = width / 2;
  const ends = [reach, -reach].map((by) => ({
    x: middle.x + left.x * by,
    z: middle.z + left.z * by,
  }));
  const length = isSlanted(side.dir) ? width * Math.SQRT2 : width;
  let trouble: DoorTrouble | false = false;
  // What is before and behind it, from side to side in the middle of each step.
  const free = Array.from({ length: width / STEP }, (_, n) => {
    const out = (n + 0.5) * STEP - reach;
    const both = [8, -8].map((along) =>
      stateAt(grid, {
        x: middle.x + left.x * out + side.dir.x * along,
        z: middle.z + left.z * out + side.dir.z * along,
      }),
    );
    return both.every(isWalkable) && both.includes(FLOOR);
  });
  const half = free.length / 2;
  if (!free[Math.floor(half)] || !free[Math.ceil(half) - 1])
    trouble = "nowhere";
  else if (door.width + POSTS > length || !free.every(Boolean))
    trouble = "short";
  else if (
    isLoose(grid, ends[0], left) ||
    isLoose(grid, ends[1], leftOf(leftOf(left)))
  )
    trouble = "loose";
  return doorPlace(door, side, ends, middle, trouble);
}

function doorPlace(
  { id, state, width }: RoomDoor,
  { dir }: Side,
  [from, to]: MapPoint[],
  middle: MapPoint,
  trouble: DoorTrouble | false,
): Omit<DoorPlace, "shape"> {
  const long = Math.hypot(to.x - from.x, to.z - from.z);
  return {
    ...{ id, from, to, middle, slanted: isSlanted(dir), state },
    ...{ clear: Math.min(width, long), top: WALL_TOP },
    ...(trouble && { trouble }),
  };
}

/** How far the bar of a door stays from the walls beside it, so that it lies on the floor. */
const BAR_GAP = 4;

/** The ends of the bar that shows a door, in the middle of its opening. */
export function barOf({ from, to, clear }: DoorPlace): [MapPoint, MapPoint] {
  const long = Math.hypot(to.x - from.x, to.z - from.z);
  const share = Math.min(clear, long - 2 * BAR_GAP) / long / 2;
  const at = (n: number) => ({
    x: from.x + (to.x - from.x) * n,
    z: from.z + (to.z - from.z) * n,
  });
  return [at(0.5 - share), at(0.5 + share)];
}

/** What the rooms lay on a map of a size in elmos. */
export function roomGrid(
  { shapes }: Pick<Rooms, "shapes">,
  { width, height }: { width: number; height: number },
): RoomGrid {
  const size = {
    across: Math.ceil(width / SQUARE),
    down: Math.ceil(height / SQUARE),
  };
  const state = new Uint8Array(size.across * size.down * 4);
  const shape = new Int16Array(state.length).fill(-1);
  const dark = new Uint8Array(state.length);
  for (const [n, one] of shapes.entries()) {
    const is = laidBy(one);
    if (is === undefined) continue;
    const border =
      is === FLOOR
        ? Math.min(
            Math.max(size.across, size.down),
            Math.round(Number(one.border ?? 0) / SQUARE),
          )
        : 0;
    const { polygons } = outlineOf(one);
    if (polygons.length === 0) continue;
    const mask = maskOf(polygons, size, border);
    if (border > 0)
      eachIn(widened(mask, border), size, (at) => {
        if (state[at] === FLOOR) return;
        state[at] = SOLID;
        shape[at] = n;
      });
    eachIn(mask, size, (at) => {
      dark[at] = isHall(one) && (state[at] !== FLOOR || dark[at]) ? 1 : 0;
      state[at] = is;
      shape[at] = n;
    });
  }
  const grid: RoomGrid = {
    ...{ ...size, state, shape, dark, roofed: new Uint8Array(state.length) },
    ...{ doors: [], lostDoors: [] },
  };
  grid.roofed = roofedBy(grid, shapes);
  // After the rooms are told from the decks, so that it makes no deck a room. Before the doors, so
  // that they open what it fills too.
  fillSolidGaps(grid);
  placeDoors(grid, shapes);
  return grid;
}

/** The part of a side that a run lies on. */
export interface RunSide extends SideName {
  /** The id of the shape. */
  shape: string;
  /** The first of its steps that the run lies on, and how many. */
  at: number;
  steps: number;
  /** How many steps into the run it starts. */
  into: number;
  /** The side runs the other way than the run, as in a mirrored copy of a room. */
  back?: true;
}

/** A straight stretch of an edge. */
export interface Run {
  /** What is on its two sides. The inner one is on the right of the way from `from` to `to`,
   *  and comes first in the order floor, solid, drop, land and the end of the map. */
  inner: number;
  outer: number;
  from: MapPoint;
  to: MapPoint;
  slanted: boolean;
  /** How long it is in steps, of 32 elmos or on a slant of 45.25. */
  steps: number;
  /** The sides of shapes that it lies on, in its order. Where two shapes have a side, the upper
   *  one counts. The sides of an opening that a door made, and the far side of a border, are on
   *  none. */
  sides: RunSide[];
}

/** Runs that go on from one to the next, with the same on both sides all along. A closed one goes
 *  on from its last to its first. An open one ends where other chains start or end. */
export interface Chain {
  closed: boolean;
  runs: Run[];
}

/**
 * What an edge is. A wall is between floor and solid. A deck edge is where a floor ends over a
 * drop or at the end of the map, and something has to stand there that holds. Where a floor meets
 * land the edge is open, because that is the way out. A hull is the outside of solid, and a cliff
 * is between a drop and land.
 */
export function edgeKind({
  inner,
  outer,
}: Pick<Run, "inner" | "outer">): "wall" | "deck" | "open" | "hull" | "cliff" {
  if (inner === FLOOR && outer === SOLID) return "wall";
  if (inner === FLOOR) return outer === LAND ? "open" : "deck";
  return inner === SOLID ? "hull" : "cliff";
}

/** Whether a hull is beside land, where units walk past it and it stands on the ground. */
export const isRampart = (run: Pick<Run, "inner" | "outer">): boolean =>
  edgeKind(run) === "hull" && run.outer === LAND;

/** The eight ways from a corner of the grid, clockwise from east. */
const WAYS = [
  { x: 1, z: 0 },
  { x: 1, z: 1 },
  { x: 0, z: 1 },
  { x: -1, z: 1 },
  { x: -1, z: 0 },
  { x: -1, z: -1 },
  { x: 0, z: -1 },
  { x: 1, z: -1 },
];

/** The square and the quarter between a way from the corner of a square and the next one
 *  clockwise, from the square south east of it. */
const ROUND = [
  [0, 0, 0],
  [0, 0, 3],
  [-1, 0, 1],
  [-1, 0, 0],
  [-1, -1, 2],
  [-1, -1, 1],
  [0, -1, 3],
  [0, -1, 2],
];

/** What is clockwise of a way from a corner or a middle of the grid. Places here are in steps. */
function besideWay(grid: RoomGrid, x: number, z: number, way: number): number {
  const at = way & 7;
  const isMiddle = (x & 1) === 1;
  // From the middle of a square, the south east way has the south quarter after it.
  const [i, j, q] = isMiddle ? [0, 0, ((at >> 1) + 2) % 4] : ROUND[at];
  const index = indexAt(grid, (x >> 1) + i, (z >> 1) + j, q);
  return index < 0 ? END : grid.state[index];
}

const ORDER = [3, 0, 1, 2, 4];

/** Whether an edge between two states is one, with the inner side given first. Only a floor has
 *  an edge at the end of the map. */
const isEdge = (inner: number, outer: number) =>
  ORDER[inner] < ORDER[outer] && (outer !== END || inner === FLOOR);

interface Edge {
  /** Where it starts, in steps, and its way. */
  x: number;
  z: number;
  way: number;
  inner: number;
  outer: number;
}

const lengthOf = (way: number) => (way & 1 ? 1 : 2);

/** The edge after one: the next that has the same quarters beside it, of the inner side or else of
 *  the outer one. So where two floors only touch at a corner, each keeps an edge of its own. */
function edgeAfter(
  grid: RoomGrid,
  { x: fromX, z: fromZ, way: along, inner, outer }: Edge,
  round: "inner" | "outer",
): Edge | null {
  const x = fromX + WAYS[along].x * lengthOf(along);
  const z = fromZ + WAYS[along].z * lengthOf(along);
  const turn = x & 1 ? 2 : 1;
  // Round the inner side it turns anticlockwise from the way back, and round the outer clockwise.
  const [own, other, by] =
    round === "inner" ? [inner, outer, -turn] : [outer, inner, turn];
  for (let way = along + 12 + by; ; way += by) {
    const next = besideWay(grid, x, z, round === "inner" ? way - turn : way);
    if (next === own) continue;
    return next === other ? { x, z, way: way & 7, inner, outer } : null;
  }
}

/** The line that a side or an edge lies on, and where on it a place is, in steps. */
function lineOf(x: number, z: number, { x: dx, z: dz }: MapPoint) {
  if (dz === 0) return { line: `z ${z}`, along: x, sign: dx };
  if (dx === 0) return { line: `x ${x}`, along: z, sign: dz };
  return dx === dz
    ? { line: `- ${x - z}`, along: x, sign: dx }
    : { line: `+ ${x + z}`, along: x, sign: dx };
}

/** Gives the part of the sides of shapes that a run lies on. */
function sidesFinder(shapes: readonly RoomShape[]) {
  const lines = new Map<
    string,
    { shape: string; side: Side; zero: number; sign: number }[]
  >();
  // The upper shapes first.
  for (const shape of shapes.toReversed()) {
    if (laidBy(shape) === undefined) continue;
    for (const side of outlineOf(shape).sides) {
      const { line, along, sign } = lineOf(
        side.origin.x / STEP,
        side.origin.z / STEP,
        side.dir,
      );
      const there = lines.get(line) ?? [];
      there.push({ shape: shape.id, side, zero: along, sign });
      lines.set(line, there);
    }
  }
  return (x: number, z: number, way: number, steps: number): RunSide[] => {
    const { line, along, sign } = lineOf(x, z, WAYS[way]);
    const all = lines.get(line) ?? [];
    const found: RunSide[] = [];
    for (let n = 0; n < steps; n++) {
      const middle = along + sign * (n + 0.5);
      for (const { shape, side, zero, sign: way } of all) {
        const at = (middle - zero) * way;
        if (at < side.start || at > side.end) continue;
        const step = Math.floor(at);
        const last = found.at(-1);
        const goesOn =
          last?.shape === shape &&
          last.into + last.steps === n &&
          sameSide(last, side) &&
          (step === last.at - 1 || step === last.at + last.steps);
        if (goesOn) {
          last.at = Math.min(last.at, step);
          last.steps++;
        } else
          found.push({
            ...{ shape, from: side.from },
            ...(side.on !== undefined && { on: side.on }),
            ...{ at: step, steps: 1, into: n },
            ...(way !== sign && { back: true as const }),
          });
        break;
      }
    }
    return found;
  };
}

/** Every edge between two states of a grid, joined into chains of runs. */
export function roomRuns(
  grid: RoomGrid,
  { shapes }: Pick<Rooms, "shapes">,
): Chain[] {
  const edges = new Map<number, Edge>();
  const wide = 2 * grid.across + 1;
  const keyOf = ({ x, z, way }: Edge) => (z * wide + x) * 8 + way;
  for (let z = 0; z <= 2 * grid.down; z++)
    for (let x = z & 1; x < wide; x += 2) {
      const turn = x & 1 ? 2 : 1;
      for (let way = turn - 1; way < 8; way += turn) {
        const inner = besideWay(grid, x, z, way);
        const outer = besideWay(grid, x, z, way - turn);
        if (!isEdge(inner, outer)) continue;
        const edge = { x, z, way, inner, outer };
        edges.set(keyOf(edge), edge);
      }
    }
  const after = new Map<number, number>();
  const hasBefore = new Set<number>();
  for (const round of ["inner", "outer"] as const)
    for (const [key, edge] of edges) {
      const next = after.has(key) ? null : edgeAfter(grid, edge, round);
      if (!next || hasBefore.has(keyOf(next))) continue;
      after.set(key, keyOf(next));
      hasBefore.add(keyOf(next));
    }
  const sidesOf = sidesFinder(shapes);
  const place = (x: number, z: number) => ({ x: x * STEP, z: z * STEP });
  const used = new Set<number>();
  const chainFrom = (first: number): Chain => {
    const straight: (Edge & { steps: number })[] = [];
    let key: number | undefined = first;
    while (key !== undefined && !used.has(key)) {
      used.add(key);
      const edge = edges.get(key) as Edge;
      const last = straight.at(-1);
      if (last?.way === edge.way) last.steps += lengthOf(edge.way);
      else straight.push({ ...edge, steps: lengthOf(edge.way) });
      key = after.get(key);
    }
    const closed = key === first;
    const last = straight.at(-1);
    if (closed && last && straight.length > 1 && last.way === straight[0].way) {
      last.steps += straight[0].steps;
      straight.shift();
    }
    const runs = straight.map(({ x, z, way, inner, outer, steps }): Run => {
      const dir = WAYS[way];
      return {
        ...{ inner, outer, from: place(x, z) },
        to: place(x + dir.x * steps, z + dir.z * steps),
        ...{ slanted: isSlanted(dir), steps, sides: sidesOf(x, z, way, steps) },
      };
    });
    return { closed, runs };
  };
  const open = [...edges.keys()].filter((key) => !hasBefore.has(key));
  const chains = open.map(chainFrom);
  for (const key of edges.keys())
    if (!used.has(key)) chains.push(chainFrom(key));
  return chains;
}

/** The corners where two floors touch, with solid between them on both sides. A unit can see
 *  through there. */
export function thinSolid(grid: RoomGrid): MapPoint[] {
  const found: MapPoint[] = [];
  for (let z = 1; z < 2 * grid.down; z++)
    for (let x = 1 + ((z + 1) & 1); x < 2 * grid.across; x += 2) {
      const turn = x & 1 ? 2 : 1;
      const round: number[] = [];
      for (let way = turn - 1; way < 8; way += turn)
        round.push(besideWay(grid, x, z, way));
      // Begins at solid, so that no part is cut in two.
      const first = round.indexOf(SOLID);
      if (first < 0) continue;
      const parts = [...round.slice(first), ...round.slice(0, first)]
        .map((state) => (state === SOLID ? "s" : state === FLOOR ? "f" : "-"))
        .join("")
        .split(/s+/)
        .filter((part) => part.includes("f"));
      if (parts.length > 1) found.push({ x: x * STEP, z: z * STEP });
    }
  return found;
}

/** The corners on the outside of solid that turn by more than 90 degrees, a point or a notch. No
 *  hull piece fits there. */
export const sharpCorners = (chains: readonly Chain[]): MapPoint[] =>
  chains.flatMap(({ closed, runs }) =>
    runs.flatMap((run, n) => {
      const before = n > 0 ? runs[n - 1] : closed ? runs.at(-1) : undefined;
      if (!before || edgeKind(run) !== "hull") return [];
      const turn =
        (before.to.x - before.from.x) * (run.to.x - run.from.x) +
        (before.to.z - before.from.z) * (run.to.z - run.from.z);
      return turn < 0 ? [run.from] : [];
    }),
  );
