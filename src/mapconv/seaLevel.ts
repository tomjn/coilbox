/**
 * The sum behind the Sea level control (issue #6074). The sea is always at
 * height 0, so raising it by N is lowering both ends of the height range by N.
 * A sea level here is how far the sea stands above the heightmap's black, which
 * is the minimum height with its sign turned.
 */

/** What a heightmap's words say about water, counted once. */
export interface WaterCounts {
  low: number;
  high: number;
  /** `below[w]` is the number of samples whose word is less than `w`. */
  below: Uint32Array;
}

export function waterCounts(words: Uint16Array): WaterCounts {
  const below = new Uint32Array(65537);
  let low = 65535;
  let high = 0;
  for (const word of words) {
    below[word + 1]++;
    if (word < low) low = word;
    if (word > high) high = word;
  }
  for (let w = 1; w < below.length; w++) below[w] += below[w - 1];
  return { low, high, below };
}

/** From just under the lowest ground to just over the highest. */
export function seaLevelBounds(
  { low, high }: WaterCounts,
  min: number,
  max: number,
): [number, number] {
  const step = (max - min) / 65536;
  return [Math.floor(low * step) - 1, Math.ceil(high * step) + 1];
}

/** A height without the digits that float arithmetic leaves behind. */
const tidy = (height: number) => Math.round(height * 1000) / 1000 + 0;

/** The two heights with the sea at `level`, the land the same shape. */
export function heightsAtSeaLevel(
  level: number,
  min: number,
  max: number,
): { minHeight: number; maxHeight: number } {
  return { minHeight: tidy(-level), maxHeight: tidy(max - min - level) };
}

/** The share of the heightmap's samples below height 0, from 0 to 1. */
export function underWaterShare(
  { below }: WaterCounts,
  min: number,
  max: number,
): number {
  const word = Math.ceil((-min * 65536) / (max - min));
  return below[Math.min(65536, Math.max(0, word))] / below[65536];
}
