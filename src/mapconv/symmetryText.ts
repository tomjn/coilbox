/** What each symmetry kind is called in the picker and on the stage. */

import { t } from "@lingui/core/macro";
import type { Symmetry } from "./symmetry";

/** The kind's name in the Symmetry section's picker. */
export function symmetryLabel(symmetry: Symmetry): string {
  switch (symmetry) {
    case "none":
      return t`None`;
    case "eastWest":
      return t`Left to right`;
    case "northSouth":
      return t`Top to bottom`;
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
  switch (symmetry) {
    case "none":
      return "";
    case "eastWest":
      return t`Mirror: left to right`;
    case "northSouth":
      return t`Mirror: top to bottom`;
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

/** Why a kind that needs a square map is off, for its tooltip. */
export function squareReason(worldWidth: number, worldHeight: number): string {
  return worldWidth > 0 && worldHeight > 0
    ? t`Needs a square map. This one is ${worldWidth} by ${worldHeight}.`
    : t`Needs a square map.`;
}
