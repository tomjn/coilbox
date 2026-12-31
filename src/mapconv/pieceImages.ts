/**
 * What the copy of a feature is on the other side of a mirror (issue #7632).
 *
 * A feature can be turned and not mirrored. The copy of one that is the same left and right only
 * needs the right turn, which `symmetry.ts` gives. An engine, a fin or a corner of the indoor
 * library is not the same, and `IndoorPiece.image` says what its copy is.
 */

import {
  featureName,
  featureOffset,
  type IndoorPiece,
  indoorPiece,
  pieceOfFeature,
} from "@/lego/indoorPieces";
import type { MapPoint } from "./mapDoc";

/** Where a copy is and which way it faces. */
export interface Copy extends MapPoint {
  /** Degrees. */
  rot: number;
  /** The feature that it is, where that is another one. */
  name?: string;
}

const hundredths = (v: number) => Math.round(v * 100) / 100 + 0;

/** The copy of the feature called `name` in a mirror. `copy` is where that feature itself would
 *  stand there, and how it would face if its left half were like its right half. */
export function imageOf(name: string | undefined, copy: Copy): Copy {
  const piece = name && pieceOfFeature(name);
  if (!piece || !piece.image) return copy;
  const { piece: other, turn = 0 } = piece.image;
  const image = other ? indoorPiece(other) : piece;
  const rot = (copy.rot + turn) % 360;
  // The two are images of each other about their own origins, which are not always where their
  // features stand.
  const from = placeFrom({ ...piece, along: -(piece.along ?? 0) }, copy.rot);
  const to = placeFrom(image, rot);
  return {
    x: copy.x + hundredths(to.x - from.x),
    z: copy.z + hundredths(to.z - from.z),
    rot,
    ...(other && { name: featureName(other) }),
  };
}

/** Where the feature of a piece stands from the piece's own origin. */
function placeFrom(piece: IndoorPiece, rot: number): MapPoint {
  const { beside, ahead } = featureOffset(piece, rot);
  return { x: beside.x + ahead.x, z: beside.z + ahead.z };
}
