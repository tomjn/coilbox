/**
 * The heights of a map with terrain tiles on it, kept up to date as tiles are placed
 * and moved (issue #6445). `combine` in `tile_ground.rs` gives Compile the same words.
 *
 * Only the squares that a change touches are worked out again, because a map can have
 * four million samples.
 */

import { type Heights, heightsOf } from "./playability";
import {
  type Amounts,
  allOf,
  amountAt,
  type BlendWidth,
  blendAmounts,
  heightEdge,
  lifted,
  type TileEdge,
} from "./tileBlend";
import {
  fillTrenches,
  NO_TILE,
  nearSquares,
  type SquareOwners,
  STEP,
  sampleOwner,
  squareOwners,
  TILE_GRID,
  type TileArea,
  touching,
} from "./tileGround";

/** A tile's heights: `columns` samples from west to east, row by row from the north. */
export interface TileRelief {
  words: Uint16Array;
  columns: number;
  /** What 0 and 65535 stand for, from the tile's base. */
  lowest: number;
  highest: number;
}

/** A tile where it lies on the map. */
export interface LaidTile extends TileArea {
  /** How far above the water its base stands. */
  height: number;
  relief: TileRelief;
  /** Where its own sea level is on the map, for a tile that has a sea. */
  sea?: number;
}

/** The height of a tile's ground at a sample on it. */
function heightAt(
  { relief: { words, columns, lowest, highest }, height }: LaidTile,
  x: number,
  z: number,
): number {
  return (
    height + lowest + (words[z * columns + x] / 65535) * (highest - lowest)
  );
}

/** The places of the samples along a side of a square. */
const SAMPLES = Array.from({ length: STEP + 1 }, (_, n) => n * 8);

const sameTile = (a: LaidTile | undefined, b: LaidTile | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.relief === b.relief &&
    a.x === b.x &&
    a.z === b.z &&
    a.height === b.height &&
    a.sea === b.sea);

export class TileHeights {
  private readonly across: number;
  private readonly down: number;
  /** In elmos above the water, with the tiles. */
  private readonly elmos: Float32Array;
  private tiles: readonly LaidTile[] = [];
  private owners: SquareOwners;
  /** The lowest and highest sample of each square that shows a tile. */
  private readonly low: Float32Array;
  private readonly high: Float32Array;
  private result: Heights;
  /** What a square's tile has at its edge, and what blending adds in it, kept for one
   *  update. */
  private edges = new Map<number, TileEdge>();
  private amounts = new Map<number, Amounts | null>();

  /** `author` is the ground under the tiles, as the compile writes it, and `blend` how far
   *  their joins are blended. */
  constructor(
    private readonly author: Heights,
    private readonly blend: BlendWidth,
  ) {
    this.across = (author.width - 1) / STEP;
    this.down = (author.height - 1) / STEP;
    this.elmos = new Float32Array(author.words.length);
    for (let at = 0; at < this.elmos.length; at++)
      this.elmos[at] = this.authorHeight(at);
    this.owners = squareOwners(this.across, this.down, []);
    this.low = new Float32Array(this.across * this.down);
    this.high = new Float32Array(this.across * this.down);
    this.result = author;
  }

  private authorHeight(at: number): number {
    const { words, minHeight, maxHeight } = this.author;
    return minHeight + (words[at] / 65535) * (maxHeight - minHeight);
  }

  /** The heights with `tiles` on the ground, from the bottom to the top. The answer is
   *  the last one again when nothing has changed. */
  update(tiles: readonly LaidTile[]): Heights {
    const owners = squareOwners(this.across, this.down, tiles);
    const own = this.changedSquares(owners, tiles);
    this.tiles = tiles;
    this.owners = owners;
    if (own.length === 0) return this.result;
    // A square is blended with the eight round it.
    const changed = this.blend > 0 ? this.withNear(own) : own;
    for (const square of changed) this.layInside(square);
    this.layLines(changed);
    this.edges.clear();
    this.amounts.clear();
    fillTrenches(owners, this.elmos, changed);
    this.measure(changed);
    this.result = this.words(changed);
    return this.result;
  }

  private changedSquares(
    owners: SquareOwners,
    tiles: readonly LaidTile[],
  ): number[] {
    const { across, down } = this;
    const before = this.owners.squares;
    const after = owners.squares;
    const changed = new Uint8Array(after.length);
    for (let row = 0; row < down; row++) {
      for (let column = 0; column < across; column++) {
        const at = row * across + column;
        if (!sameTile(this.tiles[before[at]], tiles[after[at]]))
          changed[at] = 1;
        // The samples between two squares are the later tile's, so a change in which
        // is later changes both.
        for (const [right, below] of [
          [1, 0],
          [-1, 1],
          [0, 1],
          [1, 1],
        ]) {
          const x = column + right;
          if (x < 0 || x >= across || row + below >= down) continue;
          const other = at + below * across + right;
          if (
            Math.sign(before[at] - before[other]) !==
            Math.sign(after[at] - after[other])
          ) {
            changed[at] = 1;
            changed[other] = 1;
          }
        }
      }
    }
    const list: number[] = [];
    changed.forEach((is, at) => {
      if (is) list.push(at);
    });
    return list;
  }

  /** These squares and those round them. */
  private withNear(squares: readonly number[]): number[] {
    const near = new Set<number>();
    for (const square of squares)
      for (const at of nearSquares(this.owners, square))
        if (at !== null) near.add(at);
    return [...near];
  }

  /** What a tile has at the edge of a square that shows it. */
  private edge(square: number): TileEdge {
    let edge = this.edges.get(square);
    if (!edge) {
      const tile = this.tiles[this.owners.squares[square]];
      const west = (square % this.across) * STEP - tile.x / 8;
      const north = Math.floor(square / this.across) * STEP - tile.z / 8;
      edge = heightEdge((x, z) => heightAt(tile, west + x, north + z), STEP);
      this.edges.set(square, edge);
    }
    return edge;
  }

  /** What blending adds in a square. */
  private added(square: number): Amounts | null {
    let amounts = this.amounts.get(square);
    if (amounts === undefined) {
      const { squares } = this.owners;
      const around = nearSquares(this.owners, square).map((at) => {
        if (at === null) return "off";
        const tile = squares[at];
        return tile === NO_TILE ? "ground" : { tile, edge: this.edge(at) };
      });
      amounts = blendAmounts(around, this.blend, allOf, SAMPLES);
      this.amounts.set(square, amounts);
    }
    return amounts;
  }

  /** Calls `each` with every sample of a square, its edges included. */
  private samples(
    square: number,
    each: (at: number, x: number, z: number) => void,
  ) {
    const west = (square % this.across) * STEP;
    const north = Math.floor(square / this.across) * STEP;
    for (let z = north; z <= north + STEP; z++)
      for (let x = west; x <= west + STEP; x++)
        each(z * this.author.width + x, x, z);
  }

  /** What a square answers at a sample on it, where its tile's own height is `own`. */
  private answer(square: number, own: number, x: number, z: number): number {
    const amounts = this.blend === 0 ? null : this.added(square);
    if (!amounts) return own;
    const west = (square % this.across) * STEP;
    const north = Math.floor(square / this.across) * STEP;
    const { sea } = this.tiles[this.owners.squares[square]];
    return lifted(own, amountAt(amounts, x - west, z - north, 0), sea);
  }

  /** Puts what a square shows in the heights, but for its edges. */
  private layInside(square: number) {
    const west = (square % this.across) * STEP;
    const north = Math.floor(square / this.across) * STEP;
    const tile = this.tiles[this.owners.squares[square]];
    for (let z = north + 1; z < north + STEP; z++)
      for (let x = west + 1; x < west + STEP; x++) {
        const at = z * this.author.width + x;
        this.elmos[at] = tile
          ? this.answer(
              square,
              heightAt(tile, x - tile.x / 8, z - tile.z / 8),
              x,
              z,
            )
          : this.authorHeight(at);
      }
  }

  /** Puts what is on the edges of these squares in the heights, before any trench is
   *  filled. */
  private layLines(squares: readonly number[]) {
    const { across, down } = this;
    const all = new Set(squares);
    for (const square of squares) {
      const column = square % across;
      const west = column * STEP;
      const north = Math.floor(square / across) * STEP;
      for (let n = 0; n < STEP; n++) {
        this.layLine(west + n, north);
        this.layLine(west, north + n);
      }
      // The square across the line does it, where it is one of them.
      if (column === across - 1 || !all.has(square + 1))
        for (let n = 0; n <= STEP; n++) this.layLine(west + STEP, north + n);
      if (square >= across * (down - 1) || !all.has(square + across))
        for (let n = 0; n <= STEP; n++) this.layLine(west + n, north + STEP);
    }
  }

  /**
   * A sample on a line of the grid. Blended, it is the mean of what the squares of tiles
   * that it is on answer, or the order of the list would show where two of them cannot be
   * brought to one height, as at the water (#6644). A tile has as many shares as it has
   * squares there.
   */
  private layLine(x: number, z: number) {
    const { across, squares } = this.owners;
    const at = z * this.author.width + x;
    const on = this.tileSquares(x, z);
    if (on.length === 0) {
      this.elmos[at] = this.authorHeight(at);
      return;
    }
    const tileOf = (square: number) => this.tiles[squares[square]];
    const height = (square: number, x: number, z: number) => {
      const tile = tileOf(square);
      return heightAt(tile, x - tile.x / 8, z - tile.z / 8);
    };
    if (this.blend === 0) {
      const last = on.reduce((a, b) => (squares[b] > squares[a] ? b : a));
      this.elmos[at] = height(last, x, z);
      return;
    }
    // A trench between two tiles counts as filled, as it does for the amounts.
    let floor = Number.NEGATIVE_INFINITY;
    if (on.some((square) => squares[square] !== squares[on[0]]))
      floor = Math.min(
        ...on.map((square) => {
          const west = (square % across) * STEP;
          const north = Math.floor(square / across) * STEP;
          const inside = (at: number, from: number) =>
            Math.min(from + STEP - 1, Math.max(from + 1, at));
          return height(square, inside(x, west), inside(z, north));
        }),
      );
    let sum = 0;
    for (const square of on) {
      const own = height(square, x, z);
      const from = own < 0 ? Math.max(own, floor) : own;
      sum += this.answer(square, from, x, z);
    }
    this.elmos[at] = sum / on.length;
  }

  /** The squares that a sample is on and that show a tile. */
  private tileSquares(x: number, z: number): number[] {
    const { across, down, squares } = this.owners;
    const [west, east] = touching(x, across);
    const [north, south] = touching(z, down);
    const on: number[] = [];
    for (let row = north; row <= south; row++)
      for (let column = west; column <= east; column++) {
        const square = row * across + column;
        if (squares[square] !== NO_TILE) on.push(square);
      }
    return on;
  }

  /** Finds the lowest and highest sample of the squares in `changed` and round them,
   *  whose edges can have changed too. */
  private measure(changed: readonly number[]) {
    const { across, down } = this;
    const near = new Set<number>();
    for (const square of changed) {
      const column = square % across;
      const row = Math.floor(square / across);
      for (let z = Math.max(0, row - 1); z <= Math.min(down - 1, row + 1); z++)
        for (
          let x = Math.max(0, column - 1);
          x <= Math.min(across - 1, column + 1);
          x++
        )
          near.add(z * across + x);
    }
    for (const square of near) {
      let low = Number.POSITIVE_INFINITY;
      let high = Number.NEGATIVE_INFINITY;
      if (this.owners.squares[square] !== NO_TILE)
        this.samples(square, (at) => {
          low = Math.min(low, this.elmos[at]);
          high = Math.max(high, this.elmos[at]);
        });
      this.low[square] = low;
      this.high[square] = high;
    }
  }

  private words(changed: readonly number[]): Heights {
    const { author, elmos } = this;
    const { minHeight, maxHeight } = author;
    let low = Math.min(minHeight, maxHeight);
    let high = Math.max(minHeight, maxHeight);
    this.owners.squares.forEach((tile, square) => {
      if (tile === NO_TILE) return;
      low = Math.min(low, this.low[square]);
      high = Math.max(high, this.high[square]);
    });
    const span = high - low;
    // Ground that is all at one height has no share.
    const word = (at: number) =>
      span > 0 ? Math.round(((elmos[at] - low) / span) * 65535) : 0;
    const own = low === minHeight && high === maxHeight;
    const { result } = this;
    const kept = result.minHeight === low && result.maxHeight === high;
    let words: Uint16Array;
    if (own || kept) {
      words = (kept ? result : author).words.slice();
      const write = (square: number) =>
        this.samples(square, (at, x, z) => {
          words[at] =
            own && sampleOwner(this.owners, x, z) === NO_TILE
              ? author.words[at]
              : word(at);
        });
      if (kept) changed.forEach(write);
      else
        this.owners.squares.forEach((tile, square) => {
          if (tile !== NO_TILE) write(square);
        });
    } else {
      words = new Uint16Array(elmos.length);
      for (let at = 0; at < words.length; at++) words[at] = word(at);
    }
    return heightsOf(
      { words, width: author.width, height: author.height },
      low,
      high,
    );
  }
}

/** How many squares of the grid a map this many elmos long has. */
export const squaresAlong = (elmos: number) => Math.floor(elmos / TILE_GRID);
