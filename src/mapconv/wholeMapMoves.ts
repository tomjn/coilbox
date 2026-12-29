/** Moves for the whole ground of a map at once, as Weather and Decks make them: how the ground
 *  looks with them, and what is kept. */

import { layLandforms } from "./landforms";
import type { Landform } from "./mapDoc";
import { type Heights, heightsOf } from "./playability";
import {
  layChanges,
  SQUARE,
  type StrokeMoves,
  squareOf,
} from "./strokeHeights";

/** The ground with moves on it, which has `changes` already. `under` is that without them. */
export function groundWith(
  moves: Int32Array,
  under: Heights,
  changes: Int32Array | null,
  landforms: readonly Landform[],
): Heights {
  const { width, height, minHeight: low, maxHeight: high } = under;
  // As the ground is laid once it is kept, or it would be rounded twice.
  const all = changes ? moves.map((move, at) => move + changes[at]) : moves;
  const words = layChanges(under.words, all, low, high);
  layLandforms(words, under, { low, high }, landforms);
  return heightsOf({ words, width, height }, low, high);
}

/** The squares in which something moves. */
export function squaresWith(moves: Int32Array, map: Heights): StrokeMoves {
  const squares = new Map<string, Int32Array>();
  for (let row = 0; row * SQUARE < map.height; row++)
    for (let column = 0; column * SQUARE < map.width; column++) {
      const key = `${column},${row}`;
      const square = squareOf(moves, key, map);
      if (square.some((move) => move !== 0)) squares.set(key, square);
    }
  return squares;
}
