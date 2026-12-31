/** Automatic features (issue #7426): what the rules make, and what a change leaves alone. */
import { describe, expect, it } from "vitest";
import { FeaturePattern } from "./featurePattern";
import { newRule, type RuleKind } from "./featureRuleEdits";
import {
  asPlaced,
  type FeatureJob,
  featuresOf,
  MOST_FEATURES,
} from "./featureRules";
import { NO_PAINT, PLANE } from "./groundPaint";
import { edgeNoise } from "./landforms";
import { box } from "./layoutRooms";
import {
  emptyMapDoc,
  type FeatureRule,
  type Landform,
  type MapFeature,
  type MapPoint,
  OWN_GROUND,
} from "./mapDoc";
import { keptBy } from "./mirrorPlaced";
import { type Heights, heightsOf } from "./playability";
import { roomGrid } from "./roomGrid";
import { heightAt, slopeDegreesAt } from "./scatter";
import { isLine, mirrored, type Symmetry } from "./symmetry";

/** The sides of the test map, 4 by 4 units. */
const SIDE = 2048;
const MAP = { width: SIDE, height: SIDE };

/** Ground from 200 below the water to 600 above. */
function land(height: (x: number, z: number) => number, side = SIDE): Heights {
  const count = side / 8 + 1;
  const words = Uint16Array.from({ length: count * count }, (_, n) => {
    const at = height((n % count) * 8, Math.floor(n / count) * 8);
    return Math.round(((at + 200) / 800) * 65535);
  });
  return heightsOf({ words, width: count, height: count }, -200, 600);
}
const FLAT = land(() => 100);
const bumps = (x: number, z: number) =>
  100 + edgeNoise(x, z, { size: 500, seed: 2 }) * 80;
/** A hill of 200 elmos in 100, which is a cliff all round. */
const hill = (at: MapPoint, x: number, z: number) => {
  const away = Math.hypot(x - at.x, z - at.z);
  return 200 * Math.min(1, Math.max(0, (260 - away) / 100));
};

/** A rule that takes every place there is, with nothing in its way. */
const every = (more: Partial<FeatureRule> = {}): FeatureRule => ({
  ...newRule(emptyMapDoc(), "trees", MAP, 7),
  ...{ id: "a", types: ["fir", "oak", "elm"], materials: [] },
  ...{ slopeFrom: 0, slopeTo: 90, density: 100, spacing: 40, groups: 0 },
  ...{ metalDistance: 0, startDistance: 0 },
  ...more,
});
const usual = (kind: RuleKind, more: Partial<FeatureRule> = {}) => ({
  ...newRule(emptyMapDoc(), kind, MAP, 7),
  ...{ id: kind, types: ["fir", "oak"], ...more },
});
interface Given extends Partial<Omit<FeatureJob, "ground">> {
  ground?: Partial<FeatureJob["ground"]>;
}
const job = (rules: FeatureRule[], heights = FLAT, more: Given = {}) =>
  ({
    ...{ rules, roads: [], metal: [], starts: [], placed: [] },
    ...{ symmetry: "none", off: NO_PAINT.squares, ...more },
    ground: {
      ...{ heights, rulesOff: NO_PAINT.squares, tiles: null, patches: [] },
      ...{ floorIsPainted: false, landforms: NO_PAINT, paint: NO_PAINT },
      ...more.ground,
    },
  }) satisfies FeatureJob;
const made = (...given: Parameters<typeof job>) =>
  featuresOf(job(...given)).features;
const one = (...given: Parameters<typeof job>) => made(...given)[0];

const keyOf = ({ name, x, z, rot }: MapFeature) => `${name} ${x} ${z} ${rot}`;
const distance = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.z - b.z);
/** The least distance between two of `all`. */
function closest(all: readonly MapPoint[]) {
  let least = Number.POSITIVE_INFINITY;
  const sorted = [...all].sort((a, b) => a.x - b.x);
  for (const [n, a] of sorted.entries())
    for (let k = n + 1; k < sorted.length; k++) {
      if (sorted[k].x - a.x >= least) break;
      least = Math.min(least, distance(a, sorted[k]));
    }
  return least;
}
/** What is in one of two lists and not in the other. */
function changed(a: readonly MapFeature[], b: readonly MapFeature[]) {
  const [ours, theirs] = [new Set(a.map(keyOf)), new Set(b.map(keyOf))];
  return [
    ...a.filter((each) => !theirs.has(keyOf(each))),
    ...b.filter((each) => !ours.has(keyOf(each))),
  ];
}

describe("what a rule makes", () => {
  it("is the same each time, on whole elmos, and another with another seed", () => {
    const first = one([usual("trees", { materials: [] })], land(bumps));
    expect(first.length).toBeGreaterThan(50);
    expect(one([usual("trees", { materials: [] })], land(bumps))).toEqual(
      first,
    );
    for (const { x, z, rot } of first)
      expect([x, z, rot].every(Number.isInteger)).toBe(true);
    const other = one(
      [usual("trees", { materials: [], seed: 8 })],
      land(bumps),
    );
    expect(changed(first, other).length).toBeGreaterThan(first.length);
  });

  it("is never nearer than the spacing, and leaves no hole with all of the density", () => {
    const all = one([every()]);
    expect(closest(all)).toBeGreaterThanOrEqual(40);
    for (let z = 0; z <= SIDE; z += 32)
      for (let x = 0; x <= SIDE; x += 32)
        expect(
          Math.min(...all.map((at) => distance(at, { x, z }))),
        ).toBeLessThan(80);
  });

  it("has as many as the density says, and keeps them when that is raised", () => {
    const [all, half, few] = [100, 50, 10].map((density) =>
      one([every({ density })]),
    );
    expect(half.length / all.length).toBeGreaterThan(0.42);
    expect(half.length / all.length).toBeLessThan(0.58);
    const there = new Set(half.map(keyOf));
    expect(few.length).toBeGreaterThan(0);
    expect(few.every((at) => there.has(keyOf(at)))).toBe(true);
  });

  it("has a share of each type, and another type takes places from the others alone", () => {
    const three = one([every()]);
    for (const type of ["fir", "oak", "elm"]) {
      const share = three.filter(({ name }) => name === type).length;
      expect(share / three.length).toBeGreaterThan(0.25);
    }
    const four = one([every({ types: ["ash", "elm", "fir", "oak"] })]);
    expect(four.length).toBe(three.length);
    for (const [n, { name }] of four.entries())
      expect(["ash", three[n].name]).toContain(name);
  });

  it("stands in groups with bare land between them", () => {
    const counts = (groups: number) => {
      const cells = new Map<string, number>();
      for (const { x, z } of one([every({ groups })])) {
        const key = `${Math.floor(x / 256)},${Math.floor(z / 256)}`;
        cells.set(key, (cells.get(key) ?? 0) + 1);
      }
      return Array.from(
        { length: 64 },
        (_, n) => cells.get(`${n % 8},${Math.floor(n / 8)}`) ?? 0,
      );
    };
    expect(Math.min(...counts(0))).toBeGreaterThan(15);
    const grouped = counts(100);
    expect(grouped.filter((count) => count === 0).length).toBeGreaterThan(5);
    expect(Math.max(...grouped)).toBeGreaterThan(15);
  });

  it("is nothing without types, density or room", () => {
    expect(one([every({ types: [] })])).toEqual([]);
    expect(one([every({ density: 0 })])).toEqual([]);
    expect(one([every({ heightFrom: 101 })])).toEqual([]);
  });

  it("is nothing at all where the engine has no room for all of it", () => {
    const apart = { avoidFeatures: false };
    const dense = every({ spacing: 8, ...apart });
    expect(featuresOf(job([every({ id: "b", ...apart }), dense]))).toEqual({
      ...{ features: [[], []], tooMany: true },
    });
    const count = one([every()]).length;
    const placed = (more: number) =>
      Array.from({ length: MOST_FEATURES - count + more }, () => ({
        ...{ x: -900, z: -900 },
      }));
    const at = (more: number) =>
      featuresOf(job([every()], FLAT, { placed: placed(more) }));
    expect(at(0).tooMany).toBe(false);
    expect(at(0).features[0]).toHaveLength(count);
    expect(at(1)).toEqual({ features: [[]], tooMany: true });
  });
});

describe("where a rule places its features", () => {
  it("is between the least and the greatest slope", () => {
    // From level in the west to 45 degrees in the east.
    const heights = land((x) => (x * x) / (2 * SIDE) - 200, 1024);
    const slopes = (more: Partial<FeatureRule>) =>
      one([every({ heightFrom: undefined, ...more })], heights).map((at) =>
        slopeDegreesAt(heights, at),
      );
    const some = slopes({ slopeFrom: 10, slopeTo: 20 });
    expect(some.length).toBeGreaterThan(20);
    expect(Math.min(...some)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...some)).toBeLessThanOrEqual(20);
    expect(Math.max(...slopes({}))).toBeGreaterThan(20);
  });

  it("is all of the level ground where the greatest slope is 0", () => {
    const all = one([every()]);
    expect(all.length).toBeGreaterThan(500);
    expect(one([every({ slopeTo: 0 })])).toEqual(all);
  });

  it("is between the least and the greatest height above the water", () => {
    const heights = land((x) => (x / SIDE) * 400 - 200);
    const found = one([every({ heightFrom: 20, heightTo: 90 })], heights).map(
      (at) => heightAt(heights, at),
    );
    expect(found.length).toBeGreaterThan(100);
    expect(Math.min(...found)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...found)).toBeLessThanOrEqual(90);
    const { heightFrom: _, ...anywhere } = every();
    const under = one([anywhere as FeatureRule], heights);
    expect(under.some((at) => heightAt(heights, at) < -150)).toBe(true);
  });

  it("is at the foot of a cliff and not on top of it", () => {
    const middle = { x: 1024, z: 1024 };
    const heights = land((x, z) => 100 + hill(middle, x, z));
    const near = { cliffDistance: 120, cliffSlope: 40 };
    const all = one([every({ slopeTo: 25, ...near })], heights);
    expect(all.length).toBeGreaterThan(20);
    for (const at of all) {
      // The hill goes up from 260 elmos to 160 from its middle.
      expect(distance(at, middle)).toBeGreaterThan(240);
      expect(distance(at, middle)).toBeLessThan(400);
    }
    const steeper = one([every({ ...near, cliffSlope: 75 })], heights);
    expect(steeper).toEqual([]);
  });

  it("is on its materials, and thins out where they do", () => {
    // Grass that goes over into nothing from west to east, in the north west square.
    const square = new Uint8Array(PLANE).map((_, n) => 255 - (n % 128) * 2);
    const paint = { order: ["grass"], squares: new Map([["0,0", square]]) };
    const on = (...materials: string[]) =>
      one([every({ materials, spacing: 16 })], FLAT, { ground: { paint } });
    const grass = on("grass");
    expect(grass.every(({ x, z }) => x <= 512 && z <= 512)).toBe(true);
    const thirds = [0, 1, 2].map(
      (n) => grass.filter(({ x }) => Math.floor(x / 171) === n).length,
    );
    expect(thirds[0]).toBeGreaterThan(thirds[1] * 1.3);
    expect(thirds[1]).toBeGreaterThan(thirds[2] * 1.3);
    const both = on("grass", OWN_GROUND);
    expect(both).toEqual(on());
    expect(on("rock")).toEqual([]);
  });

  it("is off metal spots and start positions", () => {
    const [spot, start] = [
      { x: 500, z: 500 },
      { x: 1500, z: 900 },
    ];
    const rule = every({ metalDistance: 96, startDistance: 256 });
    const all = one([rule], FLAT, { metal: [spot], starts: [start] });
    expect(Math.min(...all.map((at) => distance(at, spot)))).toBeGreaterThan(
      95,
    );
    expect(Math.min(...all.map((at) => distance(at, start)))).toBeGreaterThan(
      255,
    );
  });

  it("is not where the rules are kept off, and in part where they are in part", () => {
    const off = new Map([
      ["1,1", new Uint8Array(PLANE).fill(255)],
      ["2,1", new Uint8Array(PLANE).fill(128)],
    ]);
    const all = one([every()]);
    const kept = one([every()], FLAT, { off });
    const inside = (list: MapFeature[], column: number) =>
      list.filter(({ x, z }) => x >> 9 === column && z >> 9 === 1).length;
    expect(inside(kept, 1)).toBe(0);
    expect(inside(kept, 2)).toBeGreaterThan(inside(all, 2) * 0.3);
    expect(inside(kept, 2)).toBeLessThan(inside(all, 2) * 0.7);
    for (const { x, z } of changed(all, kept))
      expect([(x >> 9) - 1.5, z >> 9].map(Math.abs)).toEqual([0.5, 1]);
    const both = one([every()], FLAT, { off, symmetry: "eastWest" });
    expect(both.some(({ x, z }) => x >> 9 === 1 && z >> 9 === 1)).toBe(false);
  });

  it("is off ramps and paths, unless it need not be", () => {
    const base = { width: 80, side: 40 };
    const roads: Landform[] = [
      {
        ...{ ...base, id: "p", kind: "path", curved: false, mode: "none" },
        points: [200, 1000, 1800].map((x) => ({ x, z: 600, height: 0 })),
        ...{ amount: 0, height: 0, rough: { strength: 0, size: 64, seed: 1 } },
      },
      {
        ...{ ...base, id: "r", kind: "ramp", runIn: 60, runOut: 60 },
        from: { x: 400, z: 1500, height: 100 },
        to: { x: 1400, z: 1500, height: 100 },
      },
    ];
    const on = (all: MapPoint[]) =>
      all.filter(
        ({ x, z }) =>
          (x > 200 && x < 1800 && Math.abs(z - 600) < 52) ||
          (x > 400 && x < 1400 && Math.abs(z - 1500) < 52),
      );
    expect(on(one([every()], FLAT, { roads }))).toEqual([]);
    const across = one([every({ avoidRoads: false })], FLAT, { roads });
    expect(on(across).length).toBeGreaterThan(50);
    expect(across).toEqual(one([every()]));
  });
});

describe("a change of the map", () => {
  const rules = [
    usual("rocks", { spacing: 24, groups: 20 }),
    usual("trees", { spacing: 32, groups: 30, seed: 3, materials: [] }),
  ];
  const before = made(rules, land(bumps));

  it.each([
    [300, 300],
    [1700, 350],
    [1024, 1024],
    [400, 1750],
  ])("leaves all else alone when a hill is raised at %i, %i", (x, z) => {
    const raised = land((u, v) => bumps(u, v) + hill({ x, z }, u, v));
    const after = made(rules, raised);
    // The hill ends at 260, a slope cell is 16 across and rocks look 160 further. A tree can
    // be a spacing from a rock that came or went.
    const reach = 260 + 16 + 160 + 16 + 32;
    let count = 0;
    for (const [n, list] of after.entries())
      for (const at of changed(before[n], list)) {
        expect(distance(at, { x, z })).toBeLessThan(reach);
        count++;
      }
    expect(count).toBeGreaterThan(20);
  });

  it("leaves what is further than it reaches alone when something is placed", () => {
    const at = { x: 1000, z: 900 };
    const placed = made(rules, land(bumps), { placed: [at] });
    const metal = made(rules, land(bumps), { metal: [at] });
    for (const [n, { spacing }] of rules.entries()) {
      for (const gone of changed(before[n], placed[n]))
        expect(distance(gone, at)).toBeLessThan(spacing);
      for (const gone of changed(before[n], metal[n]))
        expect(distance(gone, at)).toBeLessThan(96);
    }
    expect(changed(before[1], metal[1]).length).toBeGreaterThan(0);
  });

  it("leaves what is off a stroke of paint alone", () => {
    const paint = {
      order: ["sand"],
      squares: new Map([["1,1", new Uint8Array(PLANE).fill(255)]]),
    };
    const own = [every({ materials: [OWN_GROUND] })];
    const gone = changed(one(own), one(own, FLAT, { ground: { paint } }));
    expect(gone.length).toBeGreaterThan(50);
    for (const { x, z } of gone) {
      expect(Math.floor(x / 512)).toBe(1);
      expect(Math.floor(z / 512)).toBe(1);
    }
  });

  it("moves all of it by as much when ground is added in the west and the north", () => {
    const larger = land((x, z) => bumps(x - 1024, z - 512), 4096);
    const moved = rules.map((rule) => ({
      ...rule,
      origin: { x: 1024, z: 512 },
    }));
    const after = made(moved, larger).map((list) =>
      list
        .map((at) => ({ ...at, x: at.x - 1024, z: at.z - 512 }))
        .filter(({ x, z }) => x > 200 && z > 200 && x < 1800 && z < 1800),
    );
    for (const [n, list] of after.entries()) {
      const own = before[n].filter(
        ({ x, z }) => x > 200 && z > 200 && x < 1800 && z < 1800,
      );
      expect(changed(own, list)).toEqual([]);
    }
  });
});

describe("two rules", () => {
  const trees = every({ id: "trees", spacing: 32, density: 60 });
  const rocks = every({ id: "rocks", types: ["rock"], spacing: 72, seed: 5 });
  const shrubs = every({ id: "shrubs", spacing: 24, seed: 9, density: 70 });

  it("keep the larger of their two spacings", () => {
    const [first, second] = made([{ ...trees, density: 8 }, rocks]);
    expect(second.length).toBeGreaterThan(5);
    for (const at of second)
      expect(Math.min(...first.map((o) => distance(o, at)))).toBeGreaterThan(
        71,
      );
  });

  it("have no part in each other where neither keeps away", () => {
    const over = { avoidFeatures: false };
    const alone = one([{ ...rocks, ...over }]);
    const both = made(
      [
        { ...trees, ...over },
        { ...rocks, ...over },
      ],
      FLAT,
      { placed: [alone[0]] },
    );
    expect(both[1]).toEqual(alone);
  });

  it.each([
    [0, true],
    [1, true],
    [2, true],
    [0, false],
    [1, false],
    [2, false],
  ])(
    "leave the others as they are when rule %i becomes the author's own (all keep away: %s)",
    (n, avoidFeatures) => {
      const all = [
        { ...rocks, density: 30 },
        { ...trees, avoidFeatures },
        shrubs,
      ];
      const before = made(all);
      expect(before.every((list) => list.length > 0)).toBe(true);
      const after = made(all.toSpliced(n, 1), FLAT, {
        placed: asPlaced(all[n], before[n]),
      });
      expect(after).toEqual(before.toSpliced(n, 1));
    },
  );
});

describe("a map with a symmetry", () => {
  const SYMMETRIES: Symmetry[] = [
    ...(["eastWest", "northSouth", "bothMirrors", "diagonal"] as const),
    ...(["otherDiagonal", "centre", "quarterTurn"] as const),
    ...(["line22.5", "line45", "ring3", "ring5", "ring12"] as const),
  ];

  it.each(SYMMETRIES)("has the same features on all sides with %s", (kind) => {
    const all = one([every({ spacing: 48 })], FLAT, { symmetry: kind });
    // As many as without one, but for a strip at the axis.
    const none = one([every({ spacing: 48 })]).length;
    expect(all.length / none).toBeGreaterThan(0.85);
    expect(closest(all)).toBeGreaterThanOrEqual(48);
    for (const at of all)
      for (const copy of mirrored(at, kind, SIDE, SIDE)) {
        // Within the rounding of both. One right at the edge can have its copy off the map.
        const inside = [copy.x, copy.z].every((n) => n > 2 && n < SIDE - 2);
        const isThere = all.some(
          (o) => o.name === at.name && distance(o, copy) <= 1.5,
        );
        expect(isThere || !inside).toBe(true);
      }
  });

  it.each(["ring3", "ring5", "line22.5"] as const)(
    "leaves no hole for a copy that is off the map with %s",
    (symmetry) => {
      const map = { ...MAP, symmetry };
      const world = { worldWidth: SIDE, worldHeight: SIDE };
      const isKept = keptBy(
        isLine(symmetry)
          ? { ...world, symmetry, side: 0 }
          : { ...world, symmetry, slice: 0 },
      );
      const isOn = ({ x, z }: MapPoint) =>
        x >= 0 && z >= 0 && x <= SIDE && z <= SIDE;
      const rule = every({ spacing: 48 });
      const all = one([rule], FLAT, { symmetry });
      const pattern = new FeaturePattern(rule, map);
      let looked = 0;
      for (let row = pattern.rows[0]; row < pattern.rows[1]; row += 1)
        for (let c = pattern.columns[0]; c < pattern.columns[1]; c += 1) {
          const at = pattern.placeOf(c, row);
          const places = [at, ...mirrored(at, symmetry, SIDE, SIDE)].filter(
            isOn,
          );
          if (!isKept(at) || places.length === 0) continue;
          // Its own copies can be what is too near.
          if (places.length > 1 && closest(places) < 50) continue;
          looked += 1;
          expect(
            places.some((one) => all.some((o) => distance(o, one) < 51)),
          ).toBe(true);
        }
      expect(looked).toBeGreaterThan(500);
    },
  );

  it("has none where the land under one of its copies is not right", () => {
    const heights = land((x, z) => (x > 1024 && z < 1024 ? -50 : 100));
    const all = one([every()], heights, { symmetry: "eastWest" });
    expect(all.length).toBeGreaterThan(100);
    // One on the axis has no copy.
    expect(all.every(({ x, z }) => z > 1000 || x === 1024)).toBe(true);
  });

  it("keeps the side that the pattern is counted from", () => {
    const at = { x: 1024, z: 0 };
    const alone = one([every({ origin: at })]);
    const both = one([every({ origin: at })], FLAT, { symmetry: "eastWest" });
    const east = ({ x }: MapPoint) => x > 1100;
    expect(changed(alone.filter(east), both.filter(east))).toEqual([]);
  });
});

it("answers the same for a place whatever was asked before", () => {
  const cells = Array.from({ length: 900 }, (_, n) => [n % 30, (n / 30) | 0]);
  const ask = (order: number[][], symmetry: Symmetry) => {
    const pattern = new FeaturePattern(every({ spacing: 30 }), {
      ...{ width: 512, height: 512, symmetry },
    });
    return new Map(order.map(([c, r]) => [`${c},${r}`, pattern.has(c, r)]));
  };
  for (const symmetry of ["none", "bothMirrors", "ring3"] as const) {
    const forward = ask(cells, symmetry);
    for (const [key, has] of ask(cells.toReversed(), symmetry))
      expect(has).toBe(forward.get(key));
  }
});

describe("the rooms of a map", () => {
  const shapes = [box("a", [8, 8, 20, 20], { border: 64 })];
  const grid = roomGrid({ shapes }, MAP);

  it("have nothing in them, nor beside their walls", () => {
    const all = one([every()]);
    // The solid round the room starts at 7 squares, and what a piece needs 48 before that.
    const isNear = ({ x, z }: MapPoint) =>
      [x, z].every((v) => v > 448 - 33 && v < 1344 + 33);
    expect(all.some(isNear)).toBe(true);
    const kept = one([every()], FLAT, { rooms: { ...grid, count: 0 } });
    expect(kept.filter(isNear)).toEqual([]);
    const isFar = ({ x, z }: MapPoint) => x > 1450 || z > 1450;
    expect(kept.filter(isFar)).toEqual(all.filter(isFar));
  });

  it("count for the features that the engine has room for", () => {
    const all = one([every()], FLAT, { rooms: { ...grid, count: 0 } }).length;
    const tooMany = (count: number) =>
      featuresOf(job([every()], FLAT, { rooms: { ...grid, count } })).tooMany;
    expect(tooMany(MOST_FEATURES - all)).toBe(false);
    expect(tooMany(MOST_FEATURES - all + 1)).toBe(true);
  });
});
