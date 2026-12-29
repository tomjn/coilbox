import { beforeAll, describe, expect, test } from "vitest";
import { RULES_ON } from "./autoGround";
import { NO_PAINT, PAINT_SQUARE, type Painted, PLANE } from "./groundPaint";
import { LandformPaint } from "./landformPaint";
import type { Path } from "./mapDoc";
import { type LaidMaterials, METAL, shareOf } from "./materialsAt";
import { symmetryCopies } from "./placedCopies";
import {
  type Heights,
  heightsOf,
  maxSlopeValue,
  slopeMap,
} from "./playability";
import { layChanges } from "./strokeHeights";
import { SYMMETRIES, type Symmetry } from "./symmetry";
import { type SquareOwners, squareOwners } from "./tileGround";
import { weather, weathered } from "./weather";

const LOW = -100;
const HIGH = 700;
const SIDE = 129;

/** A map with `heightAt` in elmos at each sample. */
function mapOf(
  heightAt: (x: number, z: number) => number,
  side = SIDE,
): Heights {
  const words = new Uint16Array(side * side);
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++)
      words[z * side + x] = Math.round(
        ((heightAt(x, z) - LOW) / (HIGH - LOW)) * 65535,
      );
  return heightsOf({ words, width: side, height: side }, LOW, HIGH);
}
/** A hill as one stroke of Raise makes it, by its place and radius in samples. */
const hill =
  (atX: number, atZ: number, radius: number, high: number) =>
  (x: number, z: number) => {
    const away = ((x - atX) ** 2 + (z - atZ) ** 2) / radius ** 2;
    return away < 1 ? high * (1 - away) ** 2 : 0;
  };
const work = (
  heights: Heights,
  { symmetry = "none" as Symmetry, tiles = null as never } = {},
) => weathered({ heights, tiles, symmetry });
const heightOf = (word: number) => LOW + (word / 65535) * (HIGH - LOW);
const laid = (map: Heights, moves: Int32Array) =>
  heightsOf(
    { ...map, words: layChanges(map.words, moves, LOW, HIGH) },
    LOW,
    HIGH,
  );

describe("one hill", () => {
  const RADIUS = 40;
  const cone = hill(64, 64, RADIUS, 200);
  const map = mapOf((x, z) => 100 + cone(x, z));
  let moves: Int32Array;
  beforeAll(() => {
    moves = work(map);
  });
  const ring = (from: number, to: number) =>
    [...moves].filter((_, at) => {
      const away = Math.hypot((at % SIDE) - 64, Math.floor(at / SIDE) - 64);
      return away >= from * RADIUS && away < to * RADIUS;
    });

  test("the same ground moves the same way twice", () => {
    expect(work(map)).toEqual(moves);
  });

  test("it has gullies on its slope and soil at its foot", () => {
    const slope = ring(0.4, 0.7);
    expect(Math.min(...slope)).toBeLessThan(-10 * 64);
    // At one height of the slope the ridges lie elmos above the gullies.
    const level = ring(0.5, 0.53);
    expect(Math.max(...level) - Math.min(...level)).toBeGreaterThan(6 * 64);
    const foot = ring(1, 1.3);
    expect(Math.max(...foot)).toBeGreaterThan(64);
    expect(Math.min(...foot)).toBeGreaterThanOrEqual(0);
  });

  test("what is cut from it comes to rest at its foot", () => {
    const sum = (all: number[]) => all.reduce((total, move) => total + move, 0);
    const cut = -sum([...moves].filter((move) => move < 0));
    const setDown = sum([...moves].filter((move) => move > 0));
    expect(setDown / cut).toBeGreaterThan(0.85);
    expect(setDown / cut).toBeLessThan(1.15);
    // Elmos deep on average, and more before the gullies than between them.
    const foot = ring(1, 1.1);
    expect(sum(foot) / foot.length).toBeGreaterThan(4 * 64);
    expect(Math.max(...foot) - Math.min(...foot)).toBeGreaterThan(4 * 64);
  });

  test("the ground far from it does not move", () => {
    // Soil runs out to half as far again as the hill.
    expect(ring(1.8, 9).every((move) => move === 0)).toBe(true);
  });

  test("no ground gets steeper than a hovercraft could climb", () => {
    const before = slopeMap(map).slope;
    const after = slopeMap(laid(map, moves)).slope;
    const limit = maxSlopeValue(15);
    // A height is rounded to a word, which is a hundredth of an elmo here.
    const rounding = maxSlopeValue(15.1) - limit;
    const gentle = [...before.keys()].filter((at) => before[at] <= limit);
    expect(gentle.length).toBeGreaterThan(500);
    expect(gentle.filter((at) => after[at] > limit + rounding)).toEqual([]);
    expect([...after.keys()].some((at) => after[at] > before[at])).toBe(true);
  });
});

test("level ground does not move", () => {
  expect(work(mapOf(() => 100)).every((move) => move === 0)).toBe(true);
});

test("the water and its shore stay where they are", () => {
  const cone = hill(64, 64, 50, 300);
  const map = mapOf((x, z) => cone(x, z) - 60);
  const moves = work(map);
  const after = laid(map, moves).words;
  let cut = 0;
  for (let z = 1; z < SIDE - 1; z++)
    for (let x = 1; x < SIDE - 1; x++) {
      const at = z * SIDE + x;
      const near = [0, 1, -1, SIDE, -SIDE, SIDE + 1, -SIDE - 1];
      near.push(SIDE - 1, 1 - SIDE);
      if (near.some((by) => heightOf(map.words[at + by]) <= 0))
        expect(moves[at]).toBe(0);
      if (heightOf(map.words[at]) > 0)
        expect(heightOf(after[at])).toBeGreaterThan(0);
      if (moves[at] < 0) cut++;
    }
  expect(cut).toBeGreaterThan(100);
});

test("the grooves of an even bank are not all alike", () => {
  const side = 257;
  const lake = hill(128, 128, 100, 260);
  const map = mapOf((x, z) => 100 - Math.min(190, lake(x, z)), side);
  const moves = work(map);
  // The bank by the water, in 24 parts of the way round.
  const parts = Array.from({ length: 24 }, () => [] as number[]);
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++) {
      const height = heightOf(map.words[z * side + x]);
      if (height < 15 || height > 30) continue;
      const round = Math.atan2(z - 128, x - 128) / (2 * Math.PI) + 0.5;
      parts[Math.floor(round * 24) % 24].push(moves[z * side + x]);
    }
  const rough = parts
    .map((part) => Math.max(...part) - Math.min(...part))
    .sort((a, b) => a - b);
  // A quarter of the parts are at least twice as rough as another quarter.
  expect(rough[18]).toBeGreaterThan(2 * rough[6]);
});

test.each([
  ["west edge", 0, 64],
  ["south edge", 64, SIDE - 1],
  ["corner", SIDE - 1, 0],
])("a hill at the %s has no wall along it", (_, atX, atZ) => {
  const map = mapOf((x, z) => 12.5 + hill(atX, atZ, 40, 200)(x, z));
  const moves = work(map);
  const inner = (at: number) => Math.min(SIDE - 2, Math.max(1, at));
  let cut = 0;
  let most = 0;
  for (let at = 0; at < moves.length; at++) {
    const x = at % SIDE;
    const z = (at - x) / SIDE;
    const beside = inner(z) * SIDE + inner(x);
    if (beside === at) continue;
    cut = Math.min(cut, moves[at]);
    most = Math.max(most, Math.abs(moves[at] - moves[beside]));
  }
  expect(cut).toBeLessThan(-8 * 64);
  expect(most).toBeLessThan(2 * 64);
});

test("a square with a tile keeps its heights, with its edges", () => {
  const map = mapOf((x, z) => 100 + hill(64, 64, 50, 250)(x, z));
  // The squares are 16 samples wide.
  const tiles = squareOwners(8, 8, [
    { x: 512, z: 256, sizeX: 128, sizeZ: 256 },
  ]);
  const moves = weathered({ heights: map, tiles, symmetry: "none" });
  for (let z = 32; z <= 64; z++)
    for (let x = 64; x <= 80; x++) expect(moves[z * SIDE + x]).toBe(0);
  expect(moves.some((move) => move !== 0)).toBe(true);
});

test("nothing leaves the range of the map", () => {
  const map = mapOf((x, z) => (x > 40 && x < 90 && z > 60 ? HIGH : 10));
  const moves = work(map);
  expect(moves.some((move) => move !== 0)).toBe(true);
  for (let at = 0; at < moves.length; at++) {
    const height = heightOf(map.words[at]) + moves[at] / 64;
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThanOrEqual(HIGH + 1e-6);
  }
});

const WORLD = (SIDE - 1) * 8;

test("the flat top of a mesa stays flat", () => {
  const map = mapOf((x, z) => {
    const away = Math.hypot(x - 64, z - 64);
    return 100 + 200 * Math.min(1, Math.max(0, (46 - away) / 6));
  });
  const moves = work(map);
  const moved = (from: number, to: number) =>
    [...moves].filter((_, at) => {
      const away = Math.hypot((at % SIDE) - 64, Math.floor(at / SIDE) - 64);
      return away >= from && away < to;
    });
  // Less than two elmos.
  expect(Math.max(...moved(0, 30).map(Math.abs))).toBeLessThan(2 * 64);
  expect(Math.min(...moved(41, 46))).toBeLessThan(-10 * 64);
});

describe("with a symmetry", () => {
  const all: Symmetry[] = [
    ...SYMMETRIES.filter((one) => one !== "none"),
    ...(["line30", "ring3", "ring5"] as const),
  ];
  test.each(all)("%s weathers all sides alike", (symmetry) => {
    const copies = symmetryCopies(symmetry, WORLD, WORLD);
    const isExact = SYMMETRIES.some((one) => one === symmetry);
    const cone = hill(38, 30, 30, 200);
    const places = (x: number, z: number) =>
      [{ x: x * 8, z: z * 8 }].concat(
        copies.map((copy) => copy.at({ x: x * 8, z: z * 8 })),
      );
    // One hill on each side, one that lies over the join, and some at the edges.
    const map = mapOf((x, z) =>
      Math.round(
        100 +
          Math.max(...places(x, z).map((p) => cone(p.x / 8, p.z / 8))) +
          hill(64, 64, 25, 120)(x, z) +
          Math.max(
            ...places(x, z).map((p) => hill(0, 90, 20, 90)(p.x / 8, p.z / 8)),
          ),
      ),
    );
    const moves = work(map, { symmetry });
    expect(Math.min(...moves)).toBeLessThan(-5 * 64);
    const at = (x: number, z: number) => moves[z * SIDE + x];
    let far = 0;
    let count = 0;
    for (let z = 0; z < SIDE; z++)
      for (let x = 0; x < SIDE; x++)
        for (const { x: px, z: pz } of places(x, z).slice(1)) {
          const [u, v] = [px / 8, pz / 8];
          if (u < 0 || v < 0 || u > SIDE - 1 || v > SIDE - 1) continue;
          const [west, north] = [Math.floor(u), Math.floor(v)];
          const [east, south] = [Math.ceil(u), Math.ceil(v)];
          const [a, b] = [u - west, v - north];
          const there =
            (at(west, north) * (1 - a) + at(east, north) * a) * (1 - b) +
            (at(west, south) * (1 - a) + at(east, south) * a) * b;
          const off = Math.abs(there - at(x, z)) / 64;
          if (isExact) expect(off).toBe(0);
          far += off;
          count++;
        }
    // One that is turned by any angle lies between samples, which rounds it. The moves go past
    // 5 elmos.
    expect(far / count).toBeLessThan(0.35);
  });

  test("a hill on one side alone is weathered, and the other gets a copy", () => {
    const map = mapOf((x, z) => 100 + hill(98, 64, 28, 200)(x, z));
    const moves = work(map, { symmetry: "eastWest" });
    expect(Math.min(...moves)).toBeLessThan(-5 * 64);
    // The copy lies on level ground, where its gullies may not be as steep.
    let same = 0;
    let all = 0;
    for (let z = 0; z < SIDE; z++)
      for (let x = 0; x < 64; x++) {
        const there = moves[z * SIDE + SIDE - 1 - x];
        if (Math.abs(there) < 64) continue;
        all++;
        if (Math.sign(moves[z * SIDE + x]) === Math.sign(there)) same++;
      }
    expect(all).toBeGreaterThan(500);
    expect(same / all).toBeGreaterThan(0.95);
  });
});

describe("metal and tiles", () => {
  const made = (more: Partial<LaidMaterials> = {}): LaidMaterials => ({
    ...{ rulesOff: NO_PAINT.squares, floorIsPainted: false, patches: [] },
    ...{ landforms: NO_PAINT, paint: NO_PAINT, ...more },
  });
  /** Paint that covers the ground where `is` answers so, in elmos. */
  const painted = (
    is: (x: number, z: number) => boolean,
    material = "metal",
  ): Painted => {
    const squares = new Map<string, Uint8Array>();
    for (let row = 0; row < 2; row++)
      for (let column = 0; column < 2; column++)
        squares.set(
          `${column},${row}`,
          Uint8Array.from({ length: PLANE }, (_, at) => {
            const x = column * PAINT_SQUARE + (at % PAINT_SQUARE);
            const z = row * PAINT_SQUARE + Math.floor(at / PAINT_SQUARE);
            return is(4 * x + 2, 4 * z + 2) ? 255 : 0;
          }),
        );
    return { order: [material], squares };
  };
  const map = mapOf((x, z) => 100 + hill(64, 64, 40, 200)(x, z));
  const without = work(map);
  const on = (
    heights: Heights,
    materials: LaidMaterials,
    symmetry: Symmetry = "none",
    tiles: SquareOwners | null = null,
  ) => weather({ heights, tiles, symmetry, materials });
  /** The most that two samples beside each other move apart, in elmos, where `is` answers so
   *  for one of them alone, or for `every` two. */
  const wallAt = (
    moves: Int32Array,
    is: (x: number, z: number) => boolean,
    every = false,
  ) => {
    let most = 0;
    for (let z = 0; z < SIDE - 1; z++)
      for (let x = 0; x < SIDE - 1; x++)
        for (const [u, v] of [
          [x + 1, z],
          [x, z + 1],
        ])
          if (every || is(x, z) !== is(u, v))
            most = Math.max(
              most,
              Math.abs(moves[z * SIDE + x] - moves[v * SIDE + u]) / 64,
            );
    return most;
  };

  test("both of coilbox's own hold the land", () => {
    expect(METAL).toEqual(["metal", "metalRibs"]);
    const { moves, isHeld } = on(map, made({ cover: "metalRibs" }));
    expect(isHeld).toBe(true);
    expect(moves.some((move) => move !== 0)).toBe(false);
  });

  test("as the cover it holds all of the land", () => {
    const { moves, isHeld } = on(map, made({ cover: "metal" }));
    expect(isHeld).toBe(true);
    expect(moves.every((move) => move === 0)).toBe(true);
  });

  test("other ground on it still wears, and a map under water has no land", () => {
    const paint = painted((x) => x < 512, "grass");
    const { moves, isHeld } = on(map, made({ cover: "metal", paint }));
    expect(isHeld).toBe(false);
    expect(Math.min(...moves)).toBeLessThan(-5 * 64);
    const sea = mapOf(() => -50);
    expect(on(sea, made({ cover: "metal" })).isHeld).toBe(false);
  });

  test("by a rule for slopes it holds them, and the gentler ground wears", () => {
    const slopes = { ...RULES_ON.slopes, material: "metal" };
    const materials = made({ rules: { ...RULES_ON, slopes } });
    const { moves, isHeld } = on(map, materials);
    const share = shareOf({ ...materials, heights: map, tiles: null }, METAL);
    const isMetal = (at: number) =>
      share((at % SIDE) * 8, Math.floor(at / SIDE) * 8) >= 0.5;
    const steep = [...moves.keys()].filter(isMetal);
    expect(steep.length).toBeGreaterThan(500);
    expect(steep.filter((at) => without[at] !== 0).length).toBeGreaterThan(400);
    expect(steep.filter((at) => moves[at] !== 0)).toEqual([]);
    expect(isHeld).toBe(false);
    expect(moves.some((move) => move !== 0)).toBe(true);
  });

  test("where it is painted it holds the ground, with no wall along it", () => {
    const { moves } = on(map, made({ paint: painted((x) => x < 512) }));
    const isWest = (x: number) => x < 64;
    for (let at = 0; at < moves.length; at++)
      if (isWest(at % SIDE)) expect(moves[at]).toBe(0);
    expect(Math.min(...moves)).toBeLessThan(-10 * 64);
    expect(wallAt(without, isWest)).toBeGreaterThan(2);
    expect(wallAt(moves, isWest)).toBeLessThan(1);
    // Past the fade the other half is cut about as deep as without metal.
    const cut = (all: Int32Array) =>
      all.reduce(
        (sum, move, at) => (at % SIDE > 80 && move < 0 ? sum - move : sum),
        0,
      );
    expect(cut(moves) / cut(without)).toBeGreaterThan(0.8);
    expect(cut(moves) / cut(without)).toBeLessThan(1.2);
  });

  test("a metal path keeps its shape, and the ground beside it wears", () => {
    const path: Path = {
      ...{ id: "p", kind: "path", curved: false, mode: "none" },
      points: [
        { x: 100, z: 400, height: 0 },
        { x: 924, z: 400, height: 0 },
      ],
      ...{ amount: 0, height: 0, width: 128, side: 0, material: "metal" },
      rough: { strength: 0, size: 64, seed: 1 },
    };
    const paths = new LandformPaint({ width: WORLD, height: WORLD });
    const { moves } = on(map, made({ landforms: paths.update([path]) }));
    /** The samples of the hill that are so far from the middle of the path, in elmos. */
    const beside = (from: number, to: number) =>
      [...moves.keys()].filter((at) => {
        const away = Math.abs(Math.floor(at / SIDE) * 8 - 400);
        return away >= from && away < to && Math.abs((at % SIDE) - 64) < 40;
      });
    const own = beside(0, 60);
    expect(own.filter((at) => without[at] !== 0).length).toBeGreaterThan(500);
    expect(own.filter((at) => moves[at] !== 0)).toEqual([]);
    const least = Math.min(...beside(128, 200).map((at) => moves[at]));
    expect(least).toBeLessThan(-10 * 64);
  });

  test("a material that is not metal changes nothing", () => {
    const paint = painted((x) => x < 512, "an-own-picture");
    const materials = made({ cover: "rock", rules: RULES_ON, paint });
    expect(on(map, materials).moves).toEqual(without);
  });

  describe.each(["eastWest", "bothMirrors", "ring3"] as const)(
    "on one side alone under %s",
    (symmetry) => {
      const copies = symmetryCopies(symmetry, WORLD, WORLD);
      const places = (x: number, z: number) =>
        [{ x: x * 8, z: z * 8 }].concat(
          copies.map((copy) => copy.at({ x: x * 8, z: z * 8 })),
        );
      // As the samples have them. A sample shows the paint to the south east of it.
      const metal = {
        is: (x: number, z: number) => x >= 30 && x < 50 && z < 41,
        materials: made({
          paint: painted((x, z) => x > 240 && x < 400 && z < 328),
        }),
        tiles: null,
      };
      const tile = {
        is: (x: number, z: number) => x >= 32 && x <= 48 && z <= 32,
        materials: made(),
        tiles: squareOwners(8, 8, [{ x: 256, z: 0, sizeX: 128, sizeZ: 256 }]),
      };

      // The moves are those of the side that wears most.
      test.each([
        ["metal on the side whose moves are copied", metal, 200, 60],
        ["metal on a side that gets a copy", metal, 60, 200],
        ["a tile on the side whose moves are copied", tile, 200, 60],
        ["a tile on a side that gets a copy", tile, 60, 200],
      ])("%s", (_, { is, materials, tiles }, own, others) => {
        const cone = (high: number) => (p: { x: number; z: number }) =>
          hill(38, 30, 26, high)(p.x / 8, p.z / 8);
        const ground = mapOf((x, z) => {
          const [here, ...there] = places(x, z);
          return 100 + Math.max(cone(own)(here), ...there.map(cone(others)));
        });
        const { moves } = on(ground, materials, symmetry, tiles);
        const plain = work(ground, { symmetry });
        let held = 0;
        for (let z = 0; z < SIDE; z++)
          for (let x = 0; x < SIDE; x++) {
            if (!is(x, z)) continue;
            expect(moves[z * SIDE + x]).toBe(0);
            if (plain[z * SIDE + x] !== 0) held++;
          }
        expect(held).toBeGreaterThan(100);
        expect(moves.some((move) => move !== 0)).toBe(true);
        // Round it, and round each place that its moves are copied to.
        const isCopied = (x: number, z: number) =>
          places(x, z).some((p) => is(p.x / 8, p.z / 8));
        // The ground may step there as it does between a ridge and a gully, and no more.
        // A copy with no regard for it ends 10 elmos and more above the ground beside it.
        const most = wallAt(plain, () => true, true);
        expect(wallAt(moves, is)).toBeLessThan(most);
        expect(wallAt(moves, isCopied)).toBeLessThan(most);
      });
    },
  );
});
