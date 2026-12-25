import { describe, expect, it } from "vitest";
import { heightsOf } from "../../playability";
import type { BlendWidth } from "../../tileBlend";
import { nearSquares, squareOwners } from "../../tileGround";
import type { GroundArt } from "../../useTileGround";
import { shownAt, squaresToDraw } from "./useGroundArt";

const IMAGES = [128, 256].map(
  (naturalWidth) => ({ naturalWidth }) as HTMLImageElement,
);

/** Tiles by the number of their picture and the square of their corner. */
function art(tiles: [number, number, number][], blend: BlendWidth): GroundArt {
  const laid = tiles.map(([picture, x, z]) => {
    const size = IMAGES[picture].naturalWidth;
    return {
      ...{ x: x * 128, z: z * 128, sizeX: size, sizeZ: size },
      ...{ image: IMAGES[picture], height: 0, baseHeight: 0, hasSea: false },
    };
  });
  return { owners: squareOwners(6, 6, laid), tiles: laid, blend, floor: null };
}

const all = (of: GroundArt) =>
  Array.from({ length: 36 }, (_, square) => shownAt(of, square));

const drawn = (of: GroundArt) => ({
  owners: of.owners.squares,
  shown: all(of),
  blend: of.blend,
  floor: of.floor,
});

/** All that the picture of a square depends on. */
function depends(of: GroundArt, square: number) {
  const shown = all(of);
  const near = nearSquares(of.owners, square);
  const tiles = near.map((at) => (at === null ? null : of.owners.squares[at]));
  return JSON.stringify(
    near.map((at, n) => {
      const one = at === null ? null : shown[at];
      // Which of the nine show the same tile, whatever its number is now.
      return [
        at === null,
        one && [IMAGES.findIndex((image) => image === one.image), one.x, one.z],
        tiles.indexOf(tiles[n]),
      ];
    }),
  );
}

describe("the squares to draw again", () => {
  it("are all whose blend can have changed", () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const place = () =>
      [random(2), random(7) - 1, random(7) - 1] as [number, number, number];
    let left = 0;
    for (let run = 0; run < 300; run++) {
      const tiles = Array.from({ length: 5 }, place);
      const moved = tiles.map((tile) => (random(3) === 0 ? place() : tile));
      if (random(2) === 0) moved.reverse();
      const [before, after] = [art(tiles, 32), art(moved, 32)];
      const squares = squaresToDraw(after, all(after), drawn(before));
      for (let square = 0; square < 36; square++)
        if (depends(before, square) !== depends(after, square))
          expect(squares.has(square), `${square} of run ${run}`).toBe(true);
      left += 36 - squares.size;
    }
    expect(left).toBeGreaterThan(1000);
  });

  it("are none for no change, and every one for another width", () => {
    const now = art([[1, 1, 1]], 32);
    expect(squaresToDraw(now, all(now), drawn(now)).size).toBe(0);
    const off = art([[1, 1, 1]], 0);
    expect(squaresToDraw(off, all(off), drawn(now)).size).toBe(36);
    // A tile that moves by one square, with nothing blended.
    const moved = art([[1, 2, 1]], 0);
    expect(squaresToDraw(moved, all(moved), drawn(off)).size).toBe(6);
  });

  it("are those near a tile's bare floor when that is painted otherwise", () => {
    const heights = (at: (x: number) => number) => {
      const words = Uint16Array.from({ length: 97 * 97 }, (_, n) =>
        Math.round(((at(n % 97) + 100) / 200) * 65535),
      );
      return heightsOf({ words, width: 97, height: 97 }, -100, 100);
    };
    const tiles: [number, number, number][] = [
      [0, 0, 0],
      [0, 4, 0],
    ];
    const floored = (floor: GroundArt["floor"], blend: BlendWidth = 32) => ({
      ...art(tiles, blend),
      floor,
    });
    const red: [number, number, number] = [178, 28, 0];
    // The first tile is under water and the second is not.
    const slope = heights((x) => (x < 40 ? -20 : 20));
    const now = floored({ colour: red, heights: slope });
    const drawAgain = (from: GroundArt, to: GroundArt) =>
      [...squaresToDraw(to, all(to), drawn(from))].sort((a, b) => a - b);
    const nearFirst = [0, 1, 6, 7];
    expect(drawAgain(now, now)).toEqual([]);
    expect(drawAgain(floored(null), now)).toEqual(nearFirst);
    expect(drawAgain(now, floored(null))).toEqual(nearFirst);
    const blue = floored({ colour: [40, 81, 231], heights: slope });
    expect(drawAgain(now, blue)).toEqual(nearFirst);
    const deeper = heights((x) => (x < 40 ? -20.5 : 30));
    const moved = floored({ colour: red, heights: deeper });
    expect(drawAgain(now, moved)).toEqual(nearFirst);
    // With no blend a join has no colours.
    const off = floored({ colour: red, heights: deeper }, 0);
    expect(drawAgain(floored(null, 0), off)).toEqual([]);
  });
});
