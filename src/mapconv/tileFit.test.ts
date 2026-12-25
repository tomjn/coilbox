import { describe, expect, it } from "vitest";
import shared from "../../shared/tile-edges.json";
import type { TileEdges } from "./bindings";
import { colourEdge, heightEdge } from "./tileBlend";
import {
  bestSpot,
  type Candidate,
  EAST,
  type FitTile,
  heightToMatch,
  meetingHeight,
  type Opening,
  poorJoins,
  type Spot,
  sideAt,
  sideFit,
  sidesOf,
  type TileSide,
  trayGroups,
} from "./tileFit";
import { STEP, squareOwners, TILE_GRID } from "./tileGround";
import { turnedRelief } from "./tilePictures";
import { sides, type TileWay, UNTURNED } from "./tileTurn";

const WAYS: TileWay[] = [false, true].flatMap((mirror) =>
  [0, 1, 2, 3].map((turn) => ({ turn, mirror })),
);

/** The tile that `tile_edges.rs` read for the shared file. */
const RELIEF = {
  words: Uint16Array.from({ length: 33 * 17 }, (_, n) => n * 101),
  columns: 33,
  lowest: -10,
  highest: 50,
};

type Ground = (x: number, z: number) => number;

/** The edges of a tile whose ground is `height` at a place on it, in one colour. */
function edgesOf(
  [across, down]: [number, number],
  height: Ground,
  colour: number | Ground = 100,
): TileEdges {
  const heights: number[] = [];
  const colours: number[] = [];
  const at = typeof colour === "number" ? () => colour : colour;
  for (let square = 0; square < across * down; square++) {
    const west = (square % across) * TILE_GRID;
    const north = Math.floor(square / across) * TILE_GRID;
    for (let side = 0; side < 4; side++) {
      const far = (side % 2) * TILE_GRID;
      const inner = far === 0 ? 8 : TILE_GRID - 8;
      const place = (along: number, across: number): [number, number] =>
        side < 2
          ? [west + across, north + along]
          : [west + along, north + across];
      for (let n = 0; n <= STEP; n++)
        heights.push(
          height(...place(n * 8, far)),
          height(...place(n * 8, inner)),
        );
      for (let n = 0; n < 8; n++) {
        const value = at(...place(n * 16 + 8, inner));
        colours.push(value, value, value);
      }
    }
  }
  return {
    sizeX: across * TILE_GRID,
    sizeZ: down * TILE_GRID,
    heights,
    colours,
  };
}

const flat = (size: [number, number], colour?: number) =>
  edgesOf(size, () => 0, colour);

const laid = (
  edges: TileEdges,
  column: number,
  row: number,
  {
    height = 50,
    way = UNTURNED,
    ...more
  }: Partial<FitTile> & { way?: TileWay } = {},
): FitTile => ({
  x: column * TILE_GRID,
  z: row * TILE_GRID,
  ...sides(edges, way),
  height,
  sides: sidesOf(edges, way),
  set: "demo",
  baseHeight: 50,
  ...more,
});

const MAP = 8;
const ownersOf = (tiles: FitTile[]) => squareOwners(MAP, MAP, tiles);
const groundOf = (tiles: FitTile[]) => ({ owners: ownersOf(tiles), tiles });
const joinsOf = (...tiles: FitTile[]) => poorJoins(ownersOf(tiles), tiles);

const openingAt = (
  column: number,
  row: number,
  tiles: FitTile[],
  fill: number[] = [],
): Opening => {
  const owners = ownersOf(tiles);
  const isEmpty = (square: number) => {
    const owner = owners.squares[square];
    return owner < 0 || fill.includes(owner);
  };
  return { column, row, owners, tiles, isEmpty };
};
const candidate = (
  edges: TileEdges,
  { set = "demo", ...more }: Partial<Candidate["tile"]> & { set?: string } = {},
): Candidate => ({ set, tile: { baseHeight: 50, ...more }, edges });

describe("the edges of a tile", () => {
  it("are what the view reads of it, but for the ends of what is inside", () => {
    const { words, columns } = RELIEF;
    for (let square = 0; square < 2; square++) {
      const read = heightEdge(
        (x, z) => -10 + (words[z * columns + square * 16 + x] / 65535) * 60,
        STEP,
      );
      const pixels = new Uint8Array(TILE_GRID * TILE_GRID * 4);
      for (let y = 0; y < TILE_GRID; y++)
        for (let n = 0; n < TILE_GRID; n++) {
          const x = square * TILE_GRID + n;
          pixels.set([x, y, x + 2 * y, 255], (y * TILE_GRID + n) * 4);
        }
      const colours = colourEdge(pixels, TILE_GRID);
      for (let side = 0; side < 4; side++) {
        const own = sideAt(shared, UNTURNED, { column: square, row: 0 }, side);
        read.sides[side].forEach((point, n) => {
          expect(own.heights[n + 1]).toBeCloseTo(point.own[0], 2);
          expect(own.inside[n + 1]).toBeCloseTo(point.inside, 2);
        });
        colours.sides[side].forEach(({ own: mean }, n) => {
          mean.forEach((part, c) => {
            expect(Math.abs(own.colours[n * 3 + c] - part)).toBeLessThan(0.06);
          });
        });
      }
    }
  });

  it("are those of the turned tile in every way it can lie", () => {
    for (const way of WAYS) {
      const { words, columns, lowest, highest } = turnedRelief(RELIEF, way);
      const { sizeX, sizeZ } = sides(shared, way);
      for (let row = 0; row < sizeZ / TILE_GRID; row++)
        for (let column = 0; column < sizeX / TILE_GRID; column++) {
          const height = (x: number, z: number) =>
            lowest +
            (words[(row * STEP + z) * columns + column * STEP + x] / 65535) *
              (highest - lowest);
          const { sides, corners } = heightEdge(height, STEP);
          sides.forEach((points, side) => {
            const own = sideAt(shared, way, { column, row }, side);
            points.forEach((point, n) => {
              expect(own.heights[n + 1]).toBeCloseTo(point.own[0], 2);
              expect(own.inside[n + 1]).toBeCloseTo(point.inside, 2);
            });
            const first = corners[side === EAST ? 1 : side === 3 ? 2 : 0];
            expect(own.heights[0]).toBeCloseTo(first.own[0], 2);
            const far = side % 2 === 0 ? 1 : STEP - 1;
            const straight = side < 2 ? height(far, 0) : height(0, far);
            expect(own.inside[0]).toBeCloseTo(straight, 2);
          });
        }
    }
  });

  it("have their colours turned with them", () => {
    // Lighter to the south, and so to the west after a quarter turn clockwise.
    const edges = edgesOf(
      [1, 1],
      () => 0,
      (_, z) => z,
    );
    const north = (way: TileWay) =>
      sideAt(edges, way, { column: 0, row: 0 }, 2).colours.filter(
        (_, n) => n % 3 === 0,
      );
    expect(north(UNTURNED)).toEqual(Array(8).fill(8));
    const turned = north({ turn: 1, mirror: false });
    expect(turned).toEqual([120, 104, 88, 72, 56, 40, 24, 8]);
  });
});

describe("two sides", () => {
  const side = (height: number, colour: number): TileSide => ({
    heights: Array(17).fill(height),
    inside: Array(17).fill(height),
    colours: Array(24).fill(colour),
  });
  const fitOf = (gap: number, colour: number) =>
    sideFit(
      { side: side(0, 100), height: 50 },
      { side: side(gap, 100 + colour), height: 50 },
    ).fit;

  it("fit by the worse of their heights and their colours", () => {
    expect([fitOf(0, 0), fitOf(4, 14.9)]).toEqual(["fits", "fits"]);
    expect([fitOf(5, 0), fitOf(0, 15)]).toEqual(["nearly", "nearly"]);
    expect([fitOf(16, 0), fitOf(0, 29.9)]).toEqual(["nearly", "nearly"]);
    expect([fitOf(17, 0), fitOf(0, 30)]).toEqual(["not", "not"]);
    expect(fitOf(5, 30)).toBe("not");
  });

  it("are judged by where the tiles stand", () => {
    const own = side(0, 100);
    const found = sideFit({ side: own, height: 60 }, { side: own, height: 40 });
    expect(found).toEqual({ gap: 20, colour: 0, fit: "not" });
  });

  it("fit where a trench between them is filled, but not with land at two heights", () => {
    const shore = (edge: number, land: number): TileSide => ({
      heights: Array(17).fill(edge),
      inside: Array(17).fill(land),
      colours: Array(24).fill(100),
    });
    const of = (a: TileSide, b: TileSide, height = 0) =>
      sideFit({ side: a, height }, { side: b, height });
    // Both edges come up to the lower land, 2 above the water.
    expect(of(shore(-30, 2), shore(-8, 3)).gap).toBe(0);
    // Out of the water there is no trench.
    expect(of(shore(-30, 2), shore(-8, 3), 40).fit).toBe("not");
    const high = { ...shore(-8, 40), heights: Array(17).fill(40) };
    expect(of(shore(-30, 2), high).fit).toBe("not");
  });

  it("fit where two copies slope along the line they share, under water", () => {
    const slope = edgesOf([2, 1], (_, z) => -100 + z / 2);
    expect(
      joinsOf(
        laid(slope, 0, 0, { height: 0 }),
        laid(slope, 2, 0, { height: 0 }),
      ),
    ).toEqual([]);
    const [own, next] = [EAST, 0].map((side) =>
      sideAt(slope, UNTURNED, { column: side, row: 0 }, side),
    );
    const { gap } = sideFit(
      { side: own, height: 0 },
      { side: next, height: 0 },
    );
    expect(gap).toBe(0);
  });
});

describe("the joins on a map", () => {
  it("are left out where they fit, and where a tile cannot be read", () => {
    const plain = flat([2, 2]);
    expect(joinsOf(laid(plain, 0, 0), laid(plain, 2, 0))).toEqual([]);
    const unread = { ...laid(plain, 2, 0, { height: 90 }), sides: null };
    expect(joinsOf(laid(plain, 0, 0), unread)).toEqual([]);
  });

  it("are one however long, and go when the tile does", () => {
    const plain = flat([2, 4]);
    const low = laid(plain, 0, 0);
    const [join, ...rest] = joinsOf(low, laid(plain, 2, 0, { height: 90 }));
    expect(rest).toEqual([]);
    expect(join.fit).toBe("not");
    expect(join.sides).toHaveLength(4);
    expect(join.sides[0]).toEqual({
      from: { x: 256, z: 0 },
      to: { x: 256, z: 128 },
      fit: "not",
    });
    expect(joinsOf(low, laid(plain, 3, 0, { height: 90 }))).toEqual([]);
  });

  it("are judged for the part that two tiles of different sizes share", () => {
    const large = laid(flat([4, 4]), 0, 0);
    const small = laid(flat([1, 1], 140), 4, 1);
    const [join] = joinsOf(large, small);
    expect(join.sides.map((side) => side.from.z)).toEqual([128]);
  });

  it("have the worst fit of their sides, and are two with something between", () => {
    const low = laid(flat([1, 4]), 0, 0);
    const rising = edgesOf([1, 4], (_, z) => (z > 256 ? 40 : 0));
    const [join, none] = joinsOf(low, laid(rising, 1, 0));
    expect(none).toBeUndefined();
    expect(join.fit).toBe("not");
    expect(new Set(join.sides.map((side) => side.fit))).toEqual(
      new Set(["fits", "not"]),
    );
    const high = laid(flat([1, 4]), 1, 0, { height: 60 });
    const between = { ...laid(flat([2, 1]), 0, 1), sides: null };
    expect(joinsOf(low, high)).toHaveLength(1);
    expect(joinsOf(low, high, between)).toHaveLength(2);
  });

  it("are not over the edge of the map, or beside the author's ground", () => {
    const plain = flat([2, 2]);
    expect(
      joinsOf(laid(plain, -1, 0), laid(plain, -1, 2, { height: 90 })),
    ).toMatchObject([{ sides: [{ from: { x: 0, z: 256 } }] }]);
    expect(joinsOf(laid(plain, 7, 7))).toEqual([]);
  });

  it("are judged along the line inside a tile that is partly covered", () => {
    // Its outer edges are at 0, and the line through its middle is at 60.
    const hill = laid(
      edgesOf([2, 1], (x) => 60 - Math.abs(x - 128) / 2),
      0,
      0,
    );
    const over = laid(flat([1, 1]), 1, 0);
    expect(joinsOf(hill, over)[0].fit).toBe("not");
    expect(joinsOf(hill, { ...over, height: 110 })).toEqual([]);
  });
});

describe("the best place for a tile", () => {
  it("covers the marked square beside the others, and as much of them as it can", () => {
    const plain = flat([2, 2]);
    const tiles = [laid(plain, 0, 0), laid(plain, 2, 2)];
    const spot = bestSpot(openingAt(2, 1, tiles), candidate(plain));
    expect(spot).toMatchObject({ x: 256, z: 0, fit: "fits", way: UNTURNED });
  });

  it("is nowhere where the tile would cover another or touch none", () => {
    const plain = flat([2, 2]);
    const walls = [laid(flat([1, 8]), 0, 0), laid(flat([1, 8]), 2, 0)];
    expect(bestSpot(openingAt(1, 4, walls), candidate(plain))).toBeNull();
    expect(
      bestSpot(openingAt(1, 4, walls), candidate(flat([1, 2]))),
    ).not.toBeNull();
    const far = [laid(plain, 0, 0)];
    expect(bestSpot(openingAt(6, 6, far), candidate(plain))).toBeNull();
  });

  it("is on what Fill put down, and is judged by it", () => {
    const ground = flat([1, 1]);
    const tiles = Array.from({ length: 64 }, (_, n) =>
      laid(ground, n % 8, Math.floor(n / 8)),
    );
    const fill = tiles.map((_, n) => n);
    const opening = openingAt(3, 3, tiles, fill);
    const good = bestSpot(opening, candidate(flat([2, 2])));
    expect(good?.fit).toBe("fits");
    const bad = bestSpot(opening, candidate(flat([2, 2], 200)));
    expect(bad?.fit).toBe("not");
  });

  it("is judged by what the author placed where both are beside it", () => {
    const ground = Array.from({ length: 64 }, (_, n) =>
      laid(flat([1, 1]), n % 8, Math.floor(n / 8), { fill: true }),
    );
    const raised = laid(flat([1, 1]), 3, 3, { height: 114 });
    const fill = ground.map((_, n) => n);
    const opening = openingAt(4, 3, [...ground, raised], fill);
    const plain = candidate(flat([1, 1]));
    expect(bestSpot(opening, plain)).toMatchObject({
      ...{ fit: "fits", height: 114, usual: true, shared: 1 },
    });
    // A larger one could lie away from it, with ground from Fill all round.
    const large = bestSpot(opening, candidate(flat([2, 2])));
    expect(large).toMatchObject({ x: 4 * TILE_GRID, height: 114 });
    const near = openingAt(5, 3, [...ground, raised], fill);
    expect(bestSpot(near, candidate(flat([2, 2])))).toMatchObject({
      ...{ x: 4 * TILE_GRID, height: 114, onFill: false },
    });
    expect(bestSpot(near, plain)).toMatchObject({ height: 50, onFill: true });
    // It could go up from the raised tile too, and then it would not meet the ground.
    const slope = candidate(edgesOf([1, 1], (x) => x / 2));
    expect(bestSpot(opening, slope)).toMatchObject({
      ...{ fit: "fits", height: 50, way: { turn: 2, mirror: false } },
    });
  });

  it("stays on the map where it can", () => {
    const plain = flat([2, 2]);
    const spot = bestSpot(
      openingAt(0, 0, [laid(plain, 0, 2)]),
      candidate(plain),
    );
    expect(spot).toMatchObject({ x: 0, z: 0 });
  });

  const slope = edgesOf([1, 1], (x) => x / 2);
  // High on its west side, so that the slope has to be mirrored to go on.
  const cliff = laid(flat([1, 1]), 0, 0, { height: 114 });

  it("turns a tile that fits only then", () => {
    const opening = openingAt(1, 0, [cliff, laid(flat([1, 1]), 2, 0)]);
    const spot = bestSpot(opening, candidate(slope));
    expect(spot).toMatchObject({ fit: "fits", wrongLight: false });
    expect(spot?.way).toEqual({ turn: 2, mirror: false });
    const lit = bestSpot(opening, candidate(slope, { paintedLight: true }));
    expect(lit).toMatchObject({ fit: "fits", wrongLight: true });
    expect(bestSpot(opening, candidate(slope), [UNTURNED])?.fit).toBe("not");
  });

  it("is judged at the height the tile would get", () => {
    const plain = flat([1, 1]);
    const at = (height: number) => laid(plain, 0, 0, { height });
    const one = openingAt(1, 0, [at(200)]);
    const spot = { fit: "fits", height: 200, usual: true };
    expect(bestSpot(one, candidate(plain))).toMatchObject(spot);
    expect(bestSpot(one, candidate(slope))).toMatchObject(spot);
    expect(bestSpot(one, candidate(flat([1, 1], 200)))?.fit).toBe("not");
    // No height meets two at different ones.
    const other = laid(plain, 2, 0, { height: 100 });
    const two = openingAt(1, 0, [at(200), other]);
    const stored = { fit: "not", height: 50, usual: true };
    expect(bestSpot(two, candidate(plain))).toMatchObject(stored);
  });

  it("is at a usual height before it shares more", () => {
    // Its west side is 9 above its base, and its others are level with it.
    const step = edgesOf([1, 2], (x) => (x < 16 ? 9 : 0));
    const tiles = [laid(flat([1, 2]), 0, 1), laid(flat([1, 1]), 1, 0)];
    const low = [tiles[1]];
    expect(bestSpot(openingAt(1, 1, low), candidate(step))?.usual).toBe(true);
    const odd = bestSpot(openingAt(1, 1, [tiles[0]]), candidate(step), [
      UNTURNED,
    ]);
    expect(odd).toMatchObject({ fit: "fits", height: 41, usual: false });
    const any = bestSpot(openingAt(1, 1, [tiles[0]]), candidate(step));
    expect(any).toMatchObject({ fit: "fits", height: 50, usual: true });
  });
});

describe("the height to place a tile at", () => {
  const RAISED = 114;
  const plain = flat([1, 1]);
  const slope = edgesOf([1, 1], (x) => x / 2);
  const HALF = { turn: 2, mirror: false };
  type More = Partial<Candidate["tile"]> & { set?: string; way?: TileWay };
  const heightAt = (
    tiles: FitTile[],
    edges: TileEdges,
    [column, row]: [number, number],
    { way = UNTURNED, ...more }: More = {},
  ) =>
    meetingHeight(
      groundOf(tiles),
      candidate(edges, more),
      { x: column * TILE_GRID, z: row * TILE_GRID },
      way,
    );
  const beside = (edges: TileEdges, height: number, more?: More) =>
    heightAt([laid(plain, 0, 0, { height })], edges, [1, 0], more);

  it("meets a raised tile, also with a side of a slope", () => {
    const raised = laid(plain, 0, 0, { height: RAISED });
    const heights = [
      { edges: plain, way: UNTURNED, height: RAISED },
      { edges: slope, way: UNTURNED, height: RAISED },
      // Its high side is 64 above its base.
      { edges: slope, way: HALF, height: 50 },
    ];
    for (const { edges, way, height } of heights) {
      expect(heightAt([raised], edges, [1, 0], { way })).toBe(height);
      expect(joinsOf(raised, laid(edges, 1, 0, { height, way }))).toEqual([]);
    }
  });

  it("is the stored one between two that need different ones", () => {
    const between = (a: number, b: number) => [
      laid(plain, 0, 0, { height: a }),
      laid(plain, 2, 0, { height: b }),
    ];
    const apart = between(50, RAISED);
    expect(heightAt(apart, plain, [1, 0])).toBe(50);
    expect(joinsOf(...apart, laid(plain, 1, 0))).toHaveLength(1);
    const close = between(RAISED, RAISED + 3);
    const height = heightAt(close, plain, [1, 0]);
    expect(height).toBe(RAISED);
    expect(joinsOf(...close, laid(plain, 1, 0, { height }))).toEqual([]);
  });

  it("goes by the shape of edges that are not level", () => {
    const uneven = (by: number) => edgesOf([1, 1], (_, z) => z / 4 + z * by);
    const raised = laid(uneven(0), 0, 0, { height: RAISED });
    const at = (by: number, more?: More) =>
      heightAt([raised], uneven(by), [1, 0], more);
    expect(at(0)).toBe(RAISED);
    expect(at(0, { set: "other" })).toBe(RAISED);
    // One set keeps its storeys, and another goes in the middle.
    expect(at(2 / 128)).toBe(RAISED);
    expect(at(2 / 128, { set: "other" })).toBe(RAISED - 1);
    expect(at(8 / 128, { set: "other" })).toBe(RAISED - 4);
    expect(at(9 / 128)).toBe(50);
    // A side that fits at no height leaves it to the others.
    const own = edgesOf([1, 1], (x, z) => (x < 16 ? z : 0));
    const level = laid(plain, 2, 0, { height: 82 });
    expect(heightAt([raised, level], own, [1, 0])).toBe(82);
  });

  it("does not drift round a ring of tiles that differ a little", () => {
    const wavy = (k: number) =>
      edgesOf([1, 1], (x, z) => (((x + z) / 8) * k) % 3);
    const ring: [number, number][] = [
      ...([
        [0, 0],
        [1, 0],
        [2, 0],
        [2, 1],
      ] as [number, number][]),
      ...([
        [2, 2],
        [1, 2],
        [0, 2],
        [0, 1],
      ] as [number, number][]),
    ];
    const tiles: FitTile[] = [];
    ring.forEach(([column, row], k) => {
      const height = heightAt(tiles, wavy(k), [column, row]);
      expect(height).toBe(50);
      tiles.push(laid(wavy(k), column, row, { height }));
    });
    expect(joinsOf(...tiles)).toEqual([]);
  });

  it("takes no land under water, and no sea out of it", () => {
    const land = { baseHeight: 10 };
    const coast = edgesOf([1, 1], (x) => (x < 64 ? 0 : -40));
    expect(beside(coast, 74, land)).toBe(10);
    expect(beside(plain, 74, land)).toBe(74);
    // A pond can lie between the lines that its edges are.
    expect(beside(plain, 74, { ...land, sea: "water" })).toBe(10);
    expect(beside(plain, -90, land)).toBe(10);
    const sea = { baseHeight: -50, sea: "water" };
    expect(beside(plain, -90, sea)).toBe(-90);
    expect(beside(plain, 20, sea)).toBe(-50);
  });

  it("is that of a tile it lies on in part", () => {
    const large = laid(flat([4, 4]), 0, 0, { height: RAISED });
    expect(heightAt([large], plain, [1, 1])).toBe(RAISED);
    expect(heightAt([large], flat([2, 2]), [3, 1])).toBe(RAISED);
    // It hides this one, so nothing is beside it.
    expect(heightAt([large], flat([4, 4]), [0, 0])).toBe(50);
    const two = (height: number) => [
      laid(flat([2, 2]), 0, 0, { height: RAISED }),
      laid(flat([2, 2]), 2, 0, { height }),
    ];
    expect(heightAt(two(RAISED), flat([2, 2]), [1, 1])).toBe(RAISED);
    expect(heightAt(two(50), flat([2, 2]), [1, 1])).toBe(50);
  });

  it("goes by what Fill put down only with no other tile beside it", () => {
    const ground = Array.from({ length: 64 }, (_, n) =>
      laid(plain, n % 8, Math.floor(n / 8), { height: 57, fill: true }),
    );
    expect(heightAt(ground, plain, [4, 3])).toBe(57);
    const raised = laid(plain, 3, 3, { height: RAISED });
    expect(heightAt([...ground, raised], plain, [4, 3])).toBe(RAISED);
  });

  it("goes by a tile of another set, and by none that cannot be read", () => {
    const other = { set: "other", baseHeight: 7, height: RAISED };
    expect(heightAt([laid(plain, 0, 0, other)], plain, [1, 0])).toBe(RAISED);
    const unread = laid(plain, 0, 0, { height: RAISED, sides: null });
    expect(heightAt([unread], plain, [1, 0])).toBe(50);
  });

  it("is the stored one at the edge of the map, with nothing beside it", () => {
    expect(heightAt([], plain, [0, 0])).toBe(50);
    expect(heightAt([], flat([2, 2]), [-1, 7])).toBe(50);
    const raised = laid(plain, 1, 0, { height: RAISED });
    expect(heightAt([raised], flat([2, 2]), [-1, 0])).toBe(RAISED);
  });

  it("is a storey exactly, whatever reading the heights has added", () => {
    const rough = edgesOf([1, 1], (_, z) => (z % 16 ? 0.009 : -0.009));
    expect(beside(rough, RAISED)).toBe(RAISED);
  });
});

it("orders a tray by fit, by light, by height and by how much is shared", () => {
  const spot = (
    fit: Spot["fit"],
    wrongLight = false,
    shared = 1,
    usual = true,
  ): Spot => ({
    height: 0,
    usual,
    onFill: false,
    x: 0,
    z: 0,
    way: UNTURNED,
    fit,
    wrongLight,
    shared,
  });
  const spots: Record<string, Spot | null> = {
    a: spot("not"),
    b: spot("nearly"),
    c: spot("fits", true, 9),
    d: null,
    e: spot("fits"),
    f: spot("fits"),
    g: spot("not", true),
    h: spot("not", false, 9),
    i: spot("fits", false, 4),
    j: spot("fits", false, 9, false),
    k: { ...spot("fits", false, 9), onFill: true },
  };
  expect(trayGroups([..."abcdefghijk"], (one) => spots[one])).toEqual([
    { fit: "fits", tiles: ["i", "e", "f", "j", "c", "k"] },
    { fit: "nearly", tiles: ["b"] },
    { fit: "not", tiles: ["a", "d", "g", "h"] },
  ]);
  expect(trayGroups(["b"], (one) => spots[one])).toHaveLength(1);
});

describe("the height to match", () => {
  const plain = flat([2, 2]);
  const match = (tiles: FitTile[], copies: number[] = []) =>
    heightToMatch(groundOf(tiles), 0, new Set(copies));

  it("is that of the level tile beside it", () => {
    const above = laid(
      edgesOf([2, 2], () => 7),
      2,
      0,
      { height: 90 },
    );
    expect(match([laid(plain, 0, 0), above])).toBe(97);
    expect(match([laid(plain, 0, 0, { height: 97 }), above])).toBeNull();
    expect(match([laid(plain, 0, 0)])).toBeNull();
  });

  it("is that of the one it shares the most with", () => {
    const own = laid(plain, 2, 2);
    const short = laid(plain, 4, 3, { height: 80 });
    const long = laid(plain, 2, 0, { height: 90 });
    expect(match([own, short, long])).toBe(90);
    expect(match([{ ...own, height: 90 }, short, long])).toBeNull();
  });

  it("is not that of its own copy, or of a side of another shape", () => {
    const own = laid(plain, 0, 0);
    const copy = laid(plain, 2, 0, { height: 90 });
    expect(match([own, copy], [1])).toBeNull();
    const slope = laid(
      edgesOf([2, 2], (_, z) => z / 4),
      2,
      0,
    );
    expect(match([own, slope])).toBeNull();
    expect(match([slope, own])).toBeNull();
  });

  it("is found for a slope, and under water too", () => {
    const slope = edgesOf([2, 2], (x) => x / 4);
    const above = laid(plain, 0, 0, { height: 90 });
    expect(match([laid(slope, 2, 0), above])).toBe(90);
    expect(match([laid(slope, 2, 0, { height: 90 }), above])).toBeNull();
    const below = laid(plain, 0, 0, { height: -90 });
    expect(match([laid(slope, 2, 0), below])).toBe(-90);
    // The two need different ones, and it shares more with the first.
    const short = laid(flat([1, 1]), 4, 1, { height: 200 });
    expect(match([laid(slope, 2, 0), short, above])).toBe(90);
  });

  it("is that of what Fill put down only where no other can say", () => {
    const own = laid(plain, 2, 2);
    const fill = laid(plain, 2, 0, { height: 90, fill: true });
    const short = laid(flat([1, 1]), 4, 3, { height: 80 });
    expect(match([own, fill, short])).toBe(80);
    expect(match([own, fill])).toBe(90);
  });
});
