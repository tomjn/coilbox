import { describe, expect, it } from "vitest";
import layouts from "../../shared/tile-layouts.json";
import {
  blendAmounts,
  colourEdge,
  type Near,
  pastAlike,
  pixelPlaces,
  tintSquare,
} from "./tileBlend";
import { NO_TILE, nearSquares, squareOwners } from "./tileGround";

type Colour = readonly number[];

/** The picture of a square, with `side` pixels to a side. */
function picture(side: number, colour: (x: number, z: number) => Colour) {
  const out = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let at = 0; at < side * side; at++)
    out.set(colour(at % side, Math.floor(at / side)), at * 4);
  return out;
}

describe("blended colours", () => {
  it.each(layouts.blends)("match Compile: $name", (one) => {
    const owners = squareOwners(8, 8, one.tiles);
    for (const [x, z, colour] of one.pixels as [number, number, Colour][]) {
      const square = Math.floor(z / 128) * 8 + Math.floor(x / 128);
      const edgeOf = (tile: number) =>
        colourEdge(
          picture(128, () => one.tiles[tile].colour),
          128,
        );
      const around = nearSquares(owners, square).map((at): Near => {
        if (at === null) return "off";
        const tile = owners.squares[at];
        return tile === NO_TILE ? "ground" : { tile, edge: edgeOf(tile) };
      });
      const own = one.tiles[owners.squares[square]].colour;
      const out = picture(128, () => own);
      const amounts = blendAmounts(
        around,
        one.width,
        pastAlike,
        pixelPlaces(128),
      );
      if (amounts) tintSquare(out, 128, amounts);
      const at = ((z % 128) * 128 + (x % 128)) * 4;
      expect([...out.slice(at, at + 3)], `${x}, ${z}`).toEqual(colour);
    }
  });

  it("keep the speckle, and are close at any size of the view", () => {
    const speckle = (base: number) => (x: number, z: number) =>
      [0, 5, 10].map((c) => base + c + ((x * 7 + z * 13) % 16) * 2);
    for (const side of [4, 16, 64, 128]) {
      const west = picture(side, speckle(60));
      const edges = [west, picture(side, speckle(120))].map((one) =>
        colourEdge(one, side),
      );
      const row = [
        "off",
        { tile: 0, edge: edges[0] },
        { tile: 1, edge: edges[1] },
      ] as Near[];
      const amounts = blendAmounts(
        [...row, ...row, ...row],
        32,
        pastAlike,
        pixelPlaces(side),
      );
      if (!amounts) throw new Error("nothing to blend");
      const out = west.slice();
      tintSquare(out, side, amounts);
      // Its speckle repeats down the picture, so each column gained one amount.
      for (let x = 0; x < side; x++) {
        const gained = new Set<number>();
        for (let z = 0; z < side; z++) {
          const at = (z * side + x) * 4;
          gained.add(out[at] - west[at]);
        }
        const all = [...gained];
        // At fewer pixels the edge's means are of too few of them to be alike.
        if (side >= 64)
          expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(1);
        if (x < (side * 3) / 4) expect(all).toEqual([0]);
        if (side === 128 && x === 127) expect(all[0]).toBeGreaterThan(27);
      }
    }
  });
});
