/**
 * The quarters of the grid that rooms are laid on (issue #7502): what one can be, its number, and
 * the ones beside it. `roomGrid.ts` says how they are named.
 */

import type { MapPoint } from "./mapDoc";
import { SQUARE } from "./roomShapes";

/** What a quarter of a square is. */
export const LAND = 0;
export const FLOOR = 1;
export const SOLID = 2;
export const DROP = 3;
/** What is beside the map. No quarter of a grid is this. */
export const END = 4;

/** How many squares there are from west to east, and from north to south. */
export interface GridSize {
  across: number;
  down: number;
}

/** The number of a quarter, or -1 off the map. */
export const indexAt = (
  { across, down }: GridSize,
  i: number,
  j: number,
  q: number,
) =>
  i < 0 || j < 0 || i >= across || j >= down ? -1 : (j * across + i) * 4 + q;

/** The number of the quarter that a place is in, or -1 off the map. */
export function quarterAt(grid: GridSize, { x, z }: MapPoint): number {
  const [i, j] = [Math.floor(x / SQUARE), Math.floor(z / SQUARE)];
  const [u, v] = [x / SQUARE - i, z / SQUARE - j];
  if (v < u) return indexAt(grid, i, j, v < 1 - u ? 0 : 1);
  return indexAt(grid, i, j, v > 1 - u ? 2 : 3);
}

/** The three quarters beside one, or -1 off the map. The first is across the side of the
 *  square, which is 1.41 times as long as the other two. */
export function besides(grid: GridSize, n: number): [number, number, number] {
  const square = n >> 2;
  const q = n & 3;
  const i = square % grid.across;
  const j = (square - i) / grid.across;
  const over = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ][q];
  return [
    indexAt(grid, i + over[0], j + over[1], (q + 2) % 4),
    square * 4 + ((q + 1) % 4),
    square * 4 + ((q + 3) % 4),
  ];
}
