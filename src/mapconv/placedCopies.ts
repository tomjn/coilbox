/**
 * Puts down again what is placed on a map, somewhere else and mirrored or turned: for Make
 * symmetric (issue #6103), and for a map that is extended with a copy of itself (#6675).
 */

import type { MapPoint, Mark } from "./mapDoc";
import { copyFolds, type Symmetry } from "./symmetry";
import { headingOf, offsetOf, SYMMETRY_WAYS, type TileWay } from "./tileTurn";

/** A copy of a map, or of a part of it. */
export interface PlacedCopy {
  /** Where a place goes. */
  at: (place: MapPoint) => MapPoint;
  /** How things lie there. */
  way: TileWay;
}

/** The copies that a symmetry makes. */
export const symmetryCopies = (
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): PlacedCopy[] =>
  copyFolds(symmetry, worldWidth, worldHeight).map((at, n) => ({
    at,
    way: SYMMETRY_WAYS[symmetry][n],
  }));

/** A metal spot, a feature or a mark as a copy has it. Its own marks keep their place beside
 *  it, and their pictures are not turned over. */
export function copiedThing<
  T extends MapPoint & { rot?: number; marks?: Mark[] },
>(thing: T, { at, way }: PlacedCopy): T {
  const { rot, marks } = thing;
  return {
    ...thing,
    ...at({ x: thing.x, z: thing.z }),
    ...(rot !== undefined && { rot: headingOf(rot, way) }),
    ...(marks && {
      marks: marks.map((mark) => ({ ...mark, ...offsetOf(mark, way) })),
    }),
  };
}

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
