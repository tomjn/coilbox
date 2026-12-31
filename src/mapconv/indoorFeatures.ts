/**
 * The pieces of indoor maps among the features of a map (issue #7495).
 *
 * A project holds each piece as one feature. What blocks beside it, such as the posts of a
 * door, is worked out from its place when the map is written. So it goes along when the author
 * moves or turns the piece, and no feature list or 3D view shows it.
 */

import {
  featureName,
  INDOOR_PREFIX,
  type IndoorPiece,
  pieceOfFeature,
  placedPiece,
} from "@/lego/indoorPieces";
import { portableCos, portableSin } from "@/lego/portableAngles";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import type { MapFeature, MapPoint } from "./mapDoc";

/** The squares that a piece stands on. The engine moves what blocks to them. */
const GRID = 8;
const onGrid = (v: number) => Math.round(v / GRID) * GRID + 0;

/** What the name of a feature says on screen. */
export const featureLabel = (name: string) =>
  pieceOfFeature(name)?.label ?? name;

/** How far the feature of a piece is from the piece's own origin. */
function ahead({ forward = 0 }: IndoorPiece, rot: number): MapPoint {
  const angle = (rot * Math.PI) / 180;
  return { x: forward * portableSin(angle), z: forward * portableCos(angle) };
}

const originOf = ({ x, z, rot }: MapFeature, piece: IndoorPiece) => {
  const by = ahead(piece, rot);
  return { x: x - by.x, z: z - by.z };
};

/** Where a feature goes that the author puts at `at`. A piece has its own origin there, on the
 *  grid, or else no wall bay would meet the next. */
export function placeOf(name: string, at: MapPoint, rot: number): MapPoint {
  const piece = pieceOfFeature(name);
  if (!piece) return at;
  const by = ahead(piece, rot);
  return { x: onGrid(at.x) + by.x, z: onGrid(at.z) + by.z };
}

/** How far `features` go when they are dragged by `by`. One piece among them keeps all on the
 *  grid. */
export function moveOf(
  features: readonly MapFeature[],
  by: MapPoint,
): MapPoint {
  if (!features.some(({ name }) => pieceOfFeature(name))) return by;
  return { x: onGrid(by.x), z: onGrid(by.z) };
}

/** `features` as they go into a map: each piece with what blocks beside it. */
export function withBlocks(features: readonly MapFeature[]): MapFeature[] {
  return features.flatMap((feature) => {
    const piece = pieceOfFeature(feature.name);
    if (!piece) return feature;
    const [itself, ...blocks] = placedPiece(
      piece.name,
      originOf(feature, piece),
      feature.rot,
    );
    return [{ ...feature, name: itself.name }, ...blocks];
  });
}

/** What a map's own files place, without what {@link withBlocks} would add again. */
export function withoutBlocks<T extends { type: string }>(
  spots: readonly T[],
): T[] {
  return spots.flatMap((spot) => {
    if (!spot.type.startsWith(INDOOR_PREFIX)) return spot;
    const piece = pieceOfFeature(spot.type);
    // An author can have a feature of their own with such a name.
    if (!piece) return /^cbi_block_\d+x\d+$/.test(spot.type) ? [] : spot;
    return { ...spot, type: featureName(piece.name) };
  });
}

/** Splits the map's own types into the pieces, as the picker lists them, and the rest. */
export function splitPieces(types: readonly PickerFeature[]) {
  const pieces: PickerFeature[] = [];
  const rest: PickerFeature[] = [];
  for (const type of types) {
    const piece = pieceOfFeature(type.name);
    if (!piece) {
      if (!type.name.startsWith(`${INDOOR_PREFIX}block_`)) rest.push(type);
    } else if (type.name === featureName(piece.name))
      pieces.push({ ...type, piece: piece.label });
  }
  return { pieces, rest };
}
