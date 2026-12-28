import * as THREE from "three";
import { NEUTRAL } from "../model";

/**
 * How a place's name is drawn (issue #7322).
 *
 * On a map with ground, a name crosses snow, sand and towns, so it has a hard
 * dark outline, and a place nobody owns has a light name to stand out from it.
 *
 * Over the dark sky of a galaxy or theatre map a soft shadow is enough. Names
 * there may overlap, and an outline would cut letters off the name behind.
 */

/** The name of a place nobody owns, on a map with ground. */
const NEUTRAL_ON_GROUND = "#d5dae2";

/**
 * One hard shadow in each of eight directions. Not a text stroke, which covers
 * the letters where the webview has no `paint-order` for HTML text.
 */
const OUTLINE = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
]
  .map(([x, y]) => `${x}px ${y}px 0 #0b0f16`)
  .join(",");

/** The `text-shadow` that sets a name off from what is behind it. */
export const nameShadow = (onGround: boolean): string =>
  onGround ? OUTLINE : "0 1px 4px rgba(0,0,0,0.95)";

/** A name's colour: its owner's, mixed towards white to keep it legible. */
export function nameColour(
  owner: string | undefined,
  ownerColor: (owner: string | undefined) => THREE.Color,
  onGround: boolean,
): string {
  if (onGround && (!owner || owner === NEUTRAL)) return NEUTRAL_ON_GROUND;
  const mixed = ownerColor(owner).clone().lerp(new THREE.Color(0xffffff), 0.3);
  return `#${mixed.getHexString()}`;
}
