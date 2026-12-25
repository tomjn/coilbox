import { useMemo } from "react";
import { type Heights, heightsOf } from "./playability";

const heightOr = (typed: string, otherwise: number) => {
  const n = Number(typed);
  return typed.trim() === "" || !Number.isFinite(n) ? otherwise : n;
};

/**
 * The ground that `mapcompile` makes of a map with no heightmap (issue #6700): level, at
 * Min height, or at 0 while that is empty. Null while there is a heightmap or the map's
 * size in elmos is not known.
 */
export function useFlatHeights(
  heightmap: string,
  worldWidth: number,
  worldHeight: number,
  minh: string,
  maxh: string,
): Heights | null {
  const flat = heightmap.trim() === "" && worldWidth > 0 && worldHeight > 0;
  const grid = useMemo(() => {
    if (!flat) return null;
    const width = Math.floor(worldWidth / 8) + 1;
    const height = Math.floor(worldHeight / 8) + 1;
    return { words: new Uint16Array(width * height), width, height };
  }, [flat, worldWidth, worldHeight]);
  const low = heightOr(minh, 0);
  const high = heightOr(maxh, 1);
  return useMemo(() => grid && heightsOf(grid, low, high), [grid, low, high]);
}
