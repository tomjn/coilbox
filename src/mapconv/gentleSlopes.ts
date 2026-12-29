/**
 * How steep the ground is in the cells of 2 by 2 squares that the engine measures, and which
 * of it counts as gentle, for what weathers the ground of a map (issue #7425).
 */

import { maxSlopeValue } from "./playability";

/** The elmos between two height samples. */
const STEP = 8;

/** The slope that a hovercraft climbs with the engine's default `maxSlope`, which is 22.5
 *  degrees. Ground up to there is gentle and never gets steeper than that. */
export const GENTLE = maxSlopeValue(15);
/**
 * The engine's slope of the cell with this sample in its middle, as `slopeMap` has it. The
 * engine takes two corners of each square. `mirrored` takes the other two, which is the slope
 * of the same ground on the other side of a map. A height is so many `unit`s of an elmo.
 */
export function slopeAt(
  heights: ArrayLike<number>,
  middle: number,
  width: number,
  mirrored: boolean,
  unit = 1,
): number {
  let sum = 0;
  let least = 1;
  const flip = mirrored ? 1 : 0;
  for (let down = -1; down <= 0; down++)
    for (let along = -1; along <= 0; along++) {
      const at = middle + down * width + along;
      const one = heights[at + flip];
      const beside = heights[at + 1 - flip];
      const below = heights[at + width + flip];
      const across = heights[at + width + 1 - flip];
      for (let half = 0; half < 2; half++) {
        const a = (half ? below - across : beside - one) * unit;
        const b = (half ? beside - across : below - one) * unit;
        const up = STEP / Math.sqrt(a * a + STEP * STEP + b * b);
        sum += up;
        if (up < least) least = up;
      }
    }
  const mean = sum / 8;
  return 1 - (least + (mean - least) * (least / mean));
}

/** The middles of these cells and of the eight round each, on a map of so many samples. A
 *  sample on the side of a cell is on that of the next one too. */
export function aroundCell(
  middles: readonly number[],
  width: number,
  height: number,
): number[] {
  const found = new Set<number>();
  for (const middle of middles) {
    const x = middle % width;
    const z = (middle - x) / width;
    for (let row = z - 2; row <= z + 2; row += 2)
      for (let to = x - 2; to <= x + 2; to += 2)
        if (row > 0 && to > 0 && row < height - 1 && to < width - 1)
          found.add(row * width + to);
  }
  return [...found];
}
