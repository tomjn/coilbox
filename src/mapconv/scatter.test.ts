import { describe, expect, it } from "vitest";
import type { MapFeature, MapPoint } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { type Heights, heightsOf } from "./playability";
import {
  heightAt,
  needsHeights,
  type ScatterGround,
  type ScatterSettings,
  scatterStroke,
  slopeDegreesAt,
} from "./scatter";

const WORLD = 1024;
/** Heightmap corners across the map. */
const CORNERS = WORLD / 8 + 1;

const settings = (change: Partial<ScatterSettings> = {}): ScatterSettings => ({
  types: ["pine", "oak"],
  radius: 300,
  spacing: 40,
  maxSlope: null,
  keepDry: false,
  metalDistance: 0,
  startDistance: 0,
  ...change,
});

const ground = (change: Partial<ScatterGround> = {}): ScatterGround => ({
  heights: null,
  metal: [],
  starts: [],
  ...change,
});

const mirror = (change: Partial<MirrorRule> = {}): MirrorRule => ({
  symmetry: "none",
  worldWidth: WORLD,
  worldHeight: WORLD,
  on: true,
  ...change,
});

/** Heights in elmos from a function of the position. The range is -1000..1000,
 *  so a word is 1/32768 of 1000 elmos out at most. */
function heights(of: (x: number, z: number) => number): Heights {
  const words = new Uint16Array(CORNERS * CORNERS);
  for (let row = 0; row < CORNERS; row++) {
    for (let col = 0; col < CORNERS; col++) {
      words[row * CORNERS + col] = Math.round(
        ((of(col * 8, row * 8) + 1000) / 2000) * 65536,
      );
    }
  }
  return heightsOf({ words, width: CORNERS, height: CORNERS }, -1000, 1000);
}

/** Drag the brush along `path` and answer what was placed. */
function scatter(
  path: MapPoint[],
  opts: {
    seed?: number;
    features?: MapFeature[];
    settings?: Partial<ScatterSettings>;
    ground?: Partial<ScatterGround>;
    mirror?: Partial<MirrorRule>;
  } = {},
): MapFeature[] {
  const stroke = scatterStroke(opts.features ?? [], {
    seed: opts.seed ?? 1,
    erase: false,
    settings: settings(opts.settings),
    ground: ground(opts.ground),
    mirror: mirror(opts.mirror),
  });
  for (const at of path) stroke.to(at);
  return stroke.added;
}

const MIDDLE = [{ x: 512, z: 512 }];
const ACROSS = [
  { x: 100, z: 512 },
  { x: 900, z: 512 },
];

const distance = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** The least distance between any two of them. */
function closest(points: MapPoint[]): number {
  let least = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      least = Math.min(least, distance(points[i], points[j]));
    }
  }
  return least;
}

describe("filling under the brush", () => {
  it("fills the circle, on whole elmos, with the chosen types", () => {
    const placed = scatter(MIDDLE);
    // A circle of radius 300 holds about 100 features 40 elmos apart at the
    // loosest random packing this asks for.
    expect(placed.length).toBeGreaterThan(100);
    for (const f of placed) {
      expect(distance(f, MIDDLE[0])).toBeLessThanOrEqual(300);
      expect(Number.isInteger(f.x)).toBe(true);
      expect(Number.isInteger(f.z)).toBe(true);
      expect(f.rot).toBeGreaterThanOrEqual(0);
      expect(f.rot).toBeLessThan(360);
    }
    expect(new Set(placed.map((f) => f.name))).toEqual(
      new Set(["pine", "oak"]),
    );
    expect(new Set(placed.map((f) => f.rot)).size).toBeGreaterThan(50);
  });

  it("sweeps the whole of a drag, however far the pointer jumps", () => {
    const placed = scatter(ACROSS, { settings: { radius: 60 } });
    for (let x = 100; x <= 900; x += 100) {
      expect(placed.some((f) => distance(f, { x, z: 512 }) < 60)).toBe(true);
    }
  });

  it("puts no two closer than the spacing, through a drag over itself", () => {
    const placed = scatter([...ACROSS, { x: 100, z: 560 }, { x: 900, z: 470 }]);
    expect(closest(placed)).toBeGreaterThanOrEqual(40);
  });

  it("keeps the spacing from the features already placed, of any type", () => {
    const there = [{ name: "rock", x: 512, z: 512, rot: 0 }];
    const placed = scatter(MIDDLE, { features: there });
    expect(closest([...there, ...placed])).toBeGreaterThanOrEqual(40);
  });

  it("stays on the map", () => {
    const placed = scatter([{ x: 0, z: WORLD }]);
    expect(placed.length).toBeGreaterThan(0);
    for (const f of placed) {
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(f.z).toBeLessThanOrEqual(WORLD);
    }
  });

  it("places nothing with no type chosen", () => {
    expect(scatter(MIDDLE, { settings: { types: [] } })).toEqual([]);
  });

  it("gives the same features for the same seed, and others for another", () => {
    expect(scatter(ACROSS, { seed: 7 })).toEqual(scatter(ACROSS, { seed: 7 }));
    expect(scatter(ACROSS, { seed: 7 })).not.toEqual(
      scatter(ACROSS, { seed: 8 }),
    );
  });
});

describe("one seed", () => {
  it("scatters the same features from one version to the next", () => {
    const placed = scatter(MIDDLE, { seed: 7, settings: { radius: 70 } });
    expect(
      placed.map((f) => `${f.name} ${f.x} ${f.z} ${f.rot}`),
    ).toMatchInlineSnapshot(`
      [
        "pine 507 533 62",
        "pine 547 521 31",
        "pine 491 485 328",
        "pine 527 462 246",
        "oak 507 581 235",
        "oak 468 559 200",
        "pine 572 481 339",
        "pine 452 518 24",
      ]
    `);
  });
});

describe("ground left bare", () => {
  it("is what is steeper than the max slope", () => {
    // Flat in the west, 45 degrees east of the middle.
    const hill = heights((x) => Math.max(0, x - 512));
    expect(slopeDegreesAt(hill, { x: 800, z: 512 })).toBeCloseTo(45, 0);
    const placed = scatter(MIDDLE, {
      settings: { maxSlope: 30 },
      ground: { heights: hill },
    });
    expect(placed.length).toBeGreaterThan(0);
    for (const f of placed) {
      expect(slopeDegreesAt(hill, f)).toBeLessThanOrEqual(30);
      expect(f.x).toBeLessThan(528);
    }
    // A limit over the slope takes the hill too.
    const all = scatter(MIDDLE, {
      settings: { maxSlope: 50 },
      ground: { heights: hill },
    });
    expect(all.some((f) => f.x > 700)).toBe(true);
  });

  it("is what is below height 0, with Keep out of water on", () => {
    const shore = heights((x) => (x - 512) / 4);
    const placed = scatter(MIDDLE, {
      settings: { keepDry: true },
      ground: { heights: shore },
    });
    expect(placed.length).toBeGreaterThan(0);
    for (const f of placed) {
      expect(heightAt(shore, f)).toBeGreaterThanOrEqual(0);
    }
    const wet = scatter(MIDDLE, { ground: { heights: shore } });
    expect(wet.some((f) => heightAt(shore, f) < 0)).toBe(true);
  });

  it("is what is near a metal spot or a start position", () => {
    const metal = [{ x: 400, z: 512 }];
    const starts = [{ x: 650, z: 512 }];
    const placed = scatter(MIDDLE, {
      settings: { metalDistance: 90, startDistance: 140 },
      ground: { metal, starts },
    });
    expect(placed.length).toBeGreaterThan(0);
    for (const f of placed) {
      expect(distance(f, metal[0])).toBeGreaterThanOrEqual(90);
      expect(distance(f, starts[0])).toBeGreaterThanOrEqual(140);
    }
  });

  it("says when the rules cannot be kept without the heights", () => {
    expect(needsHeights(settings())).toBe(false);
    expect(needsHeights(settings({ maxSlope: 30 }))).toBe(true);
    expect(needsHeights(settings({ keepDry: true }))).toBe(true);
  });
});

describe("with the mirror on", () => {
  const eastWest = { symmetry: "eastWest" as const };
  const at = (f: MapFeature) => `${f.name} ${f.x} ${f.z} ${f.rot}`;

  it("copies every feature to the other side", () => {
    const placed = scatter([{ x: 250, z: 512 }], {
      settings: { radius: 150 },
      mirror: eastWest,
    });
    const west = placed.filter((f) => f.x < 512);
    const east = placed.filter((f) => f.x > 512);
    expect(west.length).toBeGreaterThan(10);
    expect(east.map(at).sort()).toEqual(
      west
        .map((f) => at({ ...f, x: WORLD - f.x, rot: (360 - f.rot) % 360 }))
        .sort(),
    );
    expect(west.length + east.length).toBe(placed.length);
  });

  it("keeps the spacing across the axis", () => {
    const placed = scatter(MIDDLE, { mirror: eastWest });
    expect(closest(placed)).toBeGreaterThanOrEqual(40);
  });

  it("leaves a place out when its copy breaks a rule", () => {
    const sea = heights((x) => (x > 512 ? -50 : 50));
    expect(
      scatter([{ x: 200, z: 512 }], {
        settings: { radius: 100, keepDry: true },
        ground: { heights: sea },
        mirror: eastWest,
      }),
    ).toEqual([]);
  });

  it("makes no copies with the switch off", () => {
    const placed = scatter([{ x: 200, z: 512 }], {
      settings: { radius: 100 },
      mirror: { ...eastWest, on: false },
    });
    expect(placed.every((f) => f.x < 512)).toBe(true);
  });
});

describe("removing with the brush", () => {
  const tree = (name: string, x: number, z: number): MapFeature => ({
    name,
    x,
    z,
    rot: 0,
  });
  const features = [
    tree("pine", 500, 500),
    tree("Oak", 520, 520),
    tree("rock", 510, 510),
    tree("pine", 900, 900),
    tree("pine", 524, 500),
  ];

  function erase(change: Partial<MirrorRule> = {}, list = features) {
    const stroke = scatterStroke(list, {
      seed: 1,
      erase: true,
      settings: settings({ radius: 50 }),
      ground: ground(),
      mirror: mirror(change),
    });
    stroke.to({ x: 500, z: 510 });
    return stroke;
  }

  it("takes only the chosen types under the brush", () => {
    expect(erase().apply(features)).toEqual([features[2], features[3]]);
  });

  it("takes the copies of what it takes", () => {
    const list = [
      tree("pine", 500, 500),
      tree("pine", 524, 500),
      tree("rock", 524, 500),
      tree("pine", 100, 100),
    ];
    const stroke = scatterStroke(list, {
      seed: 1,
      erase: true,
      settings: settings({ radius: 10, types: ["pine"] }),
      ground: ground(),
      mirror: mirror({ symmetry: "eastWest" }),
    });
    stroke.to({ x: 500, z: 500 });
    expect(stroke.apply(list)).toEqual([list[2], list[3]]);
  });

  it("answers the same list when there was nothing to take", () => {
    const list = [tree("rock", 500, 510)];
    expect(erase({}, list).apply(list)).toBe(list);
  });
});
