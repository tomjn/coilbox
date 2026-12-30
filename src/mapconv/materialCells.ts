/**
 * Which cell of its picture a material with `cells` shows at a place (issue #7452). Such a
 * picture is a grid of 16 by 16 cells, so that a floor of metal plates does not repeat.
 *
 * The rule is whole numbers only, because the 3D view's shader, this file and Compile must all
 * pick the same cell. `shared/ground-materials.json` has places to test each with. In Rust:
 *
 * 1. Turn the place in elmos as the material is turned, and divide by the elmos that a cell
 *    covers, which is `tileSize / 16`:
 *    `across = (x * cos + z * sin) * 16 / tileSize`, `down = (z * cos - x * sin) * 16 / tileSize`.
 *    `cx` and `cy` are the floor of those as `i32`, before any wrap. They can be negative.
 * 2. `hash` takes both as `u32` by an `as` cast, uses `wrapping_mul`, and shifts as `u32`.
 * 3. `noise` shifts `i32`, so that a negative place rounds down. No sum in it leaves `i32`.
 * 4. A corner of a cell is rusty by `isRusty`. The state of a cell is a bit for each corner:
 *    1 north west, 2 north east, 4 south west and 8 south east. Two cells side by side
 *    share two corners, so rust runs on from one to the next.
 * 5. The cell is `state * 16 + design`. So a state is a row of the picture, a design is a
 *    column, and north west is the first of both.
 * 6. The design is by `designAt`, which lays the ground out as a deck. What goes on over the
 *    side of a cell lies beside what it goes on into: design 0 is a channel from west to east,
 *    1 is a walkway from north to south and 2 is where the two cross, 3 and 4 are one long
 *    plate, and 5 to 8 are one plate of two by two. Each of 9 to 15 stands alone.
 */

import type { MapPoint, Material } from "./mapDoc";
import { turnOf } from "./tileTurn";

/** The cells along each side of a picture. There are 16 states of 16 designs, so a material
 *  cannot have another number. */
export const CELLS = 16;

/** The pixels along the side of a cell in the 3D view. */
export const CELL_SIDE = 128;

/** The corners between two values of the noise, as a power of two, and the seed of each size.
 *  By these seeds between 13 and 19% of the corners of a map are rusty at the tile size and the
 *  angle that Metal has, for sides from 8 to 32. */
const LARGE = { bits: 3, seed: 1507 };
const SMALL = { bits: 2, seed: 1508 };
/** A corner above this is rusty. A higher limit is less rust. */
const LIMIT = 32500;

export function hash(x: number, y: number, seed: number): number {
  let n =
    Math.imul(x, 0x8da6b343) ^
    Math.imul(y, 0xd8163841) ^
    Math.imul(seed, 0xcb1ab31f);
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return (n ^ (n >>> 16)) >>> 0;
}

/** Values from 0 to 255 at every `1 << bits` corners, and what lies between them times the
 *  square of that. */
function noise(
  x: number,
  y: number,
  { bits, seed }: { bits: number; seed: number },
): number {
  const side = 1 << bits;
  const [column, row] = [x >> bits, y >> bits];
  const [east, south] = [x - column * side, y - row * side];
  const value = (across: number, down: number) =>
    hash(column + across, row + down, seed) >>> 24;
  const north = value(0, 0) * (side - east) + value(1, 0) * east;
  const below = value(0, 1) * (side - east) + value(1, 1) * east;
  return north * (side - south) + below * south;
}

/** Whether the corner north west of a cell is rusty. Each size of noise counts as much as its
 *  factor and its square: 2 times 64 for the large one, and 4 times 16 for the small one. */
export const isRusty = (x: number, y: number): boolean =>
  noise(x, y, LARGE) * 2 + noise(x, y, SMALL) * 4 > LIMIT;

/** The designs of a cell that stands alone, by the kind of its section: light, mixed or dark.
 *  A hatch (14) and vents (13) are one in sixteen of these, and most cells do not stand alone. */
const SINGLE = [
  [9, 9, 9, 9, 10, 10, 12, 12, 9, 9, 15, 10, 9, 14, 13, 9],
  [9, 9, 10, 10, 11, 11, 12, 12, 15, 15, 9, 10, 11, 14, 13, 9],
  [11, 11, 11, 11, 9, 12, 12, 11, 10, 10, 11, 9, 11, 15, 13, 12],
];
/** Of sixteen blocks of two by two cells, how many are one deck plate. In the others each row is
 *  one long plate for so many in sixteen, or two cells that stand alone. */
const DECK = [10, 5, 1];
const LONG = [7, 9, 11];

/**
 * The deck is cut in sections by straight channels, about 8 cells apart. There is one for each
 * eighth line, 0 to 3 cells after it, by a hash. Those from north to south start and end at one
 * from west to east, and are elsewhere in each row of sections.
 *
 * It takes 4.3 hashes on average and 8 at the most. Take each only where this does.
 */
export function designAt(x: number, y: number): number {
  const [insideX, insideY] = [x & 7, y & 7];
  const channelY = hash(y >> 3, 0, 1601) >>> 30;
  const row = (y >> 3) - (insideY < channelY ? 1 : 0);
  const channelX = hash(x >> 3, row, 1602) >>> 30;
  if (insideY === channelY) {
    // The channel above ends at this one, and the one below starts at it.
    const above = hash(x >> 3, row - 1, 1602) >>> 30;
    return insideX === channelX || insideX === above ? 2 : 0;
  }
  if (insideX === channelX) return 1;
  const column = (x >> 3) - (insideX < channelX ? 1 : 0);
  const kind = [0, 1, 1, 2][hash(column, row, 1603) >>> 30];
  // A block that a channel goes through has cells that stand alone.
  if ((insideX ^ 1) !== channelX && (insideY ^ 1) !== channelY) {
    if (hash(x >> 1, y >> 1, 1604) >>> 28 < DECK[kind])
      return 5 + (x & 1) + 2 * (y & 1);
    if (hash(x >> 1, y, 1605) >>> 28 < LONG[kind]) return 3 + (x & 1);
  }
  const single = (x: number, y: number) => SINGLE[kind][hash(x, y, 3) >>> 28];
  const own = single(x, y);
  // Hatches, vents and open panels do not lie beside their like.
  return own >= 13 && (own === single(x - 1, y) || own === single(x, y - 1))
    ? 9
    : own;
}

/** The number of the cell in the picture that the cell at a column and a row of the ground
 *  shows, counted along its rows from the north west. */
export function cellAt(x: number, y: number): number {
  const state =
    Number(isRusty(x, y)) |
    (Number(isRusty(x + 1, y)) << 1) |
    (Number(isRusty(x, y + 1)) << 2) |
    (Number(isRusty(x + 1, y + 1)) << 3);
  return state * CELLS + designAt(x, y);
}

/** That of the cell at a place on the map. */
export function cellUnder(
  { tileSize, angle }: Pick<Material, "tileSize" | "angle">,
  { x, z }: MapPoint,
): number {
  const { cos, sin } = turnOf(angle);
  const of = (place: number) => Math.floor((place * CELLS) / tileSize);
  return cellAt(of(x * cos + z * sin), of(z * cos - x * sin));
}

let shares: number[] | undefined;

/** How much of the ground is of each state, by the 128 by 128 cells that a map of 32 by 32 has
 *  at the tile size of Metal. */
export function stateShares(): readonly number[] {
  if (shares) return shares;
  const side = 128;
  shares = new Array<number>(CELLS).fill(0);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++)
      shares[cellAt(x, y) >> 4] += 1 / (side * side);
  return shares;
}

/** Why a material cannot be drawn from its cells: it has another number of them than 16, its
 *  picture cannot be cut into them, or another material on the map has cells too. */
export type CellFault = "count" | "picture" | "second";

/** What is wrong with the cells of a material on its own. `picture` is the size of its file. */
export function cellFault(
  { cells }: Pick<Material, "cells">,
  { width, height }: { width: number; height: number },
): Exclude<CellFault, "second"> | null {
  if (cells === undefined) return null;
  if (cells !== CELLS) return "count";
  return width === height && width % CELLS === 0 ? null : "picture";
}

/**
 * The rule in the shader. All four corners of a cell lie between the same values of the noise,
 * so it reads those once.
 *
 * `materialMap` has a layer for each state from `cellLayer` on, and in it the 16 designs of
 * that state, four to a row (`cutCells`). The ground's shader has no room for a texture of
 * their own. The smallest mip is the mean colour of the state, so the ground stays calm where
 * a cell is smaller than a pixel.
 *
 * A place is held inside its cell by half of what a pixel of the screen covers, and by half a
 * pixel of the picture at least, as Compile does. Closer to the side it would take in the design
 * that lies beside it in the layer, which shows as a line where cells meet. The slopes are those
 * of the place before it is cut into cells, or a line would show at each cell too.
 */
export const CELL_CHUNK = `
uniform float cellLayer;
uint cellHash( ivec2 at, uint seed ) {
  uint n = ( uint( at.x ) * 0x8da6b343u ) ^ ( uint( at.y ) * 0xd8163841u ) ^ ( seed * 0xcb1ab31fu );
  n = ( n ^ ( n >> 16 ) ) * 0x85ebca6bu;
  n = ( n ^ ( n >> 13 ) ) * 0xc2b2ae35u;
  return n ^ ( n >> 16 );
}
ivec4 cellNoise( ivec2 at, int bits, uint seed ) {
  int side = 1 << bits;
  ivec2 lattice = at >> bits;
  ivec2 inside = at - lattice * side;
  int northWest = int( cellHash( lattice, seed ) >> 24 );
  int northEast = int( cellHash( lattice + ivec2( 1, 0 ), seed ) >> 24 );
  int southWest = int( cellHash( lattice + ivec2( 0, 1 ), seed ) >> 24 );
  int southEast = int( cellHash( lattice + ivec2( 1, 1 ), seed ) >> 24 );
  ivec4 east = inside.x + ivec4( 0, 1, 0, 1 );
  ivec4 south = inside.y + ivec4( 0, 0, 1, 1 );
  return ( northWest * ( side - east ) + northEast * east ) * ( side - south )
    + ( southWest * ( side - east ) + southEast * east ) * south;
}
/** The designs of a cell that stands alone, sixteen for each kind of section. */
const int cellSingle[ 48 ] = int[ 48 ](
  9, 9, 9, 9, 10, 10, 12, 12, 9, 9, 15, 10, 9, 14, 13, 9,
  9, 9, 10, 10, 11, 11, 12, 12, 15, 15, 9, 10, 11, 14, 13, 9,
  11, 11, 11, 11, 9, 12, 12, 11, 10, 10, 11, 9, 11, 15, 13, 12
);
int cellTop( ivec2 at, uint seed, int bits ) {
  return int( cellHash( at, seed ) >> ( 32 - bits ) );
}
int cellDesign( ivec2 at ) {
  ivec2 eighth = at >> 3;
  ivec2 inside = at & 7;
  int channelY = cellTop( ivec2( eighth.y, 0 ), 1601u, 2 );
  int row = eighth.y - ( inside.y < channelY ? 1 : 0 );
  int channelX = cellTop( ivec2( eighth.x, row ), 1602u, 2 );
  if ( inside.y == channelY ) {
    int above = cellTop( ivec2( eighth.x, row - 1 ), 1602u, 2 );
    return inside.x == channelX || inside.x == above ? 2 : 0;
  }
  if ( inside.x == channelX ) return 1;
  int column = eighth.x - ( inside.x < channelX ? 1 : 0 );
  int kind = ( cellTop( ivec2( column, row ), 1603u, 2 ) + 1 ) >> 1;
  if ( ( inside.x ^ 1 ) != channelX && ( inside.y ^ 1 ) != channelY ) {
    if ( cellTop( at >> 1, 1604u, 4 ) < ivec3( 10, 5, 1 )[ kind ] ) return 5 + ( at.x & 1 ) + 2 * ( at.y & 1 );
    if ( cellTop( ivec2( at.x >> 1, at.y ), 1605u, 4 ) < ivec3( 7, 9, 11 )[ kind ] ) return 3 + ( at.x & 1 );
  }
  int own = cellSingle[ kind * 16 + cellTop( at, 3u, 4 ) ];
  if ( own < 13 ) return own;
  bool isTwice = own == cellSingle[ kind * 16 + cellTop( at - ivec2( 1, 0 ), 3u, 4 ) ]
    || own == cellSingle[ kind * 16 + cellTop( at - ivec2( 0, 1 ), 3u, 4 ) ];
  return isTwice ? 9 : own;
}
vec3 cellColour( vec2 place, vec2 stepX, vec2 stepY ) {
  vec2 corner = floor( place );
  ivec2 at = ivec2( corner );
  ivec4 rust = cellNoise( at, ${LARGE.bits}, ${LARGE.seed}u ) * 2 + cellNoise( at, ${SMALL.bits}, ${SMALL.seed}u ) * 4;
  ivec4 rusty = ivec4( greaterThan( rust, ivec4( ${LIMIT} ) ) );
  int state = rusty.x | ( rusty.y << 1 ) | ( rusty.z << 2 ) | ( rusty.w << 3 );
  int design = cellDesign( at );
  vec2 edge = clamp( 0.5 * max( abs( stepX ), abs( stepY ) ), ${0.5 / CELL_SIDE}, 0.5 );
  vec2 inside = clamp( place - corner, edge, 1.0 - edge );
  vec2 spot = ( vec2( design & 3, design >> 2 ) + inside ) / 4.0;
  return textureGrad( materialMap, vec3( spot, cellLayer + float( state ) ), stepX / 4.0, stepY / 4.0 ).rgb;
}`;
