import { describe, expect, it } from "vitest";
import layouts from "../../shared/tile-layouts.json";
import { emptyMapDoc, parseMapDoc, serializeMapDoc } from "./mapDoc";
import { type Heights, heightsOf } from "./playability";
import {
  type BlendWidth,
  blendAmounts,
  colourEdge,
  type Near,
  pastAlike,
  pixelPlaces,
  tintSquare,
} from "./tileBlend";
import { NO_TILE, nearSquares, squareOwners } from "./tileGround";
import { TileHeights, type TileRelief } from "./tileHeights";
import { turnedRelief, turnedTransform } from "./tilePictures";
import {
  between,
  combined,
  headingOf,
  NORTH_TO_SOUTH,
  offsetOf,
  placeOf,
  sides,
  type TileWay,
  UNTURNED,
  WEST_TO_EAST,
  wayFields,
  wrongLight,
} from "./tileTurn";

const WAYS: TileWay[] = [false, true].flatMap((mirror) =>
  [0, 1, 2, 3].map((turn) => ({ turn, mirror })),
);
const SIZE = { sizeX: 512, sizeZ: 256 };
const PLACES = [
  [0, 0],
  [512, 0],
  [40, 8],
  [256, 128],
  [500, 250],
].map(([x, z]) => ({ x, z }));

const lie = (
  place: { x: number; z: number },
  size: typeof SIZE,
  way: TileWay,
) => placeOf(place, { x: size.sizeX, z: size.sizeZ }, way);

describe("the ways a tile can lie", () => {
  it("put one after another are one way", () => {
    for (const a of WAYS)
      for (const b of WAYS) {
        const both = combined(a, b);
        for (const place of PLACES)
          expect(lie(lie(place, SIZE, a), sides(SIZE, a), b)).toEqual(
            lie(place, SIZE, both),
          );
        const heading = headingOf(headingOf(33, a), b);
        expect((heading - headingOf(33, both)) % 360).toBeCloseTo(0, 9);
        expect(combined(a, between(a, b))).toEqual(b);
      }
  });

  it("come back to the start with four turns or two mirrors", () => {
    const again = (way: TileWay, times: number) =>
      Array.from({ length: times }, () => way).reduce(combined, UNTURNED);
    expect(again({ turn: 1, mirror: false }, 4)).toEqual(UNTURNED);
    expect(again({ turn: 3, mirror: false }, 4)).toEqual(UNTURNED);
    expect(again(WEST_TO_EAST, 2)).toEqual(UNTURNED);
    expect(again(NORTH_TO_SOUTH, 2)).toEqual(UNTURNED);
  });

  it("turn clockwise as seen from above", () => {
    const right = { turn: 1, mirror: false };
    // The north west corner goes to the north east.
    expect(lie({ x: 0, z: 0 }, SIZE, right)).toEqual({ x: 256, z: 0 });
    // From the south to the west, and from the east to the south.
    expect([headingOf(0, right), headingOf(90, right)]).toEqual([270, 0]);
    expect(offsetOf({ x: 0, z: 10 }, right)).toEqual({ x: -10, z: 0 });
    expect(headingOf(90, WEST_TO_EAST)).toBe(270);
    expect(headingOf(400, UNTURNED)).toBe(400);
  });

  it("have the light on the wrong side but for a mirror from north to south", () => {
    const lit = { paintedLight: true };
    const wrong = WAYS.filter((way) => wrongLight(lit, way));
    expect(wrong).toHaveLength(6);
    expect(wrong).not.toContainEqual(UNTURNED);
    expect(wrong).not.toContainEqual(NORTH_TO_SOUTH);
    const half = { turn: 2, mirror: false };
    expect(wrongLight(lit, half)).toBe(true);
    expect(wrongLight(lit, combined(half, WEST_TO_EAST))).toBe(false);
    expect(WAYS.some((way) => wrongLight({}, way))).toBe(false);
    expect(WAYS.some((way) => wrongLight(undefined, way))).toBe(false);
  });
});

describe("the document", () => {
  const tile = { id: "t1", set: "a", tile: "b", x: 0, z: 0, height: 1 };
  const read = (way: object) =>
    parseMapDoc(
      JSON.stringify({ ...emptyMapDoc(), tiles: [{ ...tile, ...way }] }),
    );

  it("keeps how a tile lies", () => {
    for (const way of WAYS) {
      const tiles = [{ ...tile, ...wayFields(way) }];
      const text = serializeMapDoc({ ...emptyMapDoc(), tiles });
      const back = parseMapDoc(text);
      expect("doc" in back && back.doc.tiles).toEqual(tiles);
    }
  });

  it("has no other way", () => {
    for (const turn of [4, -1, 1.5, "1", null])
      expect(read({ turn })).toEqual({
        error: expect.stringContaining("tiles[0].turn must be 0, 1, 2 or 3"),
      });
    for (const mirror of [1, "true", null])
      expect(read({ mirror })).toEqual({
        error: expect.stringContaining("tiles[0].mirror must be true or false"),
      });
  });
});

/** The samples of a side of the map, which is 1024 elmos. */
const SIDE = 129;
const ground = heightsOf(
  { words: new Uint16Array(SIDE * SIDE), width: SIDE, height: SIDE },
  0,
  100,
);
const elmos = (h: Heights, x: number, z: number) =>
  h.minHeight +
  (h.words[(z / 8) * SIDE + x / 8] / 65535) * (h.maxHeight - h.minHeight);

/** A tile whose height at a column and row of samples `height` answers. */
function relief(
  { sizeX, sizeZ }: typeof SIZE,
  height: (column: number, row: number) => number,
): TileRelief {
  const columns = sizeX / 8 + 1;
  const words = new Uint16Array(columns * (sizeZ / 8 + 1));
  words.forEach((_, at) => {
    const from = height(at % columns, Math.floor(at / columns));
    words[at] = Math.round((from / 100) * 65535);
  });
  return { words, columns, lowest: 0, highest: 100 };
}

const wayIn = (way: { turn?: number; mirror?: boolean }): TileWay => ({
  ...UNTURNED,
  ...way,
});

describe("a turned tile", () => {
  it.each(layouts.turns)("lies as Compile has it, $name", (one) => {
    const way = wayIn(one.way);
    const size = { sizeX: 384, sizeZ: 256 };
    const own = relief(size, (column, row) => column / 10 + row);
    const laid = {
      ...{ x: 256, z: 384, ...sides(size, way), height: 0 },
      relief: turnedRelief(own, way),
    };
    const { squares } = squareOwners(8, 8, [laid]);
    const rows = Array.from({ length: 8 }, (_, row) =>
      [...squares.slice(row * 8, row * 8 + 8)]
        .map((tile) => (tile === NO_TILE ? "." : tile))
        .join(""),
    );
    expect(rows).toEqual(one.owners);
    const out = new TileHeights(ground, 0).update([laid]);
    for (const [x, z, height] of one.samples)
      expect(elmos(out, x, z), `${x}, ${z}`).toBeCloseTo(height, 2);
    // The middle of each pixel, as a canvas draws it.
    const [a, b, c, d, e, f] = turnedTransform(size, way);
    for (const [x, z, of] of one.pixels as [number, number, number[]][]) {
      const [column, row] = of.map((n) => n + 0.5);
      expect([
        a * column + c * row + e + 256,
        b * column + d * row + f + 384,
      ]).toEqual([x + 0.5, z + 0.5]);
    }
  });

  it("is blended along the sides it has there, as Compile does it", () => {
    const { width, tiles, samples, pixels } = layouts.turnedJoin;
    const size = { sizeX: 128, sizeZ: 128 };
    const laid = tiles.map(({ x, z, slope, way }) => ({
      ...{ x, z, ...size, height: 0 },
      relief: turnedRelief(
        relief(size, (column, row) => (slope ? 20 + column / 2 + row / 4 : 30)),
        wayIn(way),
      ),
    }));
    const out = new TileHeights(ground, width as BlendWidth).update(laid);
    for (const [x, z, height] of samples)
      expect(elmos(out, x, z), `${x}, ${z}`).toBeCloseTo(height, 2);

    const pictures = tiles.map(({ slope, way }) => {
      const picture = new Uint8ClampedArray(128 * 128 * 4);
      for (let at = 0; at < 128 * 128; at++) {
        const from = { x: at % 128, z: Math.floor(at / 128) };
        const { x, z } = placeOf(from, { x: 127, z: 127 }, wayIn(way));
        const colour = slope ? [from.x, from.z, 40] : [200, 200, 40];
        picture.set(colour, (z * 128 + x) * 4);
      }
      return picture;
    });
    const owners = squareOwners(8, 8, laid);
    for (const [x, z, colour] of pixels as [number, number, number[]][]) {
      const square = Math.floor(z / 128) * 8 + Math.floor(x / 128);
      const around = nearSquares(owners, square).map((at): Near => {
        if (at === null) return "off";
        const tile = owners.squares[at];
        if (tile === NO_TILE) return "ground";
        return { tile, edge: colourEdge(pictures[tile], 128) };
      });
      const amounts = blendAmounts(around, width, pastAlike, pixelPlaces(128));
      const picture = pictures[owners.squares[square]].slice();
      if (amounts) tintSquare(picture, 128, amounts);
      const at = ((z % 128) * 128 + (x % 128)) * 4;
      expect([...picture.slice(at, at + 3)], `${x}, ${z}`).toEqual(colour);
    }
  });
});

describe("a place beside another", () => {
  it("turns by any part of a turn", () => {
    const third = offsetOf({ x: 0, z: -10 }, { turn: 4 / 3, mirror: false });
    expect(third.x).toBeCloseTo(10 * Math.sin((2 * Math.PI) / 3));
    expect(third.z).toBeCloseTo(5);
    const back = offsetOf(third, { turn: 8 / 3, mirror: false });
    expect(back.x).toBeCloseTo(0);
    expect(back.z).toBeCloseTo(-10);
  });

  it("is exact at whole turns, as a place on a tile is", () => {
    for (const way of WAYS)
      expect(offsetOf({ x: 7, z: 3 }, way)).toEqual(
        placeOf({ x: 7, z: 3 }, { x: 0, z: 0 }, way),
      );
  });
});
