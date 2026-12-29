import { beforeAll, describe, expect, test } from "vitest";
import { symmetryCopies } from "./placedCopies";
import {
  type Heights,
  heightsOf,
  maxSlopeValue,
  slopeMap,
} from "./playability";
import { layChanges } from "./strokeHeights";
import { SYMMETRIES, type Symmetry } from "./symmetry";
import { squareOwners } from "./tileGround";
import { weathered } from "./weather";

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
