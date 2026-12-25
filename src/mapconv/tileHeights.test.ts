import { describe, expect, it } from "vitest";
import layouts from "../../shared/tile-layouts.json";
import { type Heights, heightsOf } from "./playability";
import { type BlendWidth, lifted } from "./tileBlend";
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
const fresh = (ground: Heights, tiles: LaidTile[], blend: BlendWidth = 0) =>
  new TileHeights(ground, blend).update(tiles);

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

/** A tile of one height. */
const level = (
  x: number,
  z: number,
  sizeX: number,
  sizeZ: number,
  height: number,
) => ({
  ...{ x, z, sizeX, sizeZ, height },
  relief: {
    words: new Uint16Array((sizeX / 8 + 1) * (sizeZ / 8 + 1)),
    columns: sizeX / 8 + 1,
    lowest: 0,
    highest: 0,
  },
});

describe("the heights of blended tiles", () => {
  it.each(layouts.blends)("match Compile: $name", (one) => {
    const tiles = one.tiles.map(({ x, z, sizeX, sizeZ, height }) =>
      level(x, z, sizeX, sizeZ, height),
    );
    const out = fresh(author(), tiles, one.width as BlendWidth);
    const step = (out.maxHeight - out.minHeight) / 65535;
    for (const [x, z, height] of one.samples)
      expect(
        Math.abs(elmos(out, x / 8, z / 8) - height),
        `${x}, ${z}`,
      ).toBeLessThanOrEqual(step);
  });

  it("leave the author's ground and what is past the width as it was", () => {
    const ground = author();
    const tiles = [
      lay(relief(256, 0, 20), 128, 128, 30),
      lay(relief(256, 0, 40), 384, 256, 30),
    ];
    const without = fresh(ground, tiles);
    const out = fresh(ground, tiles, 48);
    let blended = 0;
    out.words.forEach((word, at) => {
      const x = (at % SIDE) * 8;
      const z = Math.floor(at / SIDE) * 8;
      const near = Math.abs(x - 384) < 48 && z >= 128 && z <= 512;
      if (near && word !== without.words[at]) blended++;
      if (!near) expect(word, `${x}, ${z}`).toBe(without.words[at]);
    });
    expect(blended).toBeGreaterThan(50);
  });

  it.each([-50, -6, 0])("have no notch at a trench at %i", (depth) => {
    const deck = level(0, 0, 128, 128, 0);
    const words = deck.relief.words.map((_, at) =>
      [0, 16].includes(at % 17) || at < 17 || at >= 272 ? 0 : 65535,
    );
    deck.relief = { words, columns: 17, lowest: depth, highest: 5 };
    const high = level(128, 0, 128, 1024, 25);
    for (const tiles of [
      [deck, high],
      [high, deck],
    ]) {
      const out = fresh(author(-100, 100), tiles, 32);
      // It counts as ground of 5, so the two meet in the middle.
      expect(elmos(out, 16, 8)).toBeCloseTo(depth < 0 ? 15 : 12.5, 1);
    }
  });

  it("are as without a blend where a slope under water goes up from the end of a join", () => {
    const slope = (x: number, z: number, down: boolean) => {
      const tile = level(x, z, 128, 128, 0);
      const words = tile.relief.words.map(
        (_, at) => (down ? Math.floor(at / 17) : at % 17) * 4095,
      );
      tile.relief = { words, columns: 17, lowest: -60, highest: -10 };
      return tile;
    };
    // Its edges are lower than the ground inside them, on all four sides.
    const pit = (x: number, z: number) => {
      const tile = slope(x, z, false);
      tile.relief.words.forEach((_, at) => {
        const edge = at % 17 === 0 || at % 17 === 16 || at < 17 || at >= 272;
        tile.relief.words[at] = edge ? 0 : 65520;
      });
      return tile;
    };
    // At the map's side, and beside the author's ground.
    const tiles = [
      slope(0, 0, false),
      slope(0, 128, false),
      slope(512, 512, false),
      slope(512, 640, false),
      slope(256, 0, true),
      slope(384, 0, true),
      // Three at a corner, and two that touch there alone.
      ...[pit(768, 0), pit(768, 128), pit(896, 128)],
      slope(896, 512, false),
      slope(768, 640, true),
    ];
    const ground = author(-100, 100);
    same(fresh(ground, tiles, 32), fresh(ground, tiles));
  });

  it("do not carry a tile over its own sea, which is not the map's", () => {
    // Lowered by 20, so its shore is at -20.
    const low = { ...level(0, 0, 128, 1024, -22), sea: -20 };
    const out = fresh(
      author(-100, 100),
      [low, level(128, 0, 128, 1024, -4)],
      32,
    );
    expect(elmos(out, 15, 60)).toBeCloseTo(-20.5, 1);
  });

  it("keep ground level with its own sea in it", () => {
    const shallows = level(0, 0, 128, 512, 15.3);
    shallows.relief = { ...shallows.relief, lowest: -4.7, highest: -4.7 };
    const tiles = [
      { ...shallows, sea: 15.3 - 4.7 },
      level(128, 0, 128, 1024, 40),
      // As level with the map's water, with no sea of its own.
      level(0, 512, 128, 512, 0),
    ];
    const out = fresh(author(-100, 100), tiles, 32);
    for (const x of [12, 13, 14, 15])
      expect(elmos(out, x, 8)).toBeCloseTo(10.6, 1);
    expect(elmos(out, 15, 100)).toBeGreaterThan(10);
    for (const off of [-1e-9, 0, 1e-9])
      expect(lifted(-20.3 + off, 9, -20.3)).toBeCloseTo(-20.3, 6);
  });
});

describe("an update", () => {
  const hill = relief(384, -40, 60);
  const flat = relief(256, 5, 5);

  it.each<BlendWidth>([0, 32, 64])(
    "gives what starting again would, whatever was done before, blended over %i",
    (blend) => {
      // Under water in places, so that there are trenches to fill.
      const ground = author(-60, 40);
      const engine = new TileHeights(ground, blend);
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
      for (const tiles of steps)
        same(engine.update(tiles), fresh(ground, tiles, blend));
    },
  );

  it.each<BlendWidth>([32, 64])(
    "is right as the sea goes over trenches, blended over %i",
    (blend) => {
      // Their edges are lower than the ground inside, some by more than others.
      const pit = relief(256, -30, 30);
      const { columns } = pit;
      pit.words.forEach((word, at) => {
        const [x, z] = [at % columns, Math.floor(at / columns)];
        const edge = x === 0 || z === 0 || x === columns - 1 || z === x;
        if (edge) pit.words[at] = word / 3;
      });
      const at = (height: number) => [
        lay(pit, 0, 0, height),
        lay(hill, 256, 0, height + 0.1),
        lay(pit, 128, 256, height + 7),
        lay(pit, 640, 0, height),
        lay(flat, 384, 384, height),
        lay(flat, 640, 256, height),
      ];
      let last: TileHeights | undefined;
      for (const height of [35, 24.7, 11, 3.3, -4, -17.9, -40, 11]) {
        // The author's ground moves too, so there is a new one each time.
        const ground = author(height - 60, height + 40);
        last = new TileHeights(ground, blend, last);
        same(last.update(at(height)), fresh(ground, at(height), blend));
      }
    },
  );

  it("answers the same object when nothing has moved", () => {
    const engine = new TileHeights(author(), 32);
    const first = engine.update([lay(hill, 0, 0, 40)]);
    expect(engine.update([lay(hill, 0, 0, 40)])).toBe(first);
  });
});
