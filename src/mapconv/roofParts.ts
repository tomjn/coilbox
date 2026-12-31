/**
 * Plates, hatches and pipes on the tops of the solid between rooms (issue #7504). Places are tried
 * at random, one field of the map after the other, so that a change at one end of a map does not
 * move those at the other.
 */

import { hashString, mulberry32, pick } from "@/conquest/rng";
import type { MapPoint } from "./mapDoc";
import { quarterAt, type RoomGrid, type Run, SOLID, stateAt } from "./roomGrid";
import type { RoomPiece } from "./roomPieces";
import { SQUARE } from "./roomShapes";

/** Each part from its origin to its west, east, north and south, in elmos. */
export const ROOF_BOXES: Readonly<
  Record<string, readonly [number, number, number, number]>
> = {
  "hull-plate-a": [120, 130, 120, 80],
  "hull-plate-b": [80, 100, 60, 70],
  "hull-plate-c": [150, 150, 24, 30],
  "hull-plate-d": [50, 50, 50, 50],
  "hull-plate-e": [100, 100, 70, 60],
  "hull-plate-f": [70, 60, 90, 40],
  "hull-plate-g": [52, 52, 16, 16],
  "hull-plate-h": [30, 30, 30, 30],
  "roof-fan": [30, 30, 30, 30],
  "roof-hatch": [24, 24, 24, 24],
  "roof-duct": [91, 91, 11, 11],
  "roof-fins": [34, 34, 24, 24],
  "roof-antenna": [9, 9, 9, 9],
  "roof-pipes": [96, 96, 12, 14],
};
/** A small one fits in more places, and is there more often for that. */
const NAMES = [
  ...Object.keys(ROOF_BOXES),
  ...["roof-hatch", "roof-hatch", "roof-antenna", "hull-plate-d"],
  ...["hull-plate-g", "hull-plate-g", "hull-plate-h", "hull-plate-h"],
];

const FIELD = 1024;
/** Three times what the mockups try for the same area, because no part may lie over another here. */
const TRIES = 216;
/** The rim of a wall reaches 14.5 behind its line. */
const FROM_EDGE = 20;
const APART = 6;

/** The corners of a box round a part that is turned by eighths. */
function boxAt(
  { x, z }: MapPoint,
  [west, east, north, south]: readonly number[],
  eighth: number,
  more: number,
): MapPoint[] {
  const angle = (eighth * Math.PI) / 4;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [
    [-west - more, -north - more],
    [east + more, -north - more],
    [east + more, south + more],
    [-west - more, south + more],
  ].map(([a, b]) => ({ x: x + a * cos + b * sin, z: z + b * cos - a * sin }));
}

/** Whether two convex outlines have a place in common. A line counts as one. */
function meet(a: readonly MapPoint[], b: readonly MapPoint[]): boolean {
  for (const outline of [a, b])
    for (let n = 0; n < outline.length; n++) {
      const [p, q] = [outline[n], outline[(n + 1) % outline.length]];
      const [x, z] = [q.z - p.z, p.x - q.x];
      const reach = (points: readonly MapPoint[]) => {
        const all = points.map((at) => at.x * x + at.z * z);
        return [Math.min(...all), Math.max(...all)];
      };
      const [[low, high], [from, to]] = [reach(a), reach(b)];
      if (high <= from || to <= low) return false;
    }
  return true;
}

/** Parts on the tops of solid. `edges` are the runs with solid on a side. */
export function roofParts(
  grid: RoomGrid,
  edges: readonly Run[],
  seed: number,
  /** The ids of the shapes, in the order that `grid.shape` counts them. */
  owners: readonly string[] = [],
): RoomPiece[] {
  const across = Math.ceil((grid.across * SQUARE) / FIELD);
  const down = Math.ceil((grid.down * SQUARE) / FIELD);
  /** The edges that a part of each field can reach. */
  const near = Array.from({ length: across * down }, (): Run[] => []);
  for (const run of edges) {
    const range = (axis: "x" | "z", size: number) => {
      const [low, high] = [run.from[axis], run.to[axis]].toSorted(
        (a, b) => a - b,
      );
      const field = (v: number) =>
        Math.min(size - 1, Math.max(0, Math.floor(v / FIELD)));
      return [field(low - 200), field(high + 200)];
    };
    const [[west, east], [north, south]] = [
      range("x", across),
      range("z", down),
    ];
    for (let j = north; j <= south; j++)
      for (let i = west; i <= east; i++) near[j * across + i].push(run);
  }

  const laid = Array.from(near, (): MapPoint[][] => []);
  const pieces: RoomPiece[] = [];
  const dress = (i: number, j: number) => {
    const own = near[j * across + i];
    if (own.length === 0) return;
    const random = mulberry32(hashString(`${seed} roof ${i} ${j}`));
    const beside = [-1, 0, 1].flatMap((b) =>
      [-1, 0, 1].flatMap((a) =>
        i + a < 0 || i + a >= across
          ? []
          : (laid[(j + b) * across + i + a] ?? []),
      ),
    );
    for (let n = 0; n < TRIES; n++) {
      const at = {
        x: Math.round((i + random()) * FIELD),
        z: Math.round((j + random()) * FIELD),
      };
      const piece = pick(random, NAMES);
      const eighth = Math.floor(random() * 8);
      if (stateAt(grid, at) !== SOLID) continue;
      const wide = boxAt(at, ROOF_BOXES[piece], eighth, FROM_EDGE);
      // Most edges are far off, and this is quicker to see from their boxes.
      const reach = Math.hypot(...ROOF_BOXES[piece]) + FROM_EDGE * 2;
      const isFar = (axis: "x" | "z", { from, to }: Run) =>
        Math.min(from[axis], to[axis]) > at[axis] + reach ||
        Math.max(from[axis], to[axis]) < at[axis] - reach;
      const meets = (run: Run) =>
        !isFar("x", run) && !isFar("z", run) && meet(wide, [run.from, run.to]);
      if (own.some(meets)) continue;
      const box = boxAt(at, ROOF_BOXES[piece], eighth, APART);
      if (beside.some((other) => meet(box, other))) continue;
      beside.push(box);
      laid[j * across + i].push(box);
      const shape = owners[grid.shape[quarterAt(grid, at)]];
      pieces.push({ piece, ...at, rot: eighth * 45, as: "roof", shape });
    }
  };
  // One field in four at a time, none beside another. So what a change does goes on into a few
  // fields beside it and no further.
  for (const [a, b] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ])
    for (let j = b; j < down; j += 2)
      for (let i = a; i < across; i += 2) dress(i, j);
  return pieces;
}
