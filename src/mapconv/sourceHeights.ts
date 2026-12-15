import { useEffect, useMemo, useState } from "react";
import { errorText } from "../lib/helpers";
import { getHeightWords, getImageInfo } from "./imageCache";
import { type Heights, heightsOf } from "./playability";

/**
 * A heightmap image's heights at the size the compile will write, for the
 * playability figures before there is a compiled map to read them from.
 *
 * The range is the form's minimum and maximum height. Both must be numbers: a
 * range left blank is the compiler's to work out, and measuring buildings on a
 * guess would put a false share on the screen, so it says so instead.
 */
export function useSourceHeights(
  path: string | undefined,
  minHeight: string,
  maxHeight: string,
): { heights: Heights | null; error: string | null } {
  const [read, setRead] = useState<{
    path: string;
    words: { words: Uint16Array; width: number; height: number } | null;
    error: string | null;
  } | null>(null);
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
  }, [path]);

  const min = minHeight.trim() === "" ? Number.NaN : Number(minHeight);
  const max = maxHeight.trim() === "" ? Number.NaN : Number(maxHeight);
  const current = read?.path === path ? read : null;
  const words = current?.words ?? null;
  const heights = useMemo(
    () =>
      words && Number.isFinite(min) && Number.isFinite(max)
        ? heightsOf(words, min, max)
        : null,
    [words, min, max],
  );
  if (!path) return { heights: null, error: null };
  if (current?.error) return { heights: null, error: current.error };
  if (words && !heights) {
    return {
      heights: null,
      error: "the minimum and maximum height are not set",
    };
  }
  return { heights, error: null };
}
