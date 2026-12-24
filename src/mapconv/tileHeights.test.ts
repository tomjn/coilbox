import { describe, expect, it } from "vitest";
import layouts from "../../shared/tile-layouts.json";
import { type Heights, heightsOf } from "./playability";
import { type LaidTile, TileHeights, type TileRelief } from "./tileHeights";

/** The samples of a side of an 8 by 8 square map. */
const SIDE = 129;

/** Author's ground of 0 to 100 elmos, no two rows alike. */
function author(minHeight = 0, maxHeight = 100): Heights {
  const words = new Uint16Array(SIDE * SIDE);
  words.forEach((_, at) => {
    words[at] = (at * 37) % 65536;
  });
  return heightsOf({ words, width: SIDE, height: SIDE }, minHeight, maxHeight);
}

/** A tile with a slope, or level where `lowest` is `highest`. */
function relief(size: number, lowest: number, highest: number): TileRelief {
  const columns = size / 8 + 1;
  const words = new Uint16Array(columns * columns);
  words.forEach((_, at) => {
    words[at] = lowest === highest ? 0 : (at * 911) % 65536;
  });
  return { words, columns, lowest, highest };
}

const lay = (
  relief: TileRelief,
  x: number,
  z: number,
  height: number,
): LaidTile => {
  const size = (relief.columns - 1) * 8;
  return { x, z, sizeX: size, sizeZ: size, height, relief };
};

/** The heights worked out from nothing, to check an update against. */
const fresh = (ground: Heights, tiles: LaidTile[]) =>
  new TileHeights(ground).update(tiles);

const same = (a: Heights, b: Heights) => {
  expect([a.minHeight, a.maxHeight]).toEqual([b.minHeight, b.maxHeight]);
  expect(a.words).toEqual(b.words);
};

const elmos = (h: Heights, x: number, z: number) =>
  h.minHeight + (h.words[z * SIDE + x] / 65535) * (h.maxHeight - h.minHeight);

describe("the heights of a map with tiles", () => {
  it("are the author's own with no tiles", () => {
    const ground = author();
    expect(fresh(ground, [])).toBe(ground);
  });

  it("keep the author's words where no tile is and the range is enough", () => {
    const ground = author();
    const out = fresh(ground, [lay(relief(256, 0, 20), 128, 128, 30)]);
    expect([out.minHeight, out.maxHeight]).toEqual([0, 100]);
    out.words.forEach((word, at) => {
      const x = at % SIDE;
      const z = Math.floor(at / SIDE);
      const on = x >= 16 && x <= 48 && z >= 16 && z <= 48;
      if (!on) expect(word).toBe(ground.words[at]);
    });
  });

  it("widen for a tall tile, with the author's ground as high as before", () => {
    const ground = author();
    const out = fresh(ground, [lay(relief(128, 200, 200), 0, 0, 30)]);
    expect(out.maxHeight).toBe(230);
    expect(elmos(out, 3, 3)).toBeCloseTo(230, 1);
    expect(Math.abs(elmos(out, 90, 90) - elmos(ground, 90, 90))).toBeLessThan(
      230 / 65535,
    );
  });

  it.each(layouts.layouts)("match Compile: $name", (layout) => {
    const { ground, tiles, samples } = layout;
    const words = new Uint16Array(SIDE * SIDE);
    const level = heightsOf({ words, width: SIDE, height: SIDE }, ground, 100);
    const laid = tiles.map(({ x, z, sizeX, sizeZ, inside, edge }) => {
      const columns = sizeX / 8 + 1;
      const rows = sizeZ / 8 + 1;
      const [lowest, highest] = [
        Math.min(inside, edge),
        Math.max(inside, edge),
      ];
      const words = new Uint16Array(columns * rows);
      words.forEach((_, at) => {
        const column = at % columns;
        const row = Math.floor(at / columns);
        const onEdge =
          column === 0 ||
          row === 0 ||
          column === columns - 1 ||
          row === rows - 1;
        words[at] = (onEdge ? edge : inside) === highest ? 65535 : 0;
      });
      const relief = { words, columns, lowest, highest };
      return { x, z, sizeX, sizeZ, height: 0, relief };
    });
    const out = fresh(level, laid);
    const step = (out.maxHeight - out.minHeight) / 65535;
    for (const [x, z, , height] of samples)
      expect(
        Math.abs(elmos(out, x / 8, z / 8) - height),
        `${x}, ${z}`,
      ).toBeLessThanOrEqual(step);
  });
});

describe("an update", () => {
  const hill = relief(384, -40, 60);
  const flat = relief(256, 5, 5);

  it("gives what starting again would, whatever was done before", () => {
    // Under water in places, so that there are trenches to fill.
    const ground = author(-60, 40);
    const engine = new TileHeights(ground);
    const steps: LaidTile[][] = [
      [lay(hill, 0, 0, -10)],
      [lay(hill, 0, 0, -10), lay(flat, 256, 128, -30)],
      // The other one on top, with every square but the shared ones as it was.
      [lay(flat, 256, 128, -30), lay(hill, 0, 0, -10)],
      [lay(flat, 384, 0, -30), lay(hill, 0, 0, -10)],
      // Side by side, and then the other way round in the list.
      [lay(hill, 0, 0, -10), lay(flat, 384, 0, -30)],
      // Over an edge, and higher than the range.
      [lay(hill, -256, 768, 90), lay(flat, 384, 0, -30)],
      [lay(flat, 384, 0, -30)],
      [],
    ];
    for (const tiles of steps) same(engine.update(tiles), fresh(ground, tiles));
  });

  it("answers the same object when nothing has moved", () => {
    const engine = new TileHeights(author());
    const first = engine.update([lay(hill, 0, 0, 40)]);
    expect(engine.update([lay(hill, 0, 0, 40)])).toBe(first);
  });
});
