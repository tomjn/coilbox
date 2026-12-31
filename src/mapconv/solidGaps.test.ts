import { afterEach, describe, expect, it, vi } from "vitest";
import type { Hall, MapPoint, Room, RoomShape } from "./mapDoc";
import { randomFrom } from "./randomRooms";
import {
  type Chain,
  DROP,
  edgeKind,
  FLOOR,
  LAND,
  type RoomGrid,
  type Run,
  roomGrid,
  roomRuns,
  SOLID,
  sharpCorners,
  stateAt,
} from "./roomGrid";
import { isSound, SQUARE, STEP } from "./roomShapes";

// The grid as it is before the gaps are filled, to compare with.
const m = vi.hoisted(() => ({ off: false }));
vi.mock("./solidGaps", async (original) => {
  const real = await original<typeof import("./solidGaps")>();
  return {
    fillSolidGaps: (grid: Parameters<typeof real.fillSolidGaps>[0]) =>
      m.off ? 0 : real.fillSolidGaps(grid),
  };
});
afterEach(() => {
  m.off = false;
});

const ACROSS = 40;
const SIZE = { width: ACROSS * SQUARE, height: ACROSS * SQUARE };

const box = (
  id: string,
  [x, z, x1, z1]: number[],
  over: Partial<Room> & { cuts?: number } = {},
): Room => {
  const { cuts = 0, ...rest } = over;
  return {
    ...{ id, kind: "room", is: "floor", border: SQUARE },
    corners: [
      [x, z],
      [x1, z],
      [x1, z1],
      [x, z1],
    ].map(([i, j], n) => ({
      ...{ id: `c${n + 1}`, x: i * SQUARE, z: j * SQUARE },
      ...(cuts > 0 && { cut: cuts * SQUARE }),
    })),
    ...rest,
  };
};
const solid = (id: string, at: number[], cuts = 0) =>
  box(id, at, { is: "solid", border: undefined, cuts });
const hall = (id: string, points: number[][], border: number): Hall => ({
  ...{ id, kind: "hall", is: "floor", width: 128, border },
  points: points.map(([x, z], n) => ({
    ...{ id: `c${n + 1}`, x: x * SQUARE, z: z * SQUARE },
  })),
});
const DROP_ALL = box("drop", [0, 0, ACROSS, ACROSS], {
  ...{ is: "drop", border: undefined },
});

const lay = (shapes: RoomShape[]) => roomGrid({ shapes }, SIZE);
const untidy = (shapes: RoomShape[]) => {
  m.off = true;
  const grid = lay(shapes);
  m.off = false;
  return grid;
};
const chainsOf = (grid: RoomGrid, shapes: RoomShape[]) =>
  roomRuns(grid, { shapes });
const at = (grid: RoomGrid, x: number, z: number) =>
  stateAt(grid, { x: x * SQUARE, z: z * SQUARE });
/** How many quarters became solid. */
const filledIn = (shapes: RoomShape[]) => {
  const [before, after] = [untidy(shapes), lay(shapes)];
  return Array.from(after.state.keys()).filter(
    (n) => before.state[n] !== after.state[n],
  ).length;
};

/** The edges of the floors, step by step. */
const floorEdges = (chains: Chain[]) =>
  chains
    .flatMap(({ runs }) => runs)
    .filter(({ inner }) => inner === FLOOR)
    .flatMap(({ from, to, steps, outer }) =>
      Array.from({ length: steps }, (_, n) =>
        [
          ...[from.x + ((to.x - from.x) * n) / steps],
          ...[from.z + ((to.z - from.z) * n) / steps, outer],
        ].join(" "),
      ),
    )
    .toSorted();

/** Runs of the outside of solid that are too short for the corners at their ends. A corner takes
 *  half a square of a straight run, and a whole step of a slanted one. */
const shortRuns = (chains: Chain[]) =>
  chains.flatMap(({ closed, runs }) =>
    runs.filter((run: Run, n) => {
      if (edgeKind(run) !== "hull") return false;
      const corners = [n > 0, n < runs.length - 1].filter(
        (is) => is || closed,
      ).length;
      return run.steps < corners;
    }),
  );

function check(shapes: RoomShape[]) {
  const [before, after] = [untidy(shapes), lay(shapes)];
  for (const [n, state] of before.state.entries()) {
    if (after.state[n] === state) continue;
    expect([DROP, LAND]).toContain(state);
    expect(after.state[n]).toBe(SOLID);
  }
  expect(after.roofed).toEqual(before.roofed);
  const [was, is] = [before, after].map((grid) => chainsOf(grid, shapes));
  expect(floorEdges(is)).toEqual(floorEdges(was));
  expect(sharpCorners(is)).toEqual([]);
  expect(shortRuns(is)).toEqual([]);
  return { faults: sharpCorners(was).length + shortRuns(was).length };
}

/** Six rooms over a drop and a hall from each to the next, as they come. */
function randomBase(seed: number, borders: [number, number]): RoomShape[] {
  const random = randomFrom(seed);
  const whole = (low: number, high: number) =>
    low + Math.floor(random() * (high - low + 1));
  const shapes: RoomShape[] = [DROP_ALL];
  const middles: number[][] = [];
  for (let n = 0; n < 6; n++) {
    const [x, z, w, h] = [
      ...[whole(4, 26), whole(4, 26), whole(4, 9), whole(4, 9)],
    ];
    const cuts = Math.min(whole(0, 3), Math.floor(Math.min(w, h) / 2) - 1);
    shapes.push(
      box(`r${n}`, [x, z, x + w, z + h], { cuts, border: borders[0] }),
    );
    middles.push([x + (w >> 1), z + (h >> 1)]);
  }
  for (let n = 1; n < 6; n++) {
    const [a, b] = [middles[n - 1], middles[n]];
    const [x, z] = [b[0] - a[0], b[1] - a[1]];
    const slant = Math.min(Math.abs(x), Math.abs(z));
    const bend = [a[0] + Math.sign(x) * slant, a[1] + Math.sign(z) * slant];
    const points = [a, bend, b].filter(
      (one, k, all) => k === 0 || String(one) !== String(all[k - 1]),
    );
    const made = hall(`h${n}`, points, borders[1]);
    if (isSound(made)) shapes.push(made);
  }
  return shapes;
}

describe("a base of rooms and halls over a drop", () => {
  it.each([
    [64, 64],
    [128, 64],
    [128, 128],
  ])(
    "has no corner that is too sharp, with walls of %i and halls of %i",
    (...borders) => {
      let faults = 0;
      for (let seed = 1; seed <= 120; seed++)
        faults += check(randomBase(seed, borders)).faults;
      // The rule has something to do.
      expect(faults).toBeGreaterThan(50);
    },
  );

  it("has none where a hall joins two rooms with cut corners", () => {
    for (const [ours, theirs] of [
      [64, 64],
      [128, 64],
      [128, 128],
      [64, 128],
    ])
      for (const cuts of [0, 1, 2, 3])
        for (const z of [15, 16, 17, 18, 19, 21])
          for (const gap of [2, 3, 4, 5, 6, 8])
            check([
              DROP_ALL,
              box("a", [4, 14, 12, 24], { cuts, border: ours }),
              box("b", [12 + gap, 14, 20 + gap, 24], { cuts, border: ours }),
              hall(
                "h",
                [
                  [12 - cuts, z],
                  [12 + gap + cuts, z],
                ],
                theirs,
              ),
            ]);
  });

  it("is the same in a mirror and after a quarter turn", () => {
    const far = SIZE.width;
    const ways: ((p: MapPoint) => MapPoint)[] = [
      ({ x, z }) => ({ x: far - x, z }),
      ({ x, z }) => ({ x: far - z, z: x }),
    ];
    const put = (shape: RoomShape, way: (p: MapPoint) => MapPoint) =>
      "corners" in shape
        ? {
            ...shape,
            corners: (shape as Room).corners.map((p) => ({ ...p, ...way(p) })),
          }
        : {
            ...shape,
            points: (shape as Hall).points.map((p) => ({ ...p, ...way(p) })),
          };
    for (let seed = 1; seed <= 20; seed++) {
      const shapes = randomBase(seed, [64, 64]);
      const ours = lay(shapes);
      for (const way of ways) {
        const theirs = lay(shapes.map((one) => put(one, way) as RoomShape));
        for (let z = STEP / 4; z < far; z += STEP)
          for (let x = STEP / 2; x < far; x += STEP)
            expect(stateAt(theirs, way({ x, z }))).toBe(
              stateAt(ours, { x, z }),
            );
      }
    }
  });
});

describe("what stays", () => {
  /** Two buildings with a slot between them, one square wide. */
  const slot = [solid("a", [10, 10, 14, 20]), solid("b", [15, 10, 19, 20])];

  it("fills a slot of one square over a drop, and leaves one of two", () => {
    expect(at(lay([DROP_ALL, ...slot]), 14.5, 15.2)).toBe(SOLID);
    const wide = [slot[0], solid("b", [16, 10, 20, 20])];
    expect(filledIn([DROP_ALL, ...wide])).toBe(0);
  });

  it("keeps a drop that was drawn over both walls", () => {
    const drop = box("d", [14, 10, 15, 20], { is: "drop", border: undefined });
    expect(filledIn([DROP_ALL, ...slot, drop])).toBe(0);
    // One that lies under them is not meant for them.
    expect(filledIn([DROP_ALL, drop, ...slot])).toBeGreaterThan(0);
  });

  it("keeps an alley over land, and fills a dead end", () => {
    expect(filledIn(slot)).toBe(0);
    const shut = [...slot, solid("c", [10, 20, 19, 24])];
    expect(at(lay(shut), 14.5, 15.2)).toBe(SOLID);
  });

  it("keeps an alley with a bend", () => {
    const shapes = [
      ...[solid("a", [4, 4, 10, 10]), solid("b", [11, 4, 16, 16])],
      solid("c", [4, 11, 11, 16]),
    ];
    expect(filledIn(shapes)).toBe(0);
  });

  it("keeps a corner of 90 and one of 135 degrees", () => {
    const shapes = [
      DROP_ALL,
      ...[solid("a", [4, 4, 20, 10]), solid("b", [4, 10, 10, 20])],
      solid("c", [24, 24, 34, 34], 3),
    ];
    expect(filledIn(shapes)).toBe(0);
  });

  it("keeps a narrow drop with floor on one side, for its edge", () => {
    const shapes = [
      DROP_ALL,
      box("a", [10, 10, 14, 20], { border: undefined }),
      solid("b", [15, 10, 19, 20]),
    ];
    const grid = lay(shapes);
    expect(at(grid, 14.2, 15.5)).toBe(DROP);
    expect(floorEdges(chainsOf(grid, shapes))).toEqual(
      floorEdges(chainsOf(untidy(shapes), shapes)),
    );
  });

  it("says who a filled gap belongs to", () => {
    const shapes = [DROP_ALL, ...slot];
    const grid = lay(shapes);
    const n = (15 * ACROSS + 14) * 4;
    expect(shapes[grid.shape[n]].id).toBe("b");
  });
});
