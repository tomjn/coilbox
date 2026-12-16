import { useEffect, useMemo, useState } from "react";
import { errorText } from "../lib/helpers";
import { getHeightWords, getImageInfo } from "./imageCache";
import { type Heights, heightsOf } from "./playability";

/** How long the heightmap and the range have to sit still before the heights
 *  are built again, so typing a number does not build them for each digit. */
export const HEIGHTS_DELAY_MS = 400;

interface Grid {
  words: Uint16Array;
  width: number;
  height: number;
}

/**
 * A heightmap image's words as `mapcompile` writes them into the `.smf`.
 *
 * An image that is not `width` by `height` is resized first, taking the sample
 * at or before each point. Then, unless `noclamp` is set, its lowest and
 * highest words are stretched to the whole 16 bit range, in the compiler's
 * single precision.
 */
export function compiledHeightGrid(
  source: Grid,
  width: number,
  height: number,
  noclamp: boolean,
): Grid {
  let words = source.words;
  if (source.width !== width || source.height !== height) {
    words = new Uint16Array(width * height);
    for (let z = 0; z < height; z++) {
      const row = Math.floor((z * source.height) / height) * source.width;
      for (let x = 0; x < width; x++) {
        words[z * width + x] =
          source.words[row + Math.floor((x * source.width) / width)];
      }
    }
  }
  if (noclamp) return { words, width, height };
  let low = 65535;
  let high = 0;
  for (const word of words) {
    if (word < low) low = word;
    if (word > high) high = word;
  }
  const range = high - low;
  const out = new Uint16Array(words.length);
  for (let i = 0; range > 0 && i < words.length; i++) {
    out[i] = Math.fround(Math.fround((words[i] - low) / range) * 65535);
  }
  return { words: out, width, height };
}

/** `value` as it was first given, then each change once it has sat still. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), HEIGHTS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/**
 * A heightmap image's heights as the compile will write them, for the
 * playability figures and layers before there is a compiled map to read them
 * from.
 *
 * The range is the form's minimum and maximum height. Both must be numbers: a
 * range left blank is the compiler's to work out, and measuring on a guess
 * would put a false share on the screen, so it says so instead.
 *
 * `worldWidth` and `worldHeight` are the map's size in elmos, 0 until known.
 * `revision` changes when the file at `path` has been written again.
 */
export function useSourceHeights(
  path: string | undefined,
  minHeight: string,
  maxHeight: string,
  {
    worldWidth,
    worldHeight,
    noclamp,
    revision = "",
  }: {
    worldWidth: number;
    worldHeight: number;
    noclamp: boolean;
    revision?: string;
  },
): {
  heights: Heights | null;
  error: string | null;
  /** The words the compile will write, there even while the range is not. */
  words?: Uint16Array;
} {
  const [read, setRead] = useState<{
    path: string;
    words: Grid | null;
    error: string | null;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the trigger to read again
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    // The longest edge asked for is the image's own, so nothing is resampled.
    // The info call is the one the heightmap's own preview makes, so it is
    // answered from the cache.
    getImageInfo(path)
      .then((info) => getHeightWords(path, Math.max(info.width, info.height)))
      .then((words) => {
        if (!cancelled) setRead({ path, words, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) setRead({ path, words: null, error: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  const range = useSettled(JSON.stringify([minHeight, maxHeight, noclamp]));
  const [settledMin, settledMax, settledNoclamp] = JSON.parse(range) as [
    string,
    string,
    boolean,
  ];
  const min = settledMin.trim() === "" ? Number.NaN : Number(settledMin);
  const max = settledMax.trim() === "" ? Number.NaN : Number(settledMax);
  const current = read?.path === path ? read : null;
  const words = current?.words ?? null;
  // The heightmap has one sample for each 8 elmo square corner.
  const width = Math.floor(worldWidth / 8) + 1;
  const height = Math.floor(worldHeight / 8) + 1;
  const sized = width > 1 && height > 1;
  const grid = useMemo(
    () =>
      words && sized
        ? compiledHeightGrid(words, width, height, settledNoclamp)
        : null,
    [words, sized, width, height, settledNoclamp],
  );
  const heights = useMemo(
    () =>
      grid && Number.isFinite(min) && Number.isFinite(max)
        ? heightsOf(grid, min, max)
        : null,
    [grid, min, max],
  );
  if (!path) return { heights: null, error: null };
  if (current?.error) return { heights: null, error: current.error };
  if (words && !(Number.isFinite(min) && Number.isFinite(max))) {
    return {
      heights: null,
      error: "the minimum and maximum height are not set",
      words: grid?.words,
    };
  }
  return { heights, error: null, words: grid?.words };
}
