/** What each symmetry kind is called in the picker and on the stage. */

import { t } from "@lingui/core/macro";
import type { MirrorKeep } from "./bindings";
import {
  isLine,
  isRing,
  type Line,
  lineAngle,
  type NamedSymmetry,
  ringSides,
  type Symmetry,
} from "./symmetry";

/** The kind's name in the Symmetry section's picker. */
export function symmetryLabel(symmetry: Symmetry): string {
  if (isRing(symmetry)) return t`Ring`;
  if (isLine(symmetry)) return t`Mirror at an angle`;
  switch (symmetry) {
    case "none":
      return t`None`;
    case "eastWest":
      return t`Left to right`;
    case "northSouth":
      return t`Top to bottom`;
    case "bothMirrors":
      return t`Left to right and top to bottom`;
    case "diagonal":
      return t`Diagonal, top left to bottom right`;
    case "otherDiagonal":
      return t`Diagonal, top right to bottom left`;
    case "centre":
      return t`Half turn`;
    case "quarterTurn":
      return t`Quarter turn`;
  }
}

/** The note at the bottom right of the stage. Empty for `none`. */
export function symmetryNote(symmetry: Symmetry): string {
  const sides = ringSides(symmetry);
  if (sides !== null) return t`Ring: ${sides} sides`;
  const angle = lineAngle(symmetry);
  if (angle !== null) return t`Mirror: at ${angle}°`;
  switch (symmetry as NamedSymmetry) {
    case "none":
      return "";
    case "eastWest":
      return t`Mirror: left to right`;
    case "northSouth":
      return t`Mirror: top to bottom`;
    case "bothMirrors":
      return t`Mirror: left to right and top to bottom`;
    case "diagonal":
      return t`Mirror: top left to bottom right`;
    case "otherDiagonal":
      return t`Mirror: top right to bottom left`;
    case "centre":
      return t`Half turn`;
    case "quarterTurn":
      return t`Quarter turn`;
  }
}

/** The names of the two sides of a line, 0 and then 1 of `LineSide`, by the compass direction
 *  nearest to square on to it. */
export function lineSides(line: Line): readonly [MirrorKeep, MirrorKeep] {
  const pairs: [MirrorKeep, MirrorKeep][] = [
    ["west", "east"],
    ["northWest", "southEast"],
    ["north", "south"],
    ["northEast", "southWest"],
    ["east", "west"],
  ];
  return pairs[Math.round((lineAngle(line) ?? 0) / 45)];
}

/** A side, half or quarter Make symmetric can keep. */
export function keepLabel(keep: MirrorKeep): string {
  switch (keep) {
    case "west":
      return t`West`;
    case "east":
      return t`East`;
    case "north":
      return t`North`;
    case "south":
      return t`South`;
    case "northEast":
      return t`North east`;
    case "southWest":
      return t`South west`;
    case "northWest":
      return t`North west`;
    case "southEast":
      return t`South east`;
  }
}

/** Why a kind that needs a square map is off, for its tooltip. */
export function squareReason(worldWidth: number, worldHeight: number): string {
  return worldWidth > 0 && worldHeight > 0
    ? t`Needs a square map. This one is ${worldWidth} by ${worldHeight}.`
    : t`Needs a square map.`;
}
