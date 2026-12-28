/**
 * How a map is symmetric, and where a point's copies land (issue #6072).
 *
 * The names of the three kinds `metalSpots.ts` measures are its own
 * (`MirrorName`): `eastWest` is a left to right mirror, `northSouth` is a top to
 * bottom mirror and `centre` is a half turn. `bothMirrors` is the first two at once, which
 * makes the half turn too. The other kinds are new here. One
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
import { headingOf, offsetOf, type TileWay } from "./tileTurn";

/** So many equal slices round the middle of the map, as a project names them: `ring5`. */
export type Ring = `ring${number}`;

export type Symmetry = NamedSymmetry | Ring;

export type NamedSymmetry =
  | "none"
  | MirrorName
  | "bothMirrors"
  | "diagonal"
  | "otherDiagonal"
  | "quarterTurn";

/** Every kind but a ring, in the order the picker lists them. */
export const SYMMETRIES: readonly NamedSymmetry[] = [
  "none",
  "eastWest",
  "northSouth",
  "bothMirrors",
  "diagonal",
  "otherDiagonal",
  "centre",
  "quarterTurn",
];

/** A half turn is what two sides are. */
export const LEAST_SIDES = 3;
/** The most teams that the engine has, its `MAX_TEAMS`. */
export const MOST_SIDES = 255;

export const ringOf = (sides: number): Ring => `ring${sides}`;

/** How many sides a ring has, or null for any other kind. */
export function ringSides(name: string): number | null {
  const digits = /^ring([1-9]\d*)$/.exec(name)?.[1];
  const sides = Number(digits);
  return digits && sides >= LEAST_SIDES && sides <= MOST_SIDES ? sides : null;
}

export const isRing = (name: string): name is Ring => ringSides(name) !== null;

/** The kind a saved name stands for. A name this coilbox does not know, such as
 *  one a newer coilbox wrote, is `none`. */
export function asSymmetry(name: string): Symmetry {
  if (isRing(name)) return name;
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

const LEFT_TO_RIGHT: Fold = {
  at: (p, w) => ({ x: w - p.x, z: p.z }),
  rot: (r) => -r,
};
const TOP_TO_BOTTOM: Fold = {
  at: (p, _w, h) => ({ x: p.x, z: h - p.z }),
  rot: (r) => 180 - r,
};
const HALF_TURN: Fold = {
  at: (p, w, h) => ({ x: w - p.x, z: h - p.z }),
  rot: (r) => r + 180,
};

const FOLDS: Record<Exclude<NamedSymmetry, "none">, Fold[]> = {
  eastWest: [LEFT_TO_RIGHT],
  northSouth: [TOP_TO_BOTTOM],
  bothMirrors: [LEFT_TO_RIGHT, TOP_TO_BOTTOM, HALF_TURN],
  // From the north west corner to the south east one.
  diagonal: [{ at: (p) => ({ x: p.z, z: p.x }), rot: (r) => 90 - r }],
  // From the north east corner to the south west one.
  otherDiagonal: [
    { at: (p, w, h) => ({ x: w - p.z, z: h - p.x }), rot: (r) => -90 - r },
  ],
  centre: [HALF_TURN],
  quarterTurn: [turn(1), turn(2), turn(3)],
};

/** How things lie in each copy that a ring makes: turned clockwise, by one slice more in
 *  each. The first slice is the one clockwise from north. */
export const ringWays = (ring: Ring): TileWay[] => {
  const sides = ringSides(ring) ?? 0;
  return Array.from({ length: Math.max(0, sides - 1) }, (_, n) => ({
    turn: (4 * (n + 1)) / sides,
    mirror: false,
  }));
};

/** A place this near an edge of the map, in elmos, is on it. A thing on the edge that is
 *  found again from its copy can be out by a rounding. */
const ON_EDGE = 1e-6;

const toEdge = (at: number, side: number) =>
  Math.abs(at) < ON_EDGE ? 0 : Math.abs(at - side) < ON_EDGE ? side : at;

/** Things turned about the middle of the map, whatever its shape. */
const turned = (way: TileWay): Fold => ({
  at: (p, w, h) => {
    const { x, z } = offsetOf({ x: p.x - w / 2, z: p.z - h / 2 }, way);
    return { x: toEdge(w / 2 + x, w), z: toEdge(h / 2 + z, h) };
  },
  rot: (rot) => headingOf(rot, way),
});

const foldsOf = (symmetry: Exclude<Symmetry, "none">): Fold[] =>
  isRing(symmetry) ? ringWays(symmetry).map(turned) : FOLDS[symmetry];

/** Whether a copy at a place is left out because that is outside the map. Every other kind
 *  takes the map onto itself. */
export const isLeftOut = (
  { x, z }: MapPoint,
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): boolean =>
  isRing(symmetry) &&
  !(x >= 0 && z >= 0 && x <= worldWidth && z <= worldHeight);

/** An angle in degrees from 0 up to 360. */
export function normalRot(rot: number): number {
  return ((rot % 360) + 360) % 360;
}

/**
 * The places that folds take a point to, each once and without its own. A point on the axis
 * maps to itself, which is not a copy. With two mirrors, one on a single axis also has two
 * folds that take it to the same place.
 */
export function placesOf<T>(
  pos: MapPoint,
  folds: readonly T[],
  at: (fold: T) => MapPoint,
): { fold: T; at: MapPoint }[] {
  const places: { fold: T; at: MapPoint }[] = [];
  const same = (a: MapPoint, b: MapPoint) => a.x === b.x && a.z === b.z;
  for (const fold of folds) {
    const to = at(fold);
    if (!same(to, pos) && !places.some((one) => same(one.at, to)))
      places.push({ fold, at: to });
  }
  return places;
}

/**
 * {@link placesOf} without the copies that are left out. All that lists the copies of a
 * thing goes through here, because they are paired by their number in the list.
 */
export function copyPlaces<T>(
  pos: MapPoint,
  folds: readonly T[],
  at: (fold: T) => MapPoint,
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): { fold: T; at: MapPoint }[] {
  return placesOf(pos, folds, at).filter(
    (one) => !isLeftOut(one.at, symmetry, worldWidth, worldHeight),
  );
}

/**
 * The other positions a point maps to: one for a mirror or a half turn, three
 * for a quarter turn or two mirrors, none for `none` and any kind the map's shape rules
 * out. A point on an axis has fewer. A ring has one for each slice but its own, without
 * those outside the map.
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
  return copyPlaces(
    pos,
    foldsOf(symmetry),
    (fold) => fold.at(pos, worldWidth, worldHeight),
    symmetry,
    worldWidth,
    worldHeight,
  ).map(({ at }) => at);
}

/**
 * One function per copy the symmetry makes, each taking a point to its place in
 * that copy. Unlike {@link mirrored} a point on the axis is answered too, with
 * itself, so a whole shape can be taken across. So is one that a ring takes outside the
 * map, which {@link isLeftOut} tells.
 */
export function copyFolds(
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): ((pos: MapPoint) => MapPoint)[] {
  if (symmetry === "none" || !usable(symmetry, worldWidth, worldHeight)) {
    return [];
  }
  return foldsOf(symmetry).map(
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
  return copyPlaces(
    feature,
    foldsOf(symmetry),
    (fold) => fold.at(feature, worldWidth, worldHeight),
    symmetry,
    worldWidth,
    worldHeight,
  ).map(({ fold, at }) => ({ ...at, rot: normalRot(fold.rot(feature.rot)) }));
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
  const folds = copyFolds(symmetry, worldWidth, worldHeight);
  return copyPlaces(
    owner,
    folds,
    (fold) => fold(owner),
    symmetry,
    worldWidth,
    worldHeight,
  ).map(({ fold, at }) =>
    owner.marks?.map((mark) => {
      const to = fold({ x: owner.x + mark.x, z: owner.z + mark.z });
      return { ...mark, x: to.x - at.x, z: to.z - at.z };
    }),
  );
}

/** What is drawn to show a kind on a map: lines for a mirror's axis and between the slices
 *  of a ring, and a mark at the centre for a turn. */
export interface Axis {
  lines: [MapPoint, MapPoint][];
  centre: MapPoint | null;
}

const NO_AXIS: Axis = { lines: [], centre: null };

/** The place a share of the way from the middle of the map to its edge. `slices` is how far
 *  round it is, clockwise from north. */
function towardsEdge(
  slices: number,
  ring: Ring,
  share: number,
  w: number,
  h: number,
): MapPoint {
  const turn = (4 * slices) / (ringSides(ring) ?? 1);
  const { x, z } = offsetOf({ x: 0, z: -1 }, { turn, mirror: false });
  const edge = Math.min(w / 2 / Math.abs(x), h / 2 / Math.abs(z));
  return { x: w / 2 + x * edge * share, z: h / 2 + z * edge * share };
}

/** The place halfway from the middle of the map to its edge in each slice of a ring,
 *  clockwise from north. None for any other kind or for a map of no size. */
export const sliceMiddles = (
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): MapPoint[] =>
  isRing(symmetry) && worldWidth > 0 && worldHeight > 0
    ? Array.from({ length: ringSides(symmetry) ?? 0 }, (_, n) =>
        towardsEdge(n + 0.5, symmetry, 0.5, worldWidth, worldHeight),
      )
    : [];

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
  if (isRing(symmetry)) {
    const middle = { x: w / 2, z: h / 2 };
    return {
      lines: Array.from({ length: ringSides(symmetry) ?? 0 }, (_, n) => [
        middle,
        towardsEdge(n, symmetry, 1, w, h),
      ]),
      centre: null,
    };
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
    case "bothMirrors":
      return {
        lines: [
          ...axisOf("eastWest", w, h).lines,
          ...axisOf("northSouth", w, h).lines,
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
