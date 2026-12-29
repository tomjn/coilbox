import { describe, expect, it } from "vitest";
import type { BuildingSpec, Heights, MoveClassSpec } from "./playability";
import {
  behind,
  type CompareJob,
  compareStarts,
  type Figure,
  gameMeasures,
  wayLengths,
} from "./startComparison";

type Point = { x: number; z: number };

/** Squares across the test map, 128 cells of 16 elmos. */
const SQUARES = 256;
const SIZE = SQUARES * 8;

/** A map with corner heights from `at`, in elmos, over -500 to 500. */
function heights(at: (x: number, z: number) => number): Heights {
  const side = SQUARES + 1;
  const words = new Uint16Array(side * side);
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++)
      words[z * side + x] = Math.round(((at(x, z) + 500) / 1000) * 65536);
  return { words, width: side, height: side, minHeight: -500, maxHeight: 500 };
}

const unit = (
  kind: "tank" | "kbot",
  maxSlope: number,
  name: string = kind,
): MoveClassSpec => ({ name, kind, footprint: 2, maxSlope, depth: 20 });

const building: BuildingSpec = {
  name: "lab",
  defs: 1,
  footprintX: 4,
  footprintZ: 6,
  maxSlope: 10,
  minWaterDepth: -10e6,
  maxWaterDepth: 0,
};

const job = (over: Partial<CompareJob>): CompareJob => ({
  heights: heights(() => 10),
  starts: [],
  sides: (over.starts ?? []).map(() => null),
  walker: unit("kbot", 30),
  tank: unit("tank", 15),
  kbot: unit("kbot", 30),
  building,
  buildRadius: 300,
  spots: [],
  extractorRadius: 90,
  ...over,
});

const FIGURES: Figure[] = ["metal", "building", "tank", "kbot", "land"];

/** Which starts are marked for which figures. */
const marks = (starts: ReturnType<typeof compareStarts>["starts"]) =>
  starts.flatMap((_, i) =>
    FIGURES.filter((f) => behind(starts, i, f) !== null).map(
      (f) => `${i} ${f}`,
    ),
  );

/** Rough ground with hills, cliffs and water, the same in every run. */
const rough = (x: number, z: number) =>
  40 * Math.sin(x / 9 + z / 23) +
  30 * Math.sin(z / 7 - x / 31) +
  15 * Math.sin((x * z) / 900) +
  20;

type Turn = (x: number, z: number, size: number) => [number, number];
const KINDS: Record<string, Turn[]> = {
  "left to right": [(x, z, s) => [s - x, z]],
  "top to bottom": [(x, z, s) => [x, s - z]],
  "both ways": [
    (x, z, s) => [s - x, z],
    (x, z, s) => [x, s - z],
    (x, z, s) => [s - x, s - z],
  ],
  "a half turn": [(x, z, s) => [s - x, s - z]],
  "a quarter turn": [
    (x, z, s) => [s - z, x],
    (x, z, s) => [s - x, s - z],
    (x, z, s) => [z, s - x],
  ],
  "a diagonal": [(x, z) => [z, x]],
};

/** A point and its images. */
const copies = (p: Point, turns: Turn[]): Point[] => [
  p,
  ...turns.map((turn) => {
    const [x, z] = turn(p.x, p.z, SIZE);
    return { x, z };
  }),
];

/** Rough ground made symmetric: a corner has the height of the first of its images. */
const symmetric = (turns: Turn[]) =>
  heights((x, z) => {
    const [first] = [[x, z], ...turns.map((turn) => turn(x, z, SQUARES))].sort(
      (a, b) => a[1] - b[1] || a[0] - b[0],
    );
    return rough(first[0], first[1]);
  });

describe("the way over the ground", () => {
  it("goes round what is in the way, in steps of a cell", () => {
    // A wall across cells of row 1, with a gap at the east end.
    const pass = new Uint8Array([1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1]);
    const length = wayLengths({ x: 8, z: 8 }, pass, 4, 3);
    // Two steps east, one across the corner, one across again, two west.
    expect(length[8]).toBe(2 * 70 + 2 * 99 + 2 * 70);
    expect(length[0]).toBe(0);
    expect(length[4]).toBe(0x7fffffff);
  });

  it("is as long one way as the other", () => {
    const pass = new Uint8Array(400).map((_, i) =>
      i % 20 === 6 && i !== 66 ? 0 : i % 20 === 13 && i !== 313 ? 0 : 1,
    );
    pass[0] = 1;
    pass[399] = 1;
    const there = wayLengths({ x: 8, z: 8 }, pass, 20, 20);
    const back = wayLengths({ x: 312, z: 312 }, pass, 20, 20);
    expect(there[399]).toBeLessThan(0x7fffffff);
    expect(there[399]).toBe(back[0]);
  });

  it("starts in both cells from a point on the line between them", () => {
    const length = wayLengths({ x: 32, z: 8 }, new Uint8Array(4).fill(1), 4, 1);
    expect([...length]).toEqual([105, 35, 35, 105]);
  });
});

describe("starts of a symmetric map", () => {
  // One start on a cell's edge, where a cell and its image are easily mixed up, and
  // one that is not.
  it.each(Object.entries(KINDS))("are equal, %s", (_, turns) => {
    for (const from of [
      { x: 400, z: 304 },
      { x: 411, z: 297 },
    ]) {
      const { starts } = compareStarts(
        job({
          heights: symmetric(turns),
          starts: copies(from, turns),
          spots: [
            { x: 500, z: 330 },
            { x: 203, z: 611 },
            { x: 1000, z: 412 },
          ]
            .flatMap((p) => copies(p, turns))
            .map((p) => ({ ...p, metal: 2 })),
        }),
      );
      expect(starts[0].land).toBeGreaterThan(0.05);
      expect(starts[0].metal).toBeGreaterThan(0);
      expect(typeof starts[0].kbot).toBe("number");
      for (const start of starts) {
        expect(start.metal).toBe(starts[0].metal);
        expect(start.tank).toEqual(starts[0].tank);
        expect(start.kbot).toEqual(starts[0].kbot);
      }
      expect(marks(starts)).toEqual([]);
    }
  });

  it("are the same whichever comes first in the list", () => {
    const starts = copies({ x: 400, z: 300 }, KINDS["a quarter turn"]);
    const map = { heights: symmetric(KINDS["a quarter turn"]) };
    const one = compareStarts(job({ ...map, starts }));
    const other = compareStarts(job({ ...map, starts: [...starts].reverse() }));
    expect([...other.starts].reverse()).toEqual(one.starts);
    expect(other.owner.map((o) => (o < 0 ? o : 3 - o))).toEqual(one.owner);
  });

  it("share the ground in the middle, which is neither's", () => {
    const { owner, cellsX, starts } = compareStarts(
      job({
        starts: [
          { x: 200, z: SIZE / 2 },
          { x: SIZE - 200, z: SIZE / 2 },
        ],
      }),
    );
    const row = 64 * cellsX;
    expect(owner[row + 10]).toBe(0);
    expect(owner[row + cellsX - 11]).toBe(1);
    expect(starts[0].land).toBe(starts[1].land);
    expect(owner.filter((o) => o === 0)).toHaveLength(
      owner.filter((o) => o === 1).length,
    );
  });
});

describe("a map with one start worse off", () => {
  const starts = [
    { x: 304, z: 1024 },
    { x: SIZE - 304, z: 1024 },
  ];
  const spots = [
    { x: 400, z: 900, metal: 2 },
    { x: 400, z: 1200, metal: 2 },
    { x: SIZE - 400, z: 900, metal: 2 },
    { x: SIZE - 400, z: 1200, metal: 2 },
  ];

  it("marks nobody before the change", () => {
    expect(marks(compareStarts(job({ starts, spots })).starts)).toEqual([]);
  });

  it("marks the start that lost a metal spot, for metal alone", () => {
    const moved = spots.map((s, i) => (i === 0 ? { ...s, x: 1500 } : s));
    const result = compareStarts(job({ starts, spots: moved })).starts;
    expect(marks(result)).toEqual(["0 metal"]);
    expect(result.map((s) => s.metal)).toEqual([2, 6]);
    expect(result.map((s) => s.spots)).toEqual([[1], [0, 2, 3]]);
    expect(behind(result, 0, "metal")).toBe(4);
  });

  it("marks the start with a hill in its base, for its ground to build on", () => {
    // 24 squares up over 80 elmos: steep to build on, and a unit walks over it.
    const hill = heights((x, z) => {
      const away = Math.hypot(x - (SIZE - 304) / 8, z - 118);
      return 10 + Math.max(0, 40 - away * 2.2);
    });
    const result = compareStarts(job({ heights: hill, starts, spots })).starts;
    expect(marks(result)).toEqual(["1 building"]);
    expect(behind(result, 1, "building")).toBeGreaterThan(0.1);
  });

  it("counts ground past the edge of the map as ground a start does not have", () => {
    const result = compareStarts(
      job({ starts: [{ x: 60, z: 1024 }, starts[1]] }),
    ).starts;
    expect(behind(result, 0, "building")).toBeGreaterThan(0.2);
  });
});

describe("the way to the enemy", () => {
  /** A cliff along x = 1024, that a tank cannot climb and a kbot can, with an
   *  easy way up at the north end. */
  const cliff = heights((x, z) => {
    const rise = Math.min(1, Math.max(0, (x - 120) / 16)) * 80;
    return rise * Math.min(1, Math.max(0, (z - 20) / 60));
  });

  it("says which start has the longer way for tanks", () => {
    // Two enemies on one side, one beside the easy way and one far from it.
    const result = compareStarts(
      job({
        heights: cliff,
        starts: [
          { x: 600, z: 200 },
          { x: 1500, z: 200 },
          { x: 1500, z: 1800 },
        ],
        sides: [0, 1, 1],
        tank: unit("tank", 15),
        kbot: unit("kbot", 40),
      }),
    ).starts;
    expect(marks(result)).toContain("2 tank");
    expect(marks(result)).not.toContain("1 tank");
    expect(result[2].tank as number).toBeGreaterThan(result[2].kbot as number);
  });

  it("does not count an ally as an enemy", () => {
    const starts = [
      { x: 200, z: 200 },
      { x: 200, z: 520 },
      { x: 1800, z: 200 },
    ];
    const free = compareStarts(job({ starts })).starts;
    const allied = compareStarts(job({ starts, sides: [0, 0, 1] })).starts;
    expect(free[0].kbot).toBe(320);
    expect(allied[0].kbot).toBe(1600);
    expect(
      compareStarts(job({ starts, sides: [0, 0, 0] })).starts[0].kbot,
    ).toBe("noEnemy");
    // One in no box is an enemy to all.
    expect(
      compareStarts(job({ starts, sides: [0, null, 0] })).starts.map(
        (s) => s.kbot,
      )[0],
    ).toBe(320);
  });

  it("says that there is none, and marks a start that alone has none", () => {
    // A wall round the third start.
    const walled = heights((x, z) => {
      const away = Math.max(Math.abs(x - 128), Math.abs(z - 220));
      return away > 18 && away < 24 ? 300 : 10;
    });
    const starts = [
      { x: 304, z: 400 },
      { x: SIZE - 304, z: 400 },
      { x: 1024, z: 1760 },
    ];
    const result = compareStarts(job({ heights: walled, starts })).starts;
    // The two are 1440 elmos apart, and the way goes by the middles of the cells.
    expect(result[0].tank as number).toBeCloseTo(1440, -2);
    expect(result.map((s) => s.tank)).toEqual([
      result[0].tank,
      result[0].tank,
      "blocked",
    ]);
    expect(behind(result, 2, "tank")).toBe("blocked");
    expect(behind(result, 0, "tank")).toBeNull();
    const apart = compareStarts(
      job({ heights: walled, starts: [starts[0], starts[2]] }),
    ).starts;
    expect(apart.map((s) => s.tank)).toEqual(["blocked", "blocked"]);
    expect(behind(apart, 0, "tank")).toBeNull();
  });
});

describe("a metal spot", () => {
  it("is taken from the ground beside it when its middle is too steep", () => {
    const starts = [
      { x: 304, z: 1024 },
      { x: SIZE - 304, z: 1024 },
    ];
    // A pillar of one corner.
    const pillar = heights((x, z) => (x === 60 && z === 100 ? 200 : 10));
    const spots = [{ x: 480, z: 800, metal: 1 }];
    const at = (extractorRadius: number) =>
      compareStarts(job({ heights: pillar, starts, spots, extractorRadius }))
        .starts[0].spots;
    expect(at(90)).toEqual([0]);
    // An extractor beside it does not reach the middle.
    expect(at(8)).toEqual([]);
  });
});

describe("what a game measures with", () => {
  const classes = [
    unit("tank", 15, "HEAVY"),
    unit("tank", 20, "LIGHT2"),
    unit("tank", 20, "LIGHT3"),
    unit("kbot", 30, "UNUSED"),
  ];
  const units = {
    a: { movementclass: "Heavy" },
    b: { movementclass: "heavy" },
    c: { movementclass: "light3" },
    d: { movementclass: "light3" },
    e: { movementclass: "light2" },
    lab: { footprintx: 4, footprintz: 5 },
    boat: { footprintx: 40, footprintz: 40, floater: true },
    plane: { footprintx: 40, footprintz: 40, canfly: true },
  };

  it("takes the limits that most units of a kind have", () => {
    const { tank, kbot, walker } = gameMeasures(units, classes);
    expect(tank?.maxSlope).toBe(20);
    expect(kbot).toBeNull();
    expect(walker).toBe(tank);
  });

  it("takes a circle with room for one of each building on land", () => {
    const { buildRadius } = gameMeasures(units, classes);
    expect(Math.PI * buildRadius ** 2).toBeCloseTo(4 * 5 * 256, 6);
  });
});
