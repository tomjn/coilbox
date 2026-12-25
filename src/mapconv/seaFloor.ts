/**
 * The floor of the sea in the colour of the world that the map was given (issue #6687).
 * `sea_floor.rs` paints it for Compile and `seaFloorShader.ts` in the 3D view. This is what
 * they paint, and what the switch in Sky and light does.
 */

import type { MapAppearance, SeaFloor, SeaPaint } from "./bindings";
import { seaPaint } from "./engineSea";
import type { TileLook } from "./mapDoc";
import type { Heights } from "./playability";
import { seaShare } from "./seaFloorShader";
import { deadlySea } from "./taProject";
import { STEP } from "./tileGround";
import { lookSettings } from "./tileLook";

const seaOf = (look: TileLook | undefined) =>
  lookSettings(look?.settings)?.water ?? null;

/** Whether the map was given a look with a sea, whose floor can be painted. */
export const hasSea = (look: TileLook | undefined): boolean => !!seaOf(look);

/** The water that the map has now, if a floor can be painted for it. */
export function floorPaint(app: MapAppearance): SeaPaint | undefined {
  const paint = app.voidWater ? undefined : seaPaint(app);
  // Compile divides by these.
  return paint && paint.cover < 1 && paint.light.every((part) => part > 0)
    ? paint
    : undefined;
}

/** What the sea floor of a map that looks like `app` is painted as, or undefined where the
 *  author does not want it painted or the water is their own. */
export function seaFloorOf(
  look: TileLook | undefined,
  app: MapAppearance,
): SeaFloor | undefined {
  const settings = lookSettings(look?.settings);
  const paint = floorPaint(app);
  if (!look?.seaFloor || !settings?.water || !paint) return undefined;
  const deadly = deadlySea(settings);
  return {
    paint,
    // Compile takes whole numbers, and the look can be a stranger's.
    colour: settings.water.colour.map(Math.round) as SeaFloor["colour"],
    kind: deadly === "Lava" ? "lava" : deadly === "Cloud" ? "cloud" : "water",
  };
}

/**
 * `next` with the switch as it is after a step from the look `last`. The first world with a
 * sea turns it on, but not over a floor that an import `painted`. A match to a tile set does
 * not. After that it is the author's own choice, which a look without a sea keeps for the
 * next one. Such a look keeps that an import painted the floor too, because the water that
 * tells of it can be gone by then.
 */
export function withSeaFloor(
  next: TileLook,
  last: TileLook | undefined,
  matched: boolean,
  painted: boolean,
): TileLook {
  const { seaFloor } = last ?? {};
  if (seaFloor !== undefined) return { ...next, seaFloor };
  // Without a value it is off, as for a look from before there was a switch.
  const off = painted || hasSea(last);
  if (!hasSea(next)) return off ? { ...next, seaFloor: false } : next;
  return off || matched ? next : { ...next, seaFloor: true };
}

/** The floor as the joins of terrain tiles take it: the mean colour that bare floor is to be
 *  seen in, and the heights with the tiles and without the patches. */
export interface JoinFloor {
  colour: SeaFloor["colour"];
  heights: Heights;
}

/** The height at a sample, in elmos above the water. */
const heightAt = (
  { words, width, minHeight, maxHeight }: Heights,
  x: number,
  z: number,
) => minHeight + (words[z * width + x] / 65535) * (maxHeight - minHeight);

/** Whether `test` holds for a sample of a square of the map, its edges included. */
function someSample(
  column: number,
  row: number,
  test: (x: number, z: number) => boolean,
): boolean {
  for (let z = row * STEP; z <= (row + 1) * STEP; z++)
    for (let x = column * STEP; x <= (column + 1) * STEP; x++)
      if (test(x, z)) return true;
  return false;
}

/** Whether some of a square of the map can be under water. */
export const isWet = ({ heights }: JoinFloor, column: number, row: number) =>
  someSample(column, row, (x, z) => heightAt(heights, x, z) <= 0);

/** Heights that differ by less than this are the same, because all of them move by a
 *  fraction of it when a tile goes past the highest or lowest ground of the map. */
const SAME_HEIGHT = 0.01;

/** Whether the floor of a square can look other to a join than it did. */
export function floorChanged(
  last: JoinFloor | null,
  next: JoinFloor | null,
  column: number,
  row: number,
): boolean {
  if (last?.heights === next?.heights && last?.colour === next?.colour)
    return false;
  const same = last?.colour.every((part, c) => part === next?.colour[c]);
  if (!last || !next || !same)
    return [last, next].some((floor) => floor && isWet(floor, column, row));
  const [from, to] = [last.heights, next.heights];
  const { words, width } = from;
  const { words: toWords } = to;
  // Most of the map is as it was, and this is asked for all of it after each change of a
  // tile.
  const alike =
    width === to.width &&
    from.minHeight === to.minHeight &&
    from.maxHeight === to.maxHeight;
  return someSample(column, row, (x, z) => {
    const at = z * width + x;
    if (alike && words[at] === toWords[at]) return false;
    const a = heightAt(from, x, z);
    const b = heightAt(to, x, z);
    return (a <= 0 || b <= 0) && Math.abs(a - b) > SAME_HEIGHT;
  });
}

/**
 * Gives the bare floor in the picture of a square, `side` pixels wide with four bytes to
 * each, the colour that it is going to be seen in, but for a tile's `ownSea`. As
 * `Floor::as_seen` in `tile_ground.rs`.
 */
export function floorAsSeen(
  pixels: Uint8ClampedArray | Uint8Array,
  side: number,
  { colour, heights }: JoinFloor,
  column: number,
  row: number,
  ownSea?: number,
): void {
  const at = (pixel: number) => (pixel * STEP) / side;
  for (let z = 0; z < side; z++) {
    const north = Math.floor(at(z));
    const down = at(z) - north;
    for (let x = 0; x < side; x++) {
      const west = Math.floor(at(x));
      const across = at(x) - west;
      const [first, line] = [column * STEP + west, row * STEP + north];
      const along = (z: number) =>
        heightAt(heights, first, z) * (1 - across) +
        heightAt(heights, first + 1, z) * across;
      const height = along(line) * (1 - down) + along(line + 1) * down;
      if (height > 0 || (ownSea !== undefined && height <= ownSea)) continue;
      const share = seaShare(-height);
      for (let c = 0; c < 3; c++) {
        const own = pixels[(z * side + x) * 4 + c];
        pixels[(z * side + x) * 4 + c] = Math.round(
          own + (colour[c] - own) * share,
        );
      }
    }
  }
}
