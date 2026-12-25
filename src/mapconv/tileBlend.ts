/**
 * Blends the joins of terrain tiles in the 3D view (issue #6446). `tile_blend.rs` does the
 * same for Compile and says why it works this way, and `shared/tile-layouts.json` tests
 * both.
 *
 * Each tile keeps its own ground and gets an amount added, which is whole at the join and
 * nothing at the width. The amounts are worked out for one square of the grid at a time.
 */

import { TILE_GRID } from "./tileGround";

/** The widths there are, in elmos on each side of a join. */
export const BLEND_WIDTHS = [0, 16, 32, 48, 64] as const;
export type BlendWidth = (typeof BLEND_WIDTHS)[number];
/** The width of a map whose author has not chosen one. */
export const DEFAULT_BLEND: BlendWidth = 32;

/** How far the first and the last point of a side are from its corners, in elmos. */
const FIRST = 8;

/** Two colours that differ by this or less are left alone, and from twice this they are
 *  blended fully. `ALIKE` in `tile_blend.rs` says how it was measured. */
const ALIKE = 15;

/** Blending does not take land lower than this, or the sea floor nearer the surface. */
const SURFACE = 0.5;

/** Ground this little above a tile's own sea is level with it. Adding up its height leaves
 *  less than this behind. */
const AT_SEA = 0.001;

/** What a tile has at a place on the edge of a square. */
export interface EdgePoint {
  own: readonly number[];
  /** The height just inside the edge, or negative infinity for a colour. */
  inside: number;
}

/** What a tile has round the edge of a square. */
export interface TileEdge {
  /** North west, north east, south west and south east. */
  corners: readonly EdgePoint[];
  /** West, east, north and south, each from the north or the west. The points are evenly
   *  spread, the first and the last {@link FIRST} from the corners. */
  sides: readonly (readonly EdgePoint[])[];
}

/** What is at a square: a tile by its number, the author's ground, or nothing where the
 *  map has ended. */
export type Near = { tile: number; edge: TileEdge } | "ground" | "off";

/** The edge of the square whose sample at a column and row `height` answers, with `step`
 *  samples from side to side. */
export function heightEdge(
  height: (x: number, z: number) => number,
  step: number,
): TileEdge {
  const last = step - 1;
  const point = (
    x: number,
    z: number,
    inX: number,
    inZ: number,
  ): EdgePoint => ({ own: [height(x, z)], inside: height(inX, inZ) });
  const side = (of: (n: number) => EdgePoint) =>
    Array.from({ length: last }, (_, n) => of(n + 1));
  return {
    corners: [
      point(0, 0, 1, 1),
      point(step, 0, last, 1),
      point(0, step, 1, last),
      point(step, step, last, last),
    ],
    sides: [
      side((z) => point(0, z, 1, z)),
      side((z) => point(step, z, last, z)),
      side((x) => point(x, 0, x, 1)),
      side((x) => point(x, step, x, last)),
    ],
  };
}

/** The edge of a square's picture, which has `side` pixels to a side and four bytes to
 *  each. Colours are means of 16 elmos along the edge by 8 deep. */
export function colourEdge(
  pixels: Uint8ClampedArray | Uint8Array,
  side: number,
): TileEdge {
  const scale = side / TILE_GRID;
  const mean = (
    left: number,
    top: number,
    wide: number,
    high: number,
  ): EdgePoint => {
    // At least a pixel, for a map so long that a square has only a few.
    const span = (from: number, long: number) => {
      const end = Math.max(1, Math.ceil((from + long) * scale));
      return [Math.min(Math.floor(from * scale), end - 1), end];
    };
    const [west, east] = span(left, wide);
    const [north, south] = span(top, high);
    const sum = [0, 0, 0];
    for (let z = north; z < south; z++)
      for (let x = west; x < east; x++)
        for (let c = 0; c < 3; c++) sum[c] += pixels[(z * side + x) * 4 + c];
    const count = (east - west) * (south - north);
    return {
      own: sum.map((part) => part / count),
      inside: Number.NEGATIVE_INFINITY,
    };
  };
  const [long, deep] = [16, 8];
  const far = TILE_GRID - long;
  const strip = (of: (at: number) => EdgePoint) =>
    Array.from({ length: TILE_GRID / long }, (_, n) => of(n * long));
  return {
    corners: [
      mean(0, 0, long, long),
      mean(far, 0, long, long),
      mean(0, far, long, long),
      mean(far, far, long, long),
    ],
    sides: [
      strip((z) => mean(0, z, deep, long)),
      strip((z) => mean(TILE_GRID - deep, z, deep, long)),
      strip((x) => mean(x, 0, long, deep)),
      strip((x) => mean(x, TILE_GRID - deep, long, deep)),
    ],
  };
}

/** How much of the amount at a join is left at `distance` from it. */
function fall(distance: number, width: number): number {
  const t = Math.min(1, distance / width);
  return 1 - t * t * (3 - 2 * t);
}

/** How much of a difference is blended away: all of one of heights, and none of one of
 *  colours that good joins have too. */
export const allOf = () => 1;
export const pastAlike = (difference: number) =>
  Math.min(1, Math.max(0, (difference - ALIKE) / ALIKE));

type Values = readonly number[];

/** The mean of `values`, which is exactly their value where they are the same. */
const mean = (values: readonly Values[]): number[] =>
  values[0].map((first, n) => {
    let off = 0;
    for (const value of values) off += value[n] - first;
    return first + off / values.length;
  });

/** A height once a trench there is filled up to `inside`. */
export const filledTo = (own: number, inside: number): number =>
  own < 0 ? Math.max(own, inside) : own;

/** What a point has once a trench there is filled up to `inside`. */
const filled = (point: EdgePoint, inside: number): Values =>
  point.own.map((own) => filledTo(own, inside));

/** The squares that meet at a corner, from the north west to the south east: what each has
 *  there, and the amounts that take them to their mean. */
function corner(
  squares: readonly Near[],
  share: (difference: number) => number,
) {
  const tiles = squares.map((near, place) =>
    typeof near === "string"
      ? null
      : { tile: near.tile, point: near.edge.corners[3 - place] },
  );
  const here = tiles.filter((one) => one !== null);
  const inside = Math.min(...here.map((one) => one.point.inside));
  // The squares of one tile have the same, or its art would get a seam where there is no
  // join.
  const values = tiles.map(
    (one) =>
      one &&
      mean(
        here
          .filter((other) => other.tile === one.tile)
          .map((other) => filled(other.point, inside)),
      ),
  );
  const all = values.filter((value) => value !== null);
  const parts = all[0].map((_, n) => all.map((value) => value[n]));
  const difference = Math.max(
    ...parts.map((part) => Math.max(...part) - Math.min(...part)),
  );
  const some = squares.includes("ground") ? 0 : share(difference);
  const amounts = values.map(
    (value) =>
      value &&
      mean(all.map((other) => other.map((part, n) => part - value[n]))).map(
        (off) => off * some,
      ),
  );
  return { values, amounts };
}

/** What a side with these `points` and `ends` has at a distance from its first corner. */
function along(
  points: readonly Values[],
  ends: readonly Values[],
  at: number,
): Values {
  const last = TILE_GRID - FIRST;
  const gap = (last - FIRST) / (points.length - 1);
  let from = ends[0];
  let to = points[0];
  let share = at / FIRST;
  if (at >= last) {
    from = points[points.length - 1];
    to = ends[1];
    share = (at - last) / FIRST;
  } else if (at >= FIRST) {
    const place = (at - FIRST) / gap;
    const before = Math.floor(place);
    from = points[before];
    to = points[before + 1];
    share = place - before;
  }
  return from.map((part, n) => part + (to[n] - part) * share);
}

/** For each side, its two corners, the place of the square across it among the nine, and
 *  the side that this has there. */
const SIDES = [
  { ends: [0, 2], across: 3, theirs: 1 },
  { ends: [1, 3], across: 5, theirs: 0 },
  { ends: [0, 1], across: 1, theirs: 3 },
  { ends: [2, 3], across: 7, theirs: 2 },
] as const;

/** What to add in a square, at each pair of the places along a side that it was made for.
 *  All of them have a number for each part of a value, one after another. */
export interface Amounts {
  sides: Float64Array[];
  corners: Values[];
  /** How much is left at each place of what is at the nearer side. */
  falls: Float64Array;
  places: readonly number[];
}

/**
 * The amounts for the square in the middle of the nine in `around`, row by row from the
 * north west. `places` are distances from a corner in elmos. Null where there is nothing to
 * add.
 */
export function blendAmounts(
  around: readonly Near[],
  width: number,
  share: (difference: number) => number,
  places: readonly number[],
): Amounts | null {
  const middle = around[4];
  if (width === 0 || typeof middle === "string") return null;
  const joined = around.some(
    (near) => typeof near !== "string" && near.tile !== middle.tile,
  );
  if (!joined) return null;
  const corners = [0, 1, 2, 3].map((n) => {
    const first = Math.floor(n / 2) * 3 + (n % 2);
    return corner(
      [0, 1, 3, 4].map((place) => around[first + place]),
      share,
    );
  });
  const zero = middle.edge.corners[0].own.map(() => 0);
  // The place of this square among those at a corner is opposite to the corner's own.
  const atCorner = corners.map(({ amounts }, n) => amounts[3 - n] ?? zero);

  const sides = SIDES.map(({ ends, across, theirs }, side) => {
    const near = around[across];
    let towards = (_: number): Values => zero;
    if (typeof near !== "string" && near.tile !== middle.tile) {
      const mine = middle.edge.sides[side];
      const other = near.edge.sides[theirs];
      const line = (points: readonly EdgePoint[]) =>
        points.map((point, n) =>
          filled(point, Math.min(mine[n].inside, other[n].inside)),
        );
      const endsOf = (square: number) =>
        ends.map((end) => {
          const row = Math.floor(square / 3) - Math.floor(end / 2);
          const column = (square % 3) - (end % 2);
          return corners[end].values[row * 2 + column] ?? zero;
        });
      const own = { points: line(mine), ends: endsOf(4) };
      const its = { points: line(other), ends: endsOf(across) };
      towards = (at) => {
        const here = along(own.points, own.ends, at);
        const there = along(its.points, its.ends, at);
        const off = there.map((part, n) => part - here[n]);
        const some = share(Math.max(...off.map(Math.abs)));
        return off.map((part) => (part / 2) * some);
      };
    }
    const bends = ends.map((end, n) => {
      const there = towards(TILE_GRID * n);
      return atCorner[end].map((part, c) => part - there[c]);
    });
    const parts = zero.length;
    const out = new Float64Array(places.length * parts);
    places.forEach((at, place) => {
      const far = at > TILE_GRID / 2;
      const left = fall(far ? TILE_GRID - at : at, width);
      const bend = bends[far ? 1 : 0];
      towards(at).forEach((part, c) => {
        out[place * parts + c] = part + left * bend[c];
      });
    });
    return out;
  });
  const nothing =
    atCorner.every((amount) => amount.every((part) => part === 0)) &&
    sides.every((side) => side.every((part) => part === 0));
  if (nothing) return null;
  return {
    sides,
    corners: atCorner,
    falls: Float64Array.from(places, (at) =>
      fall(Math.min(at, TILE_GRID - at), width),
    ),
    places,
  };
}

/** What to add to part `c` of the value at the places with these numbers. */
export function amountAt(
  { sides, corners, falls, places }: Amounts,
  x: number,
  z: number,
  c: number,
): number {
  const parts = corners[0].length;
  const east = places[x] > TILE_GRID / 2 ? 1 : 0;
  const south = places[z] > TILE_GRID / 2 ? 1 : 0;
  const across = falls[x];
  const down = falls[z];
  // Near a corner both sides have what is at the corner, so it is taken away once.
  return (
    across * sides[east][z * parts + c] +
    down * sides[2 + south][x * parts + c] -
    across * down * corners[south * 2 + east][c]
  );
}

/** The height `own` with `amount` added, on the same side as before of the map's water and
 *  of `ownSea`, the tile's own. That sea is in the tile's picture, so floor that came out of
 *  it would be blue ground. */
export function lifted(own: number, amount: number, ownSea?: number): number {
  const hold = (height: number, sea: number, under: boolean) =>
    under
      ? Math.min(height, Math.max(own, sea - SURFACE))
      : Math.max(height, Math.min(own, sea + SURFACE));
  const height = hold(own + amount, 0, own < 0);
  // Ground level with its own sea is painted as sea. Level ground at 0 is not, and can rise.
  return ownSea === undefined
    ? height
    : hold(height, ownSea, own <= ownSea + AT_SEA);
}

/** The places of the pixels along a side of a square that has `side` of them. */
export const pixelPlaces = (side: number): number[] =>
  Array.from({ length: side }, (_, n) => ((n + 0.5) * TILE_GRID) / side);

/** Adds `amounts`, made for the {@link pixelPlaces} of `side`, to a square's picture, which
 *  has four bytes to a pixel. */
export function tintSquare(
  pixels: Uint8ClampedArray | Uint8Array,
  side: number,
  amounts: Amounts,
): void {
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++)
      for (let c = 0; c < 3; c++) {
        const at = (z * side + x) * 4 + c;
        const part = Math.floor(pixels[at] + amountAt(amounts, x, z, c) + 0.5);
        pixels[at] = Math.min(255, Math.max(0, part));
      }
}
