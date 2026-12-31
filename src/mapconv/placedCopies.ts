/**
 * Puts down again what is placed on a map, somewhere else and mirrored or turned: for Make
 * symmetric (issue #6103), and for a map that is extended with a copy of itself (#6675).
 */

import type { IndoorLook, MapPoint, Mark } from "./mapDoc";
import { imageOf } from "./pieceImages";
import {
  anyAngleWays,
  copyFolds,
  copyPlaces,
  isAnyAngle,
  type Symmetry,
} from "./symmetry";
import {
  between,
  headingOf,
  offsetOf,
  SYMMETRY_WAYS,
  sameWay,
  type TileWay,
} from "./tileTurn";

/** A copy of a map, or of a part of it. */
export interface PlacedCopy {
  /** Where a place goes. */
  at: (place: MapPoint) => MapPoint;
  /** How things lie there. */
  way: TileWay;
}

/** How things lie in each copy that `copyFolds` makes, in the same order. */
const waysOf = (symmetry: Symmetry): readonly TileWay[] =>
  isAnyAngle(symmetry) ? anyAngleWays(symmetry) : SYMMETRY_WAYS[symmetry];

/** The copies that a symmetry makes. */
export const symmetryCopies = (
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): PlacedCopy[] => {
  const ways = waysOf(symmetry);
  return copyFolds(symmetry, worldWidth, worldHeight).map((at, n) => ({
    at,
    way: ways[n],
  }));
};

/**
 * The copies of a tile or a patch that lie clear of it, because one that does not would cover
 * part of it. A copy over the one axis of a mirror or a turn leaves none. With two mirrors, one
 * over a single axis still has a copy across the other, where the last two land on each other.
 */
export function clearCopies<T>(
  own: T,
  copies: T[],
  symmetry: Symmetry,
  overlap: (a: T, b: T) => boolean,
): T[] {
  if (symmetry !== "bothMirrors")
    return copies.some((copy) => overlap(copy, own)) ? [] : copies;
  const clear: T[] = [];
  for (const copy of copies)
    if (![own, ...clear].some((one) => overlap(copy, one))) clear.push(copy);
  return clear;
}

/** How the copies of what stands at a place lie, in the order that `mirrored` gives them. */
export const copyWays = (
  at: MapPoint,
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): TileWay[] =>
  copyPlaces(
    at,
    symmetryCopies(symmetry, worldWidth, worldHeight),
    (copy) => copy.at(at),
    symmetry,
    worldWidth,
    worldHeight,
  ).map(({ fold }) => fold.way);

/** What goes round a spot in a room as a copy has it. Its open side is on the side that the
 *  copy puts it, or on the nearest one for a copy that is turned by less than a quarter. */
export function copiedLook(look: IndoorLook, way: TileWay): IndoorLook {
  if (look.open === undefined) return look;
  // The side is where a feature with this heading looks to.
  const heading = headingOf(-90 * look.open, way);
  const open = [0, 1, 2, 3] as const;
  const quarters = Math.round(heading / 90) % 4;
  return { ...look, open: open[(8 - quarters) % 4] };
}

/** A copy that lay one way and now lies another, as when its original moves from one axis to
 *  the other. Its marks are its own, so they are turned and not taken from the original. */
export function turnedCopy<T extends { marks?: Mark[]; indoor?: IndoorLook }>(
  copy: T,
  from: TileWay,
  to: TileWay,
): T {
  const { marks, indoor } = copy;
  if ((!marks && !indoor) || sameWay(from, to)) return copy;
  const way = between(from, to);
  return {
    ...copy,
    ...(marks && {
      marks: marks.map((mark) => ({ ...mark, ...offsetOf(mark, way) })),
    }),
    ...(indoor && { indoor: copiedLook(indoor, way) }),
  };
}

/** A point of an overlay as a copy has it. A `marks` it carries is a field that coilbox does
 *  not know, so it stays as it is. */
export function copiedPoint<T extends MapPoint & { rot?: number }>(
  point: T,
  { at, way }: PlacedCopy,
): T {
  const { rot } = point;
  return {
    ...point,
    ...at({ x: point.x, z: point.z }),
    ...(rot !== undefined && { rot: headingOf(rot, way) }),
  };
}

/** A metal spot, a feature or a mark as a copy has it. Its own marks keep their place beside
 *  it, and their pictures are not turned over. */
export function copiedThing<
  T extends MapPoint & {
    name?: string;
    rot?: number;
    marks?: Mark[];
    indoor?: IndoorLook;
  },
>(thing: T, copy: PlacedCopy): T {
  const { name, marks, indoor } = thing;
  const placed = copiedPoint(thing, copy);
  const { x, z, rot } = placed;
  return {
    ...placed,
    ...(copy.way.mirror && rot !== undefined && imageOf(name, { x, z, rot })),
    ...(marks && {
      marks: marks.map((mark) => ({ ...mark, ...offsetOf(mark, copy.way) })),
    }),
    ...(indoor && { indoor: copiedLook(indoor, copy.way) }),
  };
}

/** How one kind of thing is copied, and how a copy of it that lay one way lies another. */
export interface Copying<T> {
  copied: (thing: T, copy: PlacedCopy) => T;
  turned: (copy: T, from: TileWay, to: TileWay) => T;
}

/** What has marks of its own: metal spots and features. */
export const MARKED = { copied: copiedThing, turned: turnedCopy };

/** The points of an overlay, whose `marks` is never read. */
export const UNMARKED = {
  copied: copiedPoint,
  turned: <T>(copy: T): T => copy,
};

/** An area along the map as a copy has it, such as that of a tile. */
export function copiedArea(
  { x, z, sizeX, sizeZ }: MapPoint & { sizeX: number; sizeZ: number },
  { at }: Pick<PlacedCopy, "at">,
) {
  const a = at({ x, z });
  const b = at({ x: x + sizeX, z: z + sizeZ });
  return {
    x: Math.min(a.x, b.x),
    z: Math.min(a.z, b.z),
    sizeX: Math.abs(a.x - b.x),
    sizeZ: Math.abs(a.z - b.z),
  };
}
