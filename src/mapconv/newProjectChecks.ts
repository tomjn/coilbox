/** What New project says about a choice that it cannot make a map of (issue #6700). */

import { t } from "@lingui/core/macro";
import type { StartFrom } from "./bindings";
import { tooLargeToCompile } from "./groundSize";
import { validSide } from "./pages/components/MapSize";

/** Each side of a ground picture is a multiple of this many pixels. */
const SIDE = 1024;

interface Size {
  width: number;
  height: number;
}

/** Whether `mapcompile` takes a ground picture with these sides. */
export const wholeSides = ({ width, height }: Size): boolean =>
  width > 0 && height > 0 && width % SIDE === 0 && height % SIDE === 0;

/** The size nearest to a picture's own that can be compiled. */
export function nearestSize({ width, height }: Size): Size {
  const to = (round: (n: number) => number, side: number) =>
    Math.max(1, round(side / SIDE)) * SIDE;
  const near = { width: to(Math.round, width), height: to(Math.round, height) };
  return tooLargeToCompile(near.width, near.height)
    ? { width: to(Math.floor, width), height: to(Math.floor, height) }
    : near;
}

export function wrongSidesText(picture: Size): string {
  const { width, height } = picture;
  const near = nearestSize(picture);
  const nearWidth = near.width;
  const nearHeight = near.height;
  return t`This picture is ${width} × ${height}px. Each side must be a multiple of ${SIDE}px, such as ${nearWidth} × ${nearHeight}px.`;
}

/** The drawer's fields as typed. Those of the other ways to start are not looked at. */
export interface NewProjectFields {
  from: StartFrom;
  name: string;
  parent: string;
  texture: string;
  width: string;
  height: string;
  /** Ground height, of a blank map. */
  ground: string;
  seed: string;
  highest: string;
  deepest: string;
  taMap: boolean;
  /** The game of a folder that holds only maps has not been found. */
  needsGame: boolean;
  /** The trees and rocks of the map have been read. */
  sceneryRead: boolean;
}

const above0 = (typed: string) => Number.isFinite(+typed) && +typed > 0;

/** What is to be done before the project can be made, or null when these fields are all
 *  right. What the drawer says beside a field of its own is left out. */
export function toDoFirst(fields: NewProjectFields): string | null {
  const { from } = fields;
  if (from === "ta") {
    if (fields.needsGame)
      return t`Pick the Total Annihilation or TA: Kingdoms folder.`;
    if (!fields.taMap) return t`Pick a map.`;
  }
  if (fields.name.trim() === "") return t`Type a map name.`;
  if (fields.parent === "") return t`Pick a location.`;
  if (from === "ta" && !fields.sceneryRead)
    return t`The map's trees and rocks have not been read.`;
  if (from === "images" && fields.texture === "") return t`Pick a texture.`;
  if (from === "blank" || from === "generated") {
    if (!validSide(Number(fields.width)))
      return t`Width must be an even number, 2 or more.`;
    if (!validSide(Number(fields.height)))
      return t`Height must be an even number, 2 or more.`;
  }
  if (from === "blank" && !above0(fields.ground))
    return t`Ground height must be more than 0.`;
  if (from === "generated") {
    const seed = Number(fields.seed);
    if (fields.seed.trim() === "" || !Number.isInteger(seed) || seed < 0)
      return t`Seed must be a whole number, 0 or more.`;
    if (!above0(fields.highest)) return t`Highest ground must be more than 0.`;
    if (!above0(fields.deepest)) return t`Deepest sea must be more than 0.`;
  }
  return null;
}
