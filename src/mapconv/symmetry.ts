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
import { type Copy, imageOf } from "./pieceImages";
import { headingOf, offsetOf, type TileWay } from "./tileTurn";

/** So many equal slices round the middle of the map, as a project names them: `ring5`. */
export type Ring = `ring${number}`;

/** A mirror across a line through the middle of the map, by its angle in degrees clockwise
 *  from north, from 0 up to 180: `line22.5`. */
export type Line = `line${number}`;

export type Symmetry = NamedSymmetry | Ring | Line;

export type NamedSymmetry =
  | "none"
  | MirrorName
  | "bothMirrors"
  | "diagonal"
  | "otherDiagonal"
  | "quarterTurn";

/** Every kind but a ring and a line, in the order the picker lists them. */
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

/** So many decimals of a degree are left when an angle is worked out, which takes the
 *  rounding off it. */
const ANGLE_DECIMALS = 6;

/** The line at an angle in degrees. A line has two ends, so 180 is 0. */
export function lineOf(angle: number): Line {
  const turned = ((angle % 180) + 180) % 180;
  return `line${Number(turned.toFixed(ANGLE_DECIMALS)) % 180}`;
}

/** The angle of a line, or null for any other kind. */
export function lineAngle(name: string): number | null {
  const digits = /^line(-?\d+(\.\d+)?)$/.exec(name)?.[1];
  return digits === undefined ? null : Number(digits);
}

export const isLine = (name: string): name is Line => lineAngle(name) !== null;

/** Whether a kind turns or mirrors by any angle. Its copies can then lie between the samples
 *  of the map, and outside the map. Every other kind takes the map onto itself. */
export const isAnyAngle = (name: string): name is Ring | Line =>
  isRing(name) || isLine(name);

/** Whether terrain tiles get copies. They turn by quarter turns only. */
export const copiesTiles = (symmetry: Symmetry): boolean =>
  !isRing(symmetry) && (lineAngle(symmetry) ?? 0) % 45 === 0;

/** The kind a saved name stands for. A name this coilbox does not know, such as
 *  one a newer coilbox wrote, is `none`. */
export function asSymmetry(name: string): Symmetry {
  if (isRing(name)) return name;
  const angle = lineAngle(name);
  if (angle !== null) return lineOf(angle);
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

/** How things lie in each copy that a ring or a line makes. Those of a ring are turned
 *  clockwise, by one slice more in each. The first slice is the one clockwise from north. */
export const anyAngleWays = (symmetry: Ring | Line): TileWay[] => {
  const angle = lineAngle(symmetry);
  if (angle !== null) return [{ turn: (2 * angle) / 90, mirror: true }];
  const sides = ringSides(symmetry) ?? 0;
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

/** Things turned or mirrored about the middle of the map, whatever its shape. */
const turned = (way: TileWay): Fold => ({
  at: (p, w, h) => {
    const { x, z } = offsetOf({ x: p.x - w / 2, z: p.z - h / 2 }, way);
    return { x: toEdge(w / 2 + x, w), z: toEdge(h / 2 + z, h) };
  },
  rot: (rot) => headingOf(rot, way),
});

const foldsOf = (symmetry: Exclude<Symmetry, "none">): Fold[] =>
  isAnyAngle(symmetry) ? anyAngleWays(symmetry).map(turned) : FOLDS[symmetry];

/** Whether a copy at a place is left out because that is outside the map. */
export const isLeftOut = (
  { x, z }: MapPoint,
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): boolean =>
  isAnyAngle(symmetry) &&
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

/** How far apart, in elmos, two positions can be and still be the same place. */
export const SAME_PLACE = 0.5;

export const near = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.z - b.z) <= SAME_PLACE;

/** What stands at whole elmos can be 0.71 beside the slanted line that it was put on, and its
 *  mirror image is then twice as far from it. */
const OWN_IMAGE = 1.5;

/** Whether the mirror image of a place is so near that the place is on the line. */
export const isOwnImage = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) <= OWN_IMAGE && Math.abs(a.z - b.z) <= OWN_IMAGE;

/**
 * {@link placesOf} without the copies that are left out. What is on a mirror line at any
 * angle has none. All that lists the copies of a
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
    (one) =>
      !isLeftOut(one.at, symmetry, worldWidth, worldHeight) &&
      !(isLine(symmetry) && isOwnImage(one.at, pos)),
  );
}

/**
 * The other positions a point maps to: one for a mirror or a half turn, three
 * for a quarter turn or two mirrors, none for `none` and any kind the map's shape rules
 * out. A point on an axis has fewer. A ring has one for each slice but its own. Those of a
 * ring or a line that would be outside the map are left out.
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
 * itself, so a whole shape can be taken across. So is one that a ring or a line takes
 * outside the map, which {@link isLeftOut} tells.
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

/** Whether a fold mirrors things, and does not only turn them. */
const isMirror = ({ rot }: Fold) => normalRot(rot(90) - rot(0)) === 270;

/**
 * The copies of a feature, as {@link mirrored} places them, each facing the way
 * the original's reflection or turn would, in degrees from 0 up to 360. With a `name` that is
 * of an indoor piece, a mirrored one is what the image of that piece is.
 */
export function mirroredFeature(
  feature: MapPoint & { rot: number; name?: string },
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): Copy[] {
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
  ).map(({ fold, at }) => {
    const copy = { ...at, rot: normalRot(fold.rot(feature.rot)) };
    return isMirror(fold) ? imageOf(feature.name, copy) : copy;
  });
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

/** The place a share of the way from the middle of the map to its edge. `turn` is how far
 *  round it is, in quarter turns clockwise from north. */
function towardsEdge(
  turn: number,
  share: number,
  w: number,
  h: number,
): MapPoint {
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
        towardsEdge(
          (4 * (n + 0.5)) / (ringSides(symmetry) ?? 1),
          0.5,
          worldWidth,
          worldHeight,
        ),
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
        towardsEdge((4 * n) / (ringSides(symmetry) ?? 1), 1, w, h),
      ]),
      centre: null,
    };
  }
  const angle = lineAngle(symmetry);
  if (angle !== null) {
    const end = (turn: number) => towardsEdge(turn, 1, w, h);
    return { lines: [[end(angle / 90), end(angle / 90 + 2)]], centre: null };
  }
  switch (symmetry as Exclude<NamedSymmetry, "none">) {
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
