/**
 * The heights of a map with terrain tiles on it, kept up to date as tiles are placed
 * and moved (issue #6445). `combine` in `tile_ground.rs` gives Compile the same words.
 *
 * Only the squares that a change touches are worked out again, because a map can have
 * four million samples.
 */

import { type Heights, heightsOf } from "./playability";
import {
  fillTrenches,
  NO_TILE,
  type SquareOwners,
  STEP,
  sampleOwner,
  squareOwners,
  TILE_GRID,
  type TileArea,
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
}

const sameTile = (a: LaidTile | undefined, b: LaidTile | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.relief === b.relief &&
    a.x === b.x &&
    a.z === b.z &&
    a.height === b.height);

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

  /** `author` is the ground under the tiles, as the compile writes it. */
  constructor(private readonly author: Heights) {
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
    const changed = this.changedSquares(owners, tiles);
    this.tiles = tiles;
    this.owners = owners;
    if (changed.length === 0) return this.result;
    for (const square of changed) this.lay(square);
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

  /** Puts what a square shows in the heights, before any trench is filled. */
  private lay(square: number) {
    this.samples(square, (at, x, z) => {
      const tile = this.tiles[sampleOwner(this.owners, x, z)];
      if (!tile) {
        this.elmos[at] = this.authorHeight(at);
        return;
      }
      const { words, columns, lowest, highest } = tile.relief;
      const word = words[(z - tile.z / 8) * columns + (x - tile.x / 8)];
      this.elmos[at] =
        tile.height + lowest + (word / 65535) * (highest - lowest);
    });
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
