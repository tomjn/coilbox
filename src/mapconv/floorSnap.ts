/**
 * Where the corners of a new zone go (issue #7505): to a wall, to the edge of another zone, or to
 * the grid. And the middles that medallions and hatches go to.
 */

import { pieceOfFeature } from "@/lego/indoorPieces";
import { originOf } from "./indoorFeatures";
import type { MapFeature, MapPoint, Rooms } from "./mapDoc";
import { placedZone, type RoomFloor, toLine } from "./roomFloors";
import { FLOOR, laidBy } from "./roomGrid";
import {
  boundsOf,
  isHall,
  isRoom,
  outlineOf,
  placeOn,
  STEP,
} from "./roomShapes";

/** How close a corner has to be to a wall or a zone to go there, in elmos: half a step of the
 *  grid, so that whatever is nearer wins. */
const NEAR = STEP / 2;
/** How far a medallion goes to the middle of a room or a zone. */
const TO_MIDDLE = 32;
/** A slant is not on the lines of the grid. */
const EVEN = 0.01;

/** The edges that a zone can go to. */
export type SnapEdge = readonly [MapPoint, MapPoint];

/** The edges of all floors and of the zones on them, but for the zones in `without`. */
export function snapEdges(
  rooms: Pick<Rooms, "shapes">,
  floors: readonly RoomFloor[],
  without: ReadonlySet<string> = new Set(),
): SnapEdge[] {
  return rooms.shapes.flatMap((shape): SnapEdge[] => {
    if ((!isRoom(shape) && !isHall(shape)) || laidBy(shape) !== FLOOR)
      return [];
    const walls = outlineOf(shape).sides.map(
      (side): SnapEdge => [placeOn(side, side.start), placeOn(side, side.end)],
    );
    const { zones = [] } = floors.find((one) => one.shape === shape.id) ?? {};
    const edges = zones.flatMap((zone): SnapEdge[] => {
      const placed = without.has(zone.id) ? null : placedZone(shape, zone);
      if (!placed || !("outline" in placed)) return [];
      const all = placed.outline.map(([x, z]) => ({ x, z }));
      return all.map((at, n) => [at, all[(n + 1) % all.length]]);
    });
    return [...walls, ...edges];
  });
}

const away = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** The nearest of some numbers that is close enough, or undefined. */
function near(all: readonly number[], at: number): number | undefined {
  let best: number | undefined;
  for (const one of all)
    if (
      Math.abs(one - at) <= NEAR &&
      (best === undefined || Math.abs(one - at) < Math.abs(best - at))
    )
      best = one;
  return best;
}

/** The straight edges that reach along to a place, as lines across x and across z. */
function linesNear(edges: readonly SnapEdge[], at: MapPoint) {
  const [x, z]: [number[], number[]] = [[], []];
  for (const [a, b] of edges) {
    if (toLine(at, a, b) > NEAR + STEP) continue;
    if (Math.abs(a.x - b.x) < EVEN) x.push(a.x);
    if (Math.abs(a.z - b.z) < EVEN) z.push(a.z);
  }
  return { x, z };
}

/** The place for a corner that the pointer has at `at`. */
export function snapPoint(
  at: MapPoint,
  edges: readonly SnapEdge[],
  isFree = false,
): MapPoint {
  if (isFree) return { x: Math.round(at.x) + 0, z: Math.round(at.z) + 0 };
  const corner = edges
    .flat()
    .filter((one) => away(one, at) <= NEAR)
    .toSorted((a, b) => away(a, at) - away(b, at))[0];
  if (corner) return { ...{ x: corner.x, z: corner.z } };
  const lines = linesNear(edges, at);
  const toGrid = (n: number) => Math.round(n / STEP) * STEP + 0;
  const [x, z] = [near(lines.x, at.x), near(lines.z, at.z)];
  if (x === undefined && z === undefined) {
    // On a slanted edge it goes to the nearest place of that.
    for (const [a, b] of edges) {
      if (toLine(at, a, b) > NEAR) continue;
      const [u, v] = [b.x - a.x, b.z - a.z];
      if (Math.abs(u) < EVEN || Math.abs(v) < EVEN) continue;
      const t = ((at.x - a.x) * u + (at.z - a.z) * v) / (u * u + v * v);
      return {
        x: Math.round(a.x + u * t) + 0,
        z: Math.round(a.z + v * t) + 0,
      };
    }
  }
  return { x: x ?? toGrid(at.x), z: z ?? toGrid(at.z) };
}

/** How far a zone goes that is dragged by `by`: so that one of its corners is on an edge, or in
 *  steps of `step`. */
export function snapMove(
  corners: readonly MapPoint[],
  by: MapPoint,
  edges: readonly SnapEdge[],
  { step, isFree }: { step: number; isFree: boolean },
): MapPoint {
  if (isFree) return { x: Math.round(by.x) + 0, z: Math.round(by.z) + 0 };
  const best: { x?: number; z?: number } = {};
  for (const corner of corners) {
    const at = { x: corner.x + by.x, z: corner.z + by.z };
    const lines = linesNear(edges, at);
    for (const axis of ["x", "z"] as const) {
      const to = near(lines[axis], at[axis]);
      if (to === undefined) continue;
      const off = to - at[axis];
      if (Math.abs(off) < Math.abs(best[axis] ?? Number.POSITIVE_INFINITY))
        best[axis] = off;
    }
  }
  const to = (axis: "x" | "z") => {
    const off = best[axis];
    if (off === undefined) return Math.round(by[axis] / step) * step + 0;
    return Math.round(by[axis] + off) + 0;
  };
  return { x: to("x"), z: to("z") };
}

/** Whether no two sides of an outline cross, so that it has an inside. */
export function isSimple(corners: readonly MapPoint[]): boolean {
  const { length } = corners;
  if (length < 3) return false;
  const turn = (a: MapPoint, b: MapPoint, c: MapPoint) =>
    Math.sign((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
  const side = (n: number) => [corners[n], corners[(n + 1) % length]] as const;
  for (let n = 0; n < length; n++) {
    const [a, b] = side(n);
    if (a.x === b.x && a.z === b.z) return false;
    for (let m = n + 1; m < length; m++) {
      const [c, d] = side(m);
      const isNext = m === n + 1 || (n === 0 && m === length - 1);
      if (isNext) {
        // Straight back on itself.
        const [from, by, to] = m === n + 1 ? [a, b, d] : [c, a, b];
        const isBack =
          turn(from, by, to) === 0 &&
          (from.x - by.x) * (to.x - by.x) + (from.z - by.z) * (to.z - by.z) > 0;
        if (isBack) return false;
        continue;
      }
      if (
        turn(a, b, c) * turn(a, b, d) <= 0 &&
        turn(c, d, a) * turn(c, d, b) <= 0
      )
        return false;
    }
  }
  return true;
}

/** The pieces that look wrong a little beside the middle. */
const CENTRED = new Set([
  ...["medallion-round", "medallion-grand", "medallion-oct", "ring-set"],
  ...["pad", "hatch", "hatch-big", "silo-hatch"],
]);

/** The middles of the rooms and of the zones on their floors. */
export function middlesOf(
  { shapes }: Pick<Rooms, "shapes">,
  floors: readonly RoomFloor[],
): MapPoint[] {
  const boxMiddle = (all: readonly MapPoint[]): MapPoint => {
    const [x, z] = [all.map((one) => one.x), all.map((one) => one.z)];
    return {
      x: (Math.min(...x) + Math.max(...x)) / 2,
      z: (Math.min(...z) + Math.max(...z)) / 2,
    };
  };
  return shapes.flatMap((shape) => {
    if ((!isRoom(shape) && !isHall(shape)) || laidBy(shape) !== FLOOR)
      return [];
    const { zones = [] } = floors.find((one) => one.shape === shape.id) ?? {};
    const box = isRoom(shape) ? boundsOf(shape) : null;
    return [
      ...(box
        ? [{ x: (box.west + box.east) / 2, z: (box.north + box.south) / 2 }]
        : []),
      ...zones.flatMap((zone) => {
        // The plates of a marking are not what one builds round.
        const placed = zone.with === undefined ? placedZone(shape, zone) : null;
        if (!placed) return [];
        if ("middle" in placed)
          return [{ x: placed.middle[0], z: placed.middle[1] }];
        return [boxMiddle(placed.outline.map(([x, z]) => ({ x, z })))];
      }),
    ];
  });
}

/** How far a feature has to go for its piece to be in the nearest of some middles. Null for one that
 *  is not close to any, or that does not go there. */
export function toMiddle(
  feature: Pick<MapFeature, "name" | "x" | "z" | "rot">,
  middles: readonly MapPoint[],
): MapPoint | null {
  const piece = pieceOfFeature(feature.name);
  if (!piece || !CENTRED.has(piece.name)) return null;
  const origin = originOf(feature as MapFeature, piece);
  const to = middles
    .filter((one) => away(one, origin) <= TO_MIDDLE)
    .toSorted((a, b) => away(a, origin) - away(b, origin))[0];
  // As all pieces it stays on the grid of features.
  const by = (n: number) => Math.round(n / 8) * 8 + 0;
  return to ? { x: by(to.x - origin.x), z: by(to.z - origin.z) } : null;
}
