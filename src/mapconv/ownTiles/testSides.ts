/** What the tests of coilbox's own tiles use to compare the sides of two pieces. */

import type { Sides } from "./field";

type Row = Uint16Array | Uint8Array;

/** The four sides of a square grid, in the order of {@link Sides}. */
export function edges<T extends Row>(grid: T, n: number): Uint16Array[] {
  const line = (at: (i: number) => number) =>
    Uint16Array.from({ length: n }, (_, i) => grid[at(i)]);
  return [
    line((i) => i),
    line((i) => (n - 1) * n + i),
    line((i) => i * n),
    line((i) => i * n + n - 1),
  ];
}

const quarter = (grid: Uint16Array, n: number) =>
  Uint16Array.from(
    grid,
    (_, i) => grid[(n - 1 - (i % n)) * n + Math.floor(i / n)],
  );
const mirror = (grid: Uint16Array, n: number) =>
  Uint16Array.from(grid, (_, i) => grid[i - (i % n) + n - 1 - (i % n)]);

/** The 8 ways a tile can lie, as what each does to a square grid: 0 to 3 quarter turns
 *  clockwise, and the same mirrored from east to west after that. */
export const WAYS = Array.from(
  { length: 8 },
  (_, way) => (grid: Uint16Array, n: number) => {
    let out = grid;
    for (let k = 0; k < way % 4; k++) out = quarter(out, n);
    return way > 3 ? mirror(out, n) : out;
  },
);

/** Which side lies to the east or the west of a tile that is turned, and which way it is
 *  read there. Two tiles fit where these are the same. */
export function sideKey(sides: Sides, way: number, at: "west" | "east") {
  type Side = { kind: string; flip: boolean };
  const back = ({ kind, flip }: Side): Side => ({ kind, flip: !flip });
  let [north, south, west, east] = sides.map(
    ({ kind, flip = false }): Side => ({ kind, flip }),
  );
  for (let k = 0; k < way % 4; k++)
    [north, south, west, east] = [back(west), back(east), south, north];
  if (way > 3) [west, east] = [east, west];
  const { kind, flip } = at === "west" ? west : east;
  // These read the same from both ends.
  const even = kind === "level" || kind === "bed" || kind === "river";
  return even ? kind : `${kind}${flip ? " from its other end" : ""}`;
}
