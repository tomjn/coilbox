/**
 * How a map is symmetric, and where a point's copies land (issue #6072).
 *
 * The names of the three kinds `metalSpots.ts` measures are its own
 * (`MirrorName`): `eastWest` is a left to right mirror, `northSouth` is a top to
 * bottom mirror and `centre` is a half turn. The other kinds are new here. One
 * set of names serves both, so the playability panel and the placing tools
 * agree on what a kind is.
 *
 * Positions are in elmos from the map's north west corner, as in
 * `coilbox-map.json`. A feature's `rot` is a heading in degrees, as in the
 * engine: 0 faces south (+z) and 90 faces east (+x).
 *
 * Pure arithmetic, so it runs anywhere and tests without a scene.
 */

import type { MapPoint, Mark } from "./mapDoc";
import type { MirrorName } from "./metalSpots";

export type Symmetry =
  | "none"
  | MirrorName
  | "diagonal"
  | "otherDiagonal"
  | "quarterTurn";

/** Every kind, in the order the picker lists them. */
export const SYMMETRIES: readonly Symmetry[] = [
  "none",
  "eastWest",
  "northSouth",
  "diagonal",
  "otherDiagonal",
  "centre",
  "quarterTurn",
];

/** The kind a saved name stands for. A name this coilbox does not know, such as
 *  one a newer coilbox wrote, is `none`. */
export function asSymmetry(name: string): Symmetry {
  return SYMMETRIES.find((s) => s === name) ?? "none";
}

/** Whether a kind only works on a square map. A diagonal of a wide map does not
 *  fold the map onto itself, and nor does a quarter turn. */
export function needsSquare(symmetry: Symmetry): boolean {
  return (
    symmetry === "diagonal" ||
    symmetry === "otherDiagonal" ||
    symmetry === "quarterTurn"
  );
}

/** Whether a kind can be used on a map this size. An unknown size (0) cannot
 *  be told to be square. */
export function usable(
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): boolean {
  return (
    !needsSquare(symmetry) || (worldWidth > 0 && worldWidth === worldHeight)
  );
}

/** The kind to apply to a map this size: the saved one, or `none` when the
 *  map's shape rules it out. */
export function effective(
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): Symmetry {
  return usable(symmetry, worldWidth, worldHeight) ? symmetry : "none";
}

interface Fold {
  at: (p: MapPoint, w: number, h: number) => MapPoint;
  /** The heading, in degrees, of something that faced `rot` before. */
  rot: (rot: number) => number;
}

/** A quarter turn about the map's centre, `turns` times. Square maps only. */
function turn(turns: 1 | 2 | 3): Fold {
  return {
    at: (p, w, h) => {
      let u = p.x - w / 2;
      let v = p.z - h / 2;
      for (let i = 0; i < turns; i++) [u, v] = [-v, u];
      return { x: w / 2 + u, z: h / 2 + v };
    },
    rot: (rot) => rot - 90 * turns,
  };
}

const FOLDS: Record<Exclude<Symmetry, "none">, Fold[]> = {
  eastWest: [{ at: (p, w) => ({ x: w - p.x, z: p.z }), rot: (r) => -r }],
  northSouth: [
    { at: (p, _w, h) => ({ x: p.x, z: h - p.z }), rot: (r) => 180 - r },
  ],
  // From the north west corner to the south east one.
  diagonal: [{ at: (p) => ({ x: p.z, z: p.x }), rot: (r) => 90 - r }],
  // From the north east corner to the south west one.
  otherDiagonal: [
    { at: (p, w, h) => ({ x: w - p.z, z: h - p.x }), rot: (r) => -90 - r },
  ],
  centre: [
    { at: (p, w, h) => ({ x: w - p.x, z: h - p.z }), rot: (r) => r + 180 },
  ],
  quarterTurn: [turn(1), turn(2), turn(3)],
};

/** Degrees in `[0, 360)`. */
function heading(rot: number): number {
  return ((rot % 360) + 360) % 360;
}

/**
 * The other positions a point maps to: one for a mirror or a half turn, three
 * for a quarter turn, none for `none`. A point on the axis maps to itself, which
 * is not a copy, so it gives none. So does any kind the map's shape rules out.
 */
export function mirrored(
  pos: MapPoint,
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): MapPoint[] {
  if (symmetry === "none" || !usable(symmetry, worldWidth, worldHeight)) {
    return [];
  }
  return FOLDS[symmetry]
    .map((fold) => fold.at(pos, worldWidth, worldHeight))
    .filter((p) => p.x !== pos.x || p.z !== pos.z);
}

/**
 * One function per copy the symmetry makes, each taking a point to its place in
 * that copy. Unlike {@link mirrored} a point on the axis is answered too, with
 * itself, so a whole shape can be taken across.
 */
export function copyFolds(
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): ((pos: MapPoint) => MapPoint)[] {
  if (symmetry === "none" || !usable(symmetry, worldWidth, worldHeight)) {
    return [];
  }
  return FOLDS[symmetry].map(
    (fold) => (pos) => fold.at(pos, worldWidth, worldHeight),
  );
}

/** What a feature's copies are given: where, and which way they face. */
export interface FeatureCopy extends MapPoint {
  rot: number;
}

/**
 * The copies of a feature, as {@link mirrored} places them, each facing the way
 * the original's reflection or turn would, in degrees from 0 up to 360.
 */
export function mirroredFeature(
  feature: MapPoint & { rot: number },
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): FeatureCopy[] {
  if (symmetry === "none" || !usable(symmetry, worldWidth, worldHeight)) {
    return [];
  }
  const copies: FeatureCopy[] = [];
  for (const fold of FOLDS[symmetry]) {
    const at = fold.at(feature, worldWidth, worldHeight);
    if (at.x === feature.x && at.z === feature.z) continue;
    copies.push({ ...at, rot: heading(fold.rot(feature.rot)) });
  }
  return copies;
}

/**
 * The marks of each copy {@link mirrored} makes of `owner`, in the same order.
 * Each mark stays on the side of its spot that the symmetry puts it on. The
 * picture itself is not turned over. Undefined for an owner with none.
 */
export function mirroredMarks(
  owner: MapPoint & { marks?: Mark[] },
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): (Mark[] | undefined)[] {
  return copyFolds(symmetry, worldWidth, worldHeight).flatMap((fold) => {
    const at = fold(owner);
    if (at.x === owner.x && at.z === owner.z) return [];
    const marks = owner.marks?.map((mark) => {
      const to = fold({ x: owner.x + mark.x, z: owner.z + mark.z });
      return { ...mark, x: to.x - at.x, z: to.z - at.z };
    });
    return [marks];
  });
}

/** What is drawn to show a kind on a map: lines for a mirror's axis, and a mark
 *  at the centre for a turn. */
export interface Axis {
  lines: [MapPoint, MapPoint][];
  centre: MapPoint | null;
}

const NO_AXIS: Axis = { lines: [], centre: null };

/** Where to draw a kind's axis on a map this size. Nothing for `none`, for a
 *  kind the map's shape rules out, or for a map of no size. */
export function axisOf(
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): Axis {
  const w = worldWidth;
  const h = worldHeight;
  if (
    symmetry === "none" ||
    w <= 0 ||
    h <= 0 ||
    !usable(symmetry, worldWidth, worldHeight)
  ) {
    return NO_AXIS;
  }
  switch (symmetry) {
    case "eastWest":
      return {
        lines: [
          [
            { x: w / 2, z: 0 },
            { x: w / 2, z: h },
          ],
        ],
        centre: null,
      };
    case "northSouth":
      return {
        lines: [
          [
            { x: 0, z: h / 2 },
            { x: w, z: h / 2 },
          ],
        ],
        centre: null,
      };
    case "diagonal":
      return {
        lines: [
          [
            { x: 0, z: 0 },
            { x: w, z: h },
          ],
        ],
        centre: null,
      };
    case "otherDiagonal":
      return {
        lines: [
          [
            { x: w, z: 0 },
            { x: 0, z: h },
          ],
        ],
        centre: null,
      };
    case "centre":
    case "quarterTurn":
      return { lines: [], centre: { x: w / 2, z: h / 2 } };
  }
}
