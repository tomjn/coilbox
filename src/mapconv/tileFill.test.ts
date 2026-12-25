import { describe, expect, it } from "vitest";
import type { TileEdges, TileInfo } from "./bindings";
import { type FillTile, fillTiles, groupOf } from "./tileFill";
import { poorJoins, sidesOf } from "./tileFit";
import { squareOwners, TILE_GRID } from "./tileGround";
import { CLOCKWISE, placeOf, sameWay, sides, UNTURNED } from "./tileTurn";

const tile = (id: string, more: Partial<TileInfo> = {}): TileInfo => ({
  id,
  name: id,
  world: "Demo",
  sizeX: 512,
  sizeZ: 512,
  baseHeight: 5,
  lowest: 0,
  highest: 0,
  features: [],
  source: "",
  licence: "",
  ...more,
});

const SIX = ["a", "b", "c", "d", "e", "f"].map((id) =>
  tile(id, { group: "level" }),
);

/** The edges of a level tile with a colour for its west, east, north and south side, and
 *  another in the middle. */
function edgesOf(
  { sizeX, sizeZ }: TileInfo,
  colours: readonly number[],
): TileEdges {
  const [across, down] = [sizeX / TILE_GRID, sizeZ / TILE_GRID];
  const out: TileEdges = { sizeX, sizeZ, heights: [], colours: [] };
  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      const outer = [
        column === 0,
        column === across - 1,
        row === 0,
        row === down - 1,
      ];
      outer.forEach((is, side) => {
        out.heights.push(...Array(17 * 2).fill(0));
        out.colours.push(...Array(8 * 3).fill(is ? colours[side] : 50));
      });
    }
  return out;
}

/** The joins of a Fill with one tile that do not fit. */
function poor(filled: FillTile[], columns: number, edges: TileEdges) {
  const laid = filled.map(({ tile, way }, n) => {
    const size = sides(tile, way);
    return {
      ...size,
      x: (n % columns) * size.sizeX,
      z: Math.floor(n / columns) * size.sizeZ,
      height: tile.baseHeight,
      baseHeight: tile.baseHeight,
      set: "demo",
      sides: sidesOf(edges, way),
    };
  });
  const squares = (columns * Math.max(edges.sizeX, edges.sizeZ)) / TILE_GRID;
  return poorJoins(squareOwners(squares, squares, laid), laid);
}

/** What a stored picture whose every pixel is its own shows at a place of the laid tile. */
function pixels({ way }: FillTile) {
  const last = { x: 3, z: 3 };
  const at = new Map<string, string>();
  for (let x = 0; x < 4; x++)
    for (let z = 0; z < 4; z++) {
      const to = placeOf({ x, z }, last, way);
      at.set(`${to.x} ${to.z}`, `${x} ${z}`);
    }
  return (x: number, z: number) => at.get(`${x} ${z}`);
}

/** The pairs side by side that show a pattern: two alike, or one beside its mirror image,
 *  where the pixels on both sides of the line are the same. */
function patterns(filled: FillTile[], columns: number): number {
  let bad = 0;
  const look = (a: FillTile, b: FillTile | undefined, east: boolean) => {
    if (a.tile !== b?.tile) return;
    const [mine, theirs] = [pixels(a), pixels(b)];
    const same = [0, 1, 2, 3].every((n) =>
      east ? mine(3, n) === theirs(0, n) : mine(n, 3) === theirs(n, 0),
    );
    if (same || sameWay(a.way, b.way)) bad++;
  };
  filled.forEach((one, n) => {
    if ((n + 1) % columns !== 0) look(one, filled[n + 1], true);
    look(one, filled[n + columns], false);
  });
  return bad;
}

describe("the tiles that stand for each other", () => {
  const a = tile("a", { group: "level" });
  const b = tile("b", { group: "level" });
  const small = tile("small", { group: "level", sizeX: 256, sizeZ: 256 });
  const rock = tile("rock", { group: "rock" });
  const all = [a, b, small, rock, tile("hill")];

  it("have one group and size", () => {
    expect(groupOf(a, all)).toEqual([a, b]);
    expect(groupOf(small, all)).toEqual([small]);
  });

  it("stand on one base, or the map would have steps", () => {
    const high = tile("high", { group: "level", baseHeight: 69 });
    expect(groupOf(a, [...all, high])).toEqual([a, b]);
    expect(groupOf(high, [...all, high])).toEqual([high]);
  });

  it("are the tile alone where it has no group, or one that is no word", () => {
    const hill = tile("hill");
    expect(groupOf(hill, all)).toEqual([hill]);
    const odd = [1, 2].map((n) => ({ ...tile(`${n}`), group: 7 as never }));
    expect(groupOf(odd[0], odd)).toEqual([odd[0]]);
  });
});

describe("a Fill", () => {
  it.each([
    [1, 1],
    [2, 2],
    [5, 9],
    [32, 32],
  ])(
    "of %i by %i has no pattern, with six tiles or with one",
    (columns, rows) => {
      for (const tiles of [SIX, [SIX[0]]]) {
        const filled = fillTiles(tiles, UNTURNED, columns, rows);
        expect(filled).toHaveLength(columns * rows);
        expect(patterns(filled, columns)).toBe(0);
      }
    },
  );

  it("is the same each time, whichever tile was chosen", () => {
    const filled = fillTiles(SIX, UNTURNED, 8, 8);
    expect(fillTiles([...SIX].reverse(), CLOCKWISE, 8, 8)).toEqual(filled);
  });

  it("uses every tile about as often, in every way", () => {
    const filled = fillTiles(SIX, UNTURNED, 60, 80);
    const count = new Map<string, number>();
    for (const { tile, way } of filled) {
      const key = `${tile.id} ${way.turn} ${way.mirror}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    // 100 of each, with a standard deviation of 10.
    expect(count.size).toBe(48);
    expect(Math.min(...count.values())).toBeGreaterThan(50);
    expect(Math.max(...count.values())).toBeLessThan(150);
  });

  it("keeps the sides of a tile that is not square, with no pattern", () => {
    const wide = tile("wide", { sizeZ: 256 });
    const edges = edgesOf(wide, [90, 90, 90, 90]);
    const filled = fillTiles([wide], CLOCKWISE, 12, 12, edges);
    expect(poor(filled, 12, edges)).toEqual([]);
    expect(new Set(filled.map(({ way }) => way.turn))).toEqual(new Set([1, 3]));
    expect(patterns(filled, 12)).toBe(0);
  });

  const alone = tile("alone");
  const waysIn = (filled: FillTile[]) =>
    new Set(filled.map(({ way }) => `${way.turn} ${way.mirror}`));

  it("turns a tile with no group where all its sides fit each other", () => {
    const edges = edgesOf(alone, [90, 92, 94, 96]);
    const filled = fillTiles([alone], UNTURNED, 8, 8, edges);
    expect(waysIn(filled).size).toBe(8);
    expect(poor(filled, 8, edges)).toEqual([]);
  });

  it("lays one as the author chose where west fits east and not north", () => {
    const edges = edgesOf(alone, [90, 90, 160, 160]);
    for (const way of [UNTURNED, CLOCKWISE]) {
      const filled = fillTiles([alone], way, 8, 8, edges);
      expect(filled.every((one) => sameWay(one.way, way))).toBe(true);
      expect(poor(filled, 8, edges)).toEqual([]);
    }
  });

  it("lays one as the author chose where its edges cannot be read", () => {
    const filled = fillTiles([alone], CLOCKWISE, 4, 4);
    expect(waysIn(filled)).toEqual(new Set(["1 false"]));
  });

  it("lays a tile with painted light as the author chose", () => {
    const lit = tile("lit", { paintedLight: true, group: "level" });
    const filled = fillTiles([lit], CLOCKWISE, 4, 4);
    expect(filled.every(({ way }) => sameWay(way, CLOCKWISE))).toBe(true);
  });
});
