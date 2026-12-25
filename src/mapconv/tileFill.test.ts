import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import { type FillTile, fillTiles, groupOf } from "./tileFill";
import { CLOCKWISE, placeOf, sameWay, UNTURNED } from "./tileTurn";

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

const SIX = ["a", "b", "c", "d", "e", "f"].map((id) => tile(id));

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
    const filled = fillTiles([wide], CLOCKWISE, 12, 12);
    expect(new Set(filled.map(({ way }) => way.turn))).toEqual(new Set([1, 3]));
    expect(patterns(filled, 12)).toBe(0);
  });

  it("lays a tile with painted light as the author chose", () => {
    const lit = tile("lit", { paintedLight: true });
    const filled = fillTiles([lit], CLOCKWISE, 4, 4);
    expect(filled.every(({ way }) => sameWay(way, CLOCKWISE))).toBe(true);
  });
});
