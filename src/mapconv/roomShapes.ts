/**
 * The outlines of rooms and halls, and their sides (issue #7502).
 *
 * A corner lies at a corner of a square of the grid or at its middle, and a side runs along the
 * grid or at 45 degrees. A shape that a hand put off the grid still lays what it covers, but it
 * has no sides there for a door to be on.
 */

import type { Hall, MapPoint, Room, RoomDoor, RoomShape } from "./mapDoc";

/** The side of a square of the grid, in elmos. */
export const SQUARE = 64;

/** Half of a square. Places on a side count in steps of this along each axis, so a step is 32
 *  elmos long on a straight side and 45.25 on a slanted one. */
export const STEP = 32;

export const isRoom = (shape: RoomShape): shape is Room =>
  shape.kind === "room";
export const isHall = (shape: RoomShape): shape is Hall =>
  shape.kind === "hall";

/** The sides of a shape by name: `from`, and `on` where it is not the side after a corner. */
export interface SideName {
  from: string;
  /** `cut` for a room. For a hall `left`, `right`, `start` or `end`, seen from its first point,
   *  and nothing for the middle line of a stretch. */
  on?: string;
}

/** A straight or slanted side, from `start` to `end` in steps from `origin`. */
export interface Side extends SideName {
  origin: MapPoint;
  /** -1, 0 or 1 along each axis. */
  dir: MapPoint;
  start: number;
  end: number;
}

export interface Outline {
  /** What the shape covers. They can lie over each other. */
  polygons: MapPoint[][];
  sides: Side[];
}

const plus = (a: MapPoint, b: MapPoint, times = 1): MapPoint => ({
  x: a.x + b.x * times,
  z: a.z + b.z * times,
});
const minus = (a: MapPoint, b: MapPoint) => plus(a, b, -1);
const dot = (a: MapPoint, b: MapPoint) => a.x * b.x + a.z * b.z;
/** Above 0 where `b` is clockwise from `a` on the map. */
export const cross = (a: MapPoint, b: MapPoint) => a.x * b.z - a.z * b.x;
/** What is on the left of a direction, as long as that is. Adding 0 takes the sign off a
 *  negative zero. */
export const leftOf = ({ x, z }: MapPoint): MapPoint => ({ x: z, z: 0 - x });

export const isSlanted = ({ x, z }: MapPoint) => x !== 0 && z !== 0;

/** A place on a side, `at` steps from its origin. */
export const placeOn = ({ origin, dir }: Side, at: number) =>
  plus(origin, dir, at * STEP);

/** The direction from one place to another, or null where that is not along the grid or at 45
 *  degrees. */
export function directionOf(from: MapPoint, to: MapPoint): MapPoint | null {
  const { x, z } = minus(to, from);
  if (x === 0 && z === 0) return null;
  return x === 0 || z === 0 || Math.abs(x) === Math.abs(z)
    ? { x: Math.sign(x), z: Math.sign(z) }
    : null;
}

/** Whether a place is a corner or the middle of a square. */
export const isOnGrid = ({ x, z }: MapPoint) =>
  Number.isInteger(x / STEP) &&
  Number.isInteger(z / STEP) &&
  Number.isInteger((x + z) / SQUARE);

/** Whether a side from one place to another runs along the lines of the grid. */
function isGridSide(from: MapPoint, to: MapPoint): boolean {
  const dir = directionOf(from, to);
  if (!dir || !isOnGrid(from) || !isOnGrid(to)) return false;
  return (
    isSlanted(dir) || Number.isInteger((dir.x === 0 ? from.x : from.z) / SQUARE)
  );
}

/** The sides that run along the lines of the grid. A door can be on no other. */
const onGrid = (sides: Side[]) =>
  sides.filter((side) =>
    isGridSide(placeOn(side, side.start), placeOn(side, side.end)),
  );

/** How many steps it is between two places on one line. */
const stepsBetween = (from: MapPoint, to: MapPoint) =>
  Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)) / STEP;

/** Twice the area of a polygon. Below 0 where its corners go anticlockwise. */
export const signedArea = (corners: readonly MapPoint[]) =>
  corners.reduce(
    (sum, at, n) => sum + cross(at, corners[(n + 1) % corners.length]),
    0,
  );

/** Whether each corner of a room is one that can be cut: two straight sides meet there. */
export const squareCorners = ({ corners }: Room): boolean[] =>
  corners.map((corner, n) => {
    const before = corners.at(n - 1) ?? corner;
    const after = corners[(n + 1) % corners.length];
    const [a, b] = [directionOf(before, corner), directionOf(corner, after)];
    return !!a && !!b && !isSlanted(a) && !isSlanted(b) && dot(a, b) === 0;
  });

/** How far each corner of a room is cut back, in elmos. A cut goes up to where it meets the
 *  next one. Two that are both too long for a side meet in its middle. */
export function cutsOf(room: Room): number[] {
  const { corners } = room;
  const whole = (length: number) => Math.floor(length / SQUARE) * SQUARE;
  const isSquare = squareCorners(room);
  const wanted = corners.map(({ cut = 0 }, n) =>
    isSquare[n] ? whole(cut) : 0,
  );
  const cuts = [...wanted];
  for (const [n, corner] of corners.entries()) {
    const next = (n + 1) % corners.length;
    const length = stepsBetween(corner, corners[next]) * STEP;
    if (wanted[n] + wanted[next] <= length) continue;
    const half = whole(length / 2);
    const shorter = Math.min(wanted[n], wanted[next], half);
    const both = wanted[n] > half && wanted[next] > half;
    const held = (own: number) => {
      if (both) return half;
      return own > half ? length - shorter : own;
    };
    cuts[n] = Math.min(cuts[n], held(wanted[n]));
    cuts[next] = Math.min(cuts[next], held(wanted[next]));
  }
  return cuts;
}

function roomOutline(room: Room): Outline {
  const { corners } = room;
  const cuts = cutsOf(room);
  const sides: Side[] = [];
  const polygon: MapPoint[] = [];
  for (const [n, corner] of corners.entries()) {
    const next = (n + 1) % corners.length;
    const origin = { x: corner.x, z: corner.z };
    const dir = directionOf(corner, corners[next]);
    const before = directionOf(corners.at(n - 1) ?? corner, corner);
    const cut = cuts[n];
    if (cut > 0 && before && dir) {
      const from = plus(origin, before, -cut);
      polygon.push(from, plus(origin, dir, cut));
      sides.push({
        ...{ from: corner.id, on: "cut", origin: from },
        ...{ dir: plus(before, dir), start: 0, end: cut / STEP },
      });
    } else polygon.push(origin);
    if (!dir) continue;
    const start = cut / STEP;
    const end = stepsBetween(corner, corners[next]) - cuts[next] / STEP;
    if (end > start) sides.push({ from: corner.id, origin, dir, start, end });
  }
  return { polygons: [polygon], sides: onGrid(sides) };
}

/** What fills the corner between two stretches of a hall that is `half` wide to each side, and
 *  how many steps the outer side of each goes on because of it. */
function bend(at: MapPoint, d1: MapPoint, d2: MapPoint, half: number) {
  const turn = cross(d1, d2);
  if (turn === 0) return null;
  const outer = turn > 0 ? half : -half;
  const [o1, o2] = [leftOf(d1), leftOf(d2)].map((left) =>
    plus(at, left, outer),
  );
  const along = half / STEP;
  const [slant1, slant2] = [isSlanted(d1), isSlanted(d2)];
  const side = turn > 0 ? "left" : "right";
  if (slant1 === slant2) {
    // The outer sides go on until they meet.
    const meet = minus(plus(o1, o2), at);
    return { side, polygon: [at, o1, meet, o2], on1: along, on2: along };
  }
  if (dot(d1, d2) > 0)
    // They meet where the slanted one ends.
    return {
      ...{ side, polygon: [at, o1, o2] },
      ...{ on1: slant1 ? 0 : along, on2: slant2 ? 0 : along },
    };
  // A sharp one. The straight stretch gets a square end.
  const end = slant1 ? plus(o2, d2, -half) : plus(o1, d1, half);
  return {
    ...{ side, polygon: [at, o1, end, o2] },
    ...{ on1: slant1 ? 0 : along, on2: slant2 ? 0 : along },
  };
}

/** The band of a stretch that is not on the grid. */
function looseBand(a: MapPoint, b: MapPoint, half: number): MapPoint[] {
  const way = minus(b, a);
  const long = Math.hypot(way.x, way.z);
  if (long === 0) return [];
  const left = leftOf({ x: way.x / long, z: way.z / long });
  return [
    plus(a, left, half),
    plus(b, left, half),
    plus(b, left, -half),
    plus(a, left, -half),
  ];
}

function hallOutline({ points, width }: Hall): Outline {
  const half = width / 2;
  const polygons: MapPoint[][] = [];
  const sides: Side[] = [];
  const dirs = points.slice(1).map((point, n) => directionOf(points[n], point));
  for (const [n, dir] of dirs.entries()) {
    const [a, b] = [points[n], points[n + 1]];
    const from = a.id;
    if (!dir) {
      polygons.push(looseBand(a, b, half));
      continue;
    }
    const left = leftOf(dir);
    const steps = stepsBetween(a, b);
    polygons.push([
      plus(a, left, half),
      plus(b, left, half),
      plus(b, left, -half),
      plus(a, left, -half),
    ]);
    const [before, after] = [dirs[n - 1], dirs[n + 1]];
    const first = before ? bend(a, before, dir, half) : null;
    const last = after ? bend(b, dir, after, half) : null;
    if (last) polygons.push(last.polygon);
    for (const on of ["left", "right"])
      sides.push({
        ...{
          from,
          on,
          dir,
          origin: plus(a, left, on === "left" ? half : -half),
        },
        start: first?.side === on ? -first.on2 : 0,
        end: steps + (last?.side === on ? last.on1 : 0),
      });
    // From its left to its right.
    const across = { dir: leftOf(leftOf(left)), start: 0, end: width / STEP };
    if (n === 0)
      sides.push({ from, on: "start", origin: plus(a, left, half), ...across });
    if (n === dirs.length - 1)
      sides.push({
        from: b.id,
        on: "end",
        origin: plus(b, left, half),
        ...across,
      });
  }
  return { polygons, sides: onGrid(sides) };
}

export const NO_OUTLINE: Outline = { polygons: [], sides: [] };

export function outlineOf(shape: RoomShape): Outline {
  if (isRoom(shape))
    return shape.corners.length < 3 ? NO_OUTLINE : roomOutline(shape);
  return isHall(shape) ? hallOutline(shape) : NO_OUTLINE;
}

/** The middle lines of a hall's stretches. */
export const stretchesOf = ({ points }: Hall): Side[] =>
  onGrid(
    points.slice(1).flatMap((point, n) => {
      const { id: from, x, z } = points[n];
      const dir = directionOf(points[n], point);
      const end = stepsBetween(points[n], point);
      return dir ? [{ from, origin: { x, z }, dir, start: 0, end }] : [];
    }),
  );

/** What a door can be on: the sides of a room, or the middle lines of a hall. */
export const doorSides = (shape: RoomShape): Side[] =>
  isHall(shape) ? stretchesOf(shape) : outlineOf(shape).sides;

export const sameSide = (a: SideName, b: SideName) =>
  a.from === b.from && a.on === b.on;

/** Where the middle of a door is as it is saved, or null where its side is not there. */
export function doorPoint(
  shape: RoomShape,
  door: Pick<RoomDoor, "from" | "on" | "at">,
): MapPoint | null {
  const side = doorSides(shape).find((one) => sameSide(one, door));
  return side ? placeOn(side, door.at) : null;
}

/** The corners of a room or the points of a hall. */
export const pointsOf = (shape: RoomShape): readonly MapPoint[] => {
  if (isRoom(shape)) return shape.corners;
  return isHall(shape) ? shape.points : [];
};

/** Whether two sides have a place in common. */
function touch(a: MapPoint, b: MapPoint, c: MapPoint, d: MapPoint): boolean {
  const side = (from: MapPoint, to: MapPoint, at: MapPoint) =>
    Math.sign(cross(minus(to, from), minus(at, from)));
  const within = (from: MapPoint, to: MapPoint, at: MapPoint) =>
    side(from, to, at) === 0 && dot(minus(at, from), minus(at, to)) <= 0;
  return (
    (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) ||
    within(a, b, c) ||
    within(a, b, d) ||
    within(c, d, a) ||
    within(c, d, b)
  );
}

/** Whether an outline neither crosses nor touches itself. */
function isSimple(corners: readonly MapPoint[]): boolean {
  const count = corners.length;
  const sideAt = (n: number) => [corners[n], corners[(n + 1) % count]] as const;
  for (let n = 0; n < count; n++) {
    const [a, b] = sideAt(n);
    const after = corners[(n + 2) % count];
    // The next side may go on, and may not turn back.
    if (
      cross(minus(b, a), minus(after, b)) === 0 &&
      dot(minus(b, a), minus(after, b)) <= 0
    )
      return false;
    for (let m = n + 2; m < count; m++)
      if ((m + 1) % count !== n && touch(a, b, ...sideAt(m))) return false;
  }
  return true;
}

/** Hall widths step by this much, so that both sides of one stay on the grid at every angle. */
export const HALL_STEP = 2 * SQUARE;

/**
 * Whether a shape is one that the tools may make: on the grid and at least one square large. No
 * side of a room may cross another. A hall may cross itself or come back to its start, because
 * its stretches are bands that together are one floor. It may only not turn straight back.
 */
export function isSound(shape: RoomShape): boolean {
  if (isHall(shape)) {
    const { points, width } = shape;
    const dirs = points
      .slice(1)
      .map((point, n) =>
        isGridSide(points[n], point) ? directionOf(points[n], point) : null,
      );
    return (
      points.length >= 2 &&
      width > 0 &&
      width % HALL_STEP === 0 &&
      dirs.every(
        (dir, n) =>
          dir &&
          (n === 0 ||
            cross(dirs[n - 1] ?? dir, dir) !== 0 ||
            dot(dirs[n - 1] ?? dir, dir) > 0),
      )
    );
  }
  if (!isRoom(shape)) return false;
  const { corners } = shape;
  if (corners.length < 3) return false;
  if (
    !corners.every((at, n) => isGridSide(at, corners[(n + 1) % corners.length]))
  )
    return false;
  const [outline = []] = outlineOf(shape).polygons;
  const cut = outline.filter((at, n) => {
    const before = outline.at(n - 1) ?? at;
    return at.x !== before.x || at.z !== before.z;
  });
  return (
    isSimple(corners) &&
    isSimple(cut) &&
    Math.abs(signedArea(cut)) >= 2 * SQUARE * SQUARE
  );
}

/** The box round a shape. Null for one that lays nothing. */
export function boundsOf(shape: RoomShape) {
  const all = outlineOf(shape).polygons.flat();
  if (all.length === 0) return null;
  const xs = all.map(({ x }) => x);
  const zs = all.map(({ z }) => z);
  return {
    west: Math.min(...xs),
    east: Math.max(...xs),
    north: Math.min(...zs),
    south: Math.max(...zs),
  };
}
