/**
 * How a map is extended with a copy of itself (issue #6675). The map stays whole, and the
 * copy lies beside it with a gap between them or none. `copies.rs` has the same rules for the
 * pictures and the heights.
 */

import type { Extension, ExtensionWay } from "./bindings";
import type { MapPoint } from "./mapDoc";
import { type PlacedCopy, symmetryCopies } from "./placedCopies";
import { type Resized, resizedBy } from "./resizePlaced";
import { eachSide, type Side, UNIT } from "./resizeSides";
import type { Symmetry } from "./symmetry";
import { UNTURNED } from "./tileTurn";

export const EXTENSION_WAYS: readonly ExtensionWay[] = [
  "mirrored",
  "turned",
  "repeated",
];

type MapSides = Resized["from"];

const isUpright = (side: Side) => side === "north" || side === "south";
/** Whether the copy is west or north of the map. */
const isBefore = (side: Side) => side === "west" || side === "north";

/** The map size units that are added at each side of a map of `size` elmos. */
export const addedUnits = ({ side, gap }: Extension, size: MapSides) =>
  eachSide((one) =>
    one === side
      ? (isUpright(side) ? size.height : size.width) / UNIT + gap
      : 0,
  );

/**
 * The symmetries of a map that is extended with a copy to the west or east, to the north or
 * south, or both ways. `across` and `down` are how each copy lies.
 */
export function extendedSymmetries({
  across,
  down,
}: {
  across?: ExtensionWay;
  down?: ExtensionWay;
}): Symmetry[] {
  const both = [across, down].filter((way) => way !== undefined);
  const count = (way: ExtensionWay) => both.filter((one) => one === way).length;
  const turns =
    both.length === 1
      ? count("turned") === 1
      : count("mirrored") === 2 ||
        (count("turned") === 1 && count("repeated") === 1);
  return [
    ...(across === "mirrored" ? (["eastWest"] as const) : []),
    ...(down === "mirrored" ? (["northSouth"] as const) : []),
    ...(turns ? (["centre"] as const) : []),
  ];
}

/** The symmetry of a map once it is extended. */
export const extendedSymmetry = ({ side, way }: Extension): Symmetry =>
  extendedSymmetries(isUpright(side) ? { down: way } : { across: way })[0] ??
  "none";

export interface Extended {
  resized: Resized;
  /** From a place on the new map that the old one covers to that on the copy. */
  copy: PlacedCopy;
  /** The other way round. */
  back: PlacedCopy["at"];
  /** Where the map and its copy are on the new map. */
  own: MapPoint & MapSides;
  other: MapPoint & MapSides;
}

/** Where a map of `from` and its copy go. */
export function extended(extension: Extension, from: MapSides): Extended {
  const { side } = extension;
  const units = addedUnits(extension, from);
  const resized = resizedBy(from, units);
  const { by, to } = resized;
  const far = units[side] * UNIT * (isBefore(side) ? -1 : 1);
  const shift = isUpright(side) ? { x: 0, z: far } : { x: far, z: 0 };
  const other = { x: by.x + shift.x, z: by.z + shift.z, ...from };
  const parts = { resized, own: { ...by, ...from }, other };
  const [fold] = symmetryCopies(
    extendedSymmetry(extension),
    to.width,
    to.height,
  );
  // Done twice, a mirror or a half turn is undone.
  if (fold) return { ...parts, copy: fold, back: fold.at };
  const moved = (sign: 1 | -1) => (at: MapPoint) => ({
    x: at.x + sign * shift.x,
    z: at.z + sign * shift.z,
  });
  return {
    ...parts,
    copy: { at: moved(1), way: UNTURNED },
    back: moved(-1),
  };
}

/** The line where the copy begins, in elmos from the north west corner of the map as it
 *  is. */
export function copyStart(
  extension: Extension,
  size: MapSides,
): [MapPoint, MapPoint] {
  const { width, height } = size;
  const gap = extension.gap * UNIT;
  switch (extension.side) {
    case "west":
      return [
        { x: -gap, z: 0 },
        { x: -gap, z: height },
      ];
    case "east":
      return [
        { x: width + gap, z: 0 },
        { x: width + gap, z: height },
      ];
    case "north":
      return [
        { x: 0, z: -gap },
        { x: width, z: -gap },
      ];
    case "south":
      return [
        { x: 0, z: height + gap },
        { x: width, z: height + gap },
      ];
  }
}

/** How high the ground will be at a place, in elmos from the north west corner of the map as
 *  it is. */
export function extendedHeight(
  at: MapPoint,
  extension: Extension,
  size: MapSides,
  groundAt: (at: MapPoint) => number,
): number {
  const { resized, back } = extended(extension, size);
  const { by } = resized;
  const axis = isUpright(extension.side) ? "z" : "x";
  const length = axis === "z" ? size.height : size.width;
  const gap = extension.gap * UNIT;
  const along = at[axis];
  if (along >= 0 && along <= length) return groundAt(at);
  const onCopy = (place: MapPoint) => {
    const { x, z } = back({ x: place.x + by.x, z: place.z + by.z });
    return groundAt({ x: x - by.x, z: z - by.z });
  };
  const away = isBefore(extension.side) ? -along : along - length;
  if (away >= gap) return onCopy(at);
  const mine = isBefore(extension.side) ? 0 : length;
  const theirs = isBefore(extension.side) ? -gap : length + gap;
  const low = groundAt({ ...at, [axis]: mine });
  const t = away / gap;
  return low + (onCopy({ ...at, [axis]: theirs }) - low) * t * t * (3 - 2 * t);
}
