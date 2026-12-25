import { describe, expect, it } from "vitest";
import layouts from "../../shared/tile-layouts.json";
import { heightsOf } from "./playability";
import { floorAsSeen, type JoinFloor } from "./seaFloor";
import { seaShare } from "./seaFloorShader";
import {
  blendAmounts,
  colourEdge,
  type Near,
  pastAlike,
  pixelPlaces,
  tintSquare,
} from "./tileBlend";
import { NO_TILE, nearSquares, squareOwners } from "./tileGround";

/** The picture of a square in one colour. */
const plain = (side: number, colour: readonly number[]) => {
  const out = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let at = 0; at < side * side; at++) out.set(colour, at * 4);
  return out;
};

describe("a painted sea floor in the view", () => {
  const { width, colour, heights, tiles, pixels } = layouts.paintedJoin;
  const [west, rise] = heights;
  const words = Uint16Array.from({ length: 129 * 129 }, (_, at) =>
    Math.round(((at % 129) / 128) * 65535),
  );
  const floor: JoinFloor = {
    colour: colour as JoinFloor["colour"],
    heights: heightsOf(
      { words, width: 129, height: 129 },
      west,
      west + rise * 1024,
    ),
  };
  const laid = tiles.map((tile) => ({ ...tile, sizeX: 128, sizeZ: 128 }));
  const owners = squareOwners(8, 8, laid);
  const seen = (side: number, square: number) => {
    const { colour, ownSea } = tiles[owners.squares[square]];
    const picture = plain(side, colour);
    floorAsSeen(picture, side, floor, square, 0, ownSea ?? undefined);
    return picture;
  };

  it("gives a join the colours that Compile does", () => {
    expect(pixels.length).toBeGreaterThan(0);
    for (const [x, z, wanted] of pixels as [number, number, number[]][]) {
      const square = Math.floor(x / 128);
      const around = nearSquares(owners, square).map((at): Near => {
        if (at === null) return "off";
        const tile = owners.squares[at];
        return tile === NO_TILE
          ? "ground"
          : { tile, edge: colourEdge(seen(128, at), 128) };
      });
      const amounts = blendAmounts(around, width, pastAlike, pixelPlaces(128));
      const out = plain(128, tiles[owners.squares[square]].colour);
      if (amounts) tintSquare(out, 128, amounts);
      const at = (z * 128 + (x % 128)) * 4;
      expect([...out.slice(at, at + 3)], `${x}, ${z}`).toEqual(wanted);
    }
  });

  it("is about the same at any size of the view", () => {
    const edge = (side: number) => colourEdge(seen(side, 3), side).sides[0];
    for (const side of [32, 64])
      edge(side).forEach((point, n) => {
        point.own.forEach((part, c) => {
          expect(Math.abs(part - edge(128)[n].own[c])).toBeLessThan(4);
        });
      });
  });

  it("goes from none at the waterline to all at 4 elmos", () => {
    expect([-1, 0, 2, 4, 90].map(seaShare)).toEqual([0, 0, 0.5, 1, 1]);
  });
});
