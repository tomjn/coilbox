import { describe, expect, test } from "vitest";
import { mulberry32 } from "@/conquest/rng";
import type { DeckRamp } from "./deckRamps";
import { ANGLES, type DecksJob, decks, FIRST_ANGLE, FIRST_STEP } from "./decks";
import { NO_PAINT, PAINT_SQUARE } from "./groundPaint";
import type { MapPoint, Ramp } from "./mapDoc";
import type { LaidMaterials } from "./materialsAt";
import { symmetryCopies } from "./placedCopies";
import { type Heights, heightsOf } from "./playability";
import { layChanges, PER_ELMO, STEP } from "./strokeHeights";
import type { Symmetry } from "./symmetry";
import { NO_TILE, type SquareOwners } from "./tileGround";

const LOW = -300;
const HIGH = 700;
/** The samples along a cell of 128 elmos. */
const CELL = 16;
/** A map of 4 by 4, which is 16 cells along a side. */
const SIDE = 257;
const CELLS = (SIDE - 1) / CELL;
/** More than two roundings change a height. */
const NEAR = 0.05;

const METAL_GROUND: LaidMaterials = {
  ...{ cover: "metal", rulesOff: new Map(), floorIsPainted: false },
  ...{ patches: [], landforms: NO_PAINT, paint: NO_PAINT },
};

type HeightAt = (x: number, z: number) => number;
/** A map with `heightAt` in elmos at each place in elmos. */
function mapOf(heightAt: HeightAt, side = SIDE, low = LOW, high = HIGH) {
  const words = new Uint16Array(side * side);
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++) {
      const share = (heightAt(x * STEP, z * STEP) - low) / (high - low);
      words[z * side + x] = Math.round(Math.min(1, Math.max(0, share)) * 65535);
    }
  return heightsOf({ words, width: side, height: side }, low, high);
}
const elmos = ({ words, minHeight, maxHeight }: Heights) =>
  Float64Array.from(
    words,
    (word) => minHeight + (word / 65535) * (maxHeight - minHeight),
  );
const jobOf = (heights: Heights, more: Partial<DecksJob> = {}): DecksJob => ({
  ...{ heights, tiles: null, materials: METAL_GROUND, symmetry: "none" },
  ...{ places: [], landforms: [], step: FIRST_STEP, angle: FIRST_ANGLE },
  ...{ addRamps: false, climb: 22 },
  ...more,
});
const laid = (map: Heights, moves: Int32Array) =>
  heightsOf(
    {
      ...map,
      words: layChanges(map.words, moves, map.minHeight, map.maxHeight),
    },
    map.minHeight,
    map.maxHeight,
  );
/** The ground of a map once it is decks. */
const built = (map: Heights, more: Partial<DecksJob> = {}) =>
  laid(map, decks(jobOf(map, more)).moves);

const hill =
  (x: number, z: number, radius: number, high: number): HeightAt =>
  (atX, atZ) => {
    const away = ((atX - x) ** 2 + (atZ - z) ** 2) / radius ** 2;
    return away < 1 ? high * (1 - away) ** 2 : 0;
  };
const knoll = hill(560, 620, 520, 380);
const lake = hill(1450, 520, 470, 210);
/** At 30 degrees to the cells. */
const ridge: HeightAt = (x, z) => {
  const along = Math.min(
    500,
    Math.max(-500, (x - 1200) * 0.866 + (z - 1500) * 0.5),
  );
  const away =
    ((x - 1200 - along * 0.866) ** 2 + (z - 1500 - along * 0.5) ** 2) /
    330 ** 2;
  return away < 1 ? 290 * (1 - away) ** 2 : 0;
};
/** A hill, a ridge and a lake with bumps on all of it. */
const rough: HeightAt = (x, z) =>
  60 +
  Math.max(knoll(x, z), ridge(x, z)) -
  lake(x, z) +
  9 * Math.sin(x / 61 + z / 97) * Math.sin(z / 73 - x / 131);
const ROUGH = mapOf(rough);

const sharp = (ramp: DeckRamp, n: number): Ramp => ({
  ...{ id: `${n}`, kind: "ramp", ...ramp, side: 0, runIn: 0, runOut: 0 },
});

/** Many hills and hollows. */
const BUMPS = (() => {
  const random = mulberry32(21);
  const all = Array.from({ length: 14 }, () =>
    hill(
      random() * 2048,
      random() * 2048,
      250 + random() * 400,
      random() * 480 - 160,
    ),
  );
  return mapOf((x, z) => all.reduce((sum, one) => sum + one(x, z), 60));
})();

/** Whether a cell lies in a square of three by three that has a height, but for its corners. */
function isInSquare(
  ground: Float64Array,
  height: number,
  column: number,
  row: number,
  side = SIDE,
) {
  const last = (side - 1) / CELL - 1;
  const inside = (at: number) => Math.min(last, Math.max(0, at));
  // Slopes from the decks beside it lie over part of a cell.
  const hasIt = (x: number, z: number) => {
    const first = inside(z) * CELL * side + inside(x) * CELL;
    for (let n = 0; n < CELL * CELL; n++) {
      const at = first + Math.floor(n / CELL) * side + (n % CELL);
      if (Math.abs(ground[at] - height) < NEAR) return true;
    }
    return false;
  };
  for (let z = row - 1; z <= row + 1; z++)
    for (let x = column - 1; x <= column + 1; x++)
      if (
        hasIt(x, z) &&
        hasIt(x - 1, z) &&
        hasIt(x + 1, z) &&
        hasIt(x, z - 1) &&
        hasIt(x, z + 1)
      )
        return true;
  return false;
}

describe("the shape", () => {
  const after = built(ROUGH);
  const ground = elmos(after);
  /** The heights that are most of the map, highest count first. */
  const levels = (() => {
    const counts = new Map<number, number>();
    for (const word of after.words)
      counts.set(word, (counts.get(word) ?? 0) + 1);
    return [...counts]
      .filter(([, count]) => count > 1200)
      .map(([word]) => LOW + (word / 65535) * (HIGH - LOW));
  })();

  test("there are several decks, whole steps apart", () => {
    const land = levels.filter((level) => level > 0).sort((a, b) => a - b);
    expect(land.length).toBeGreaterThanOrEqual(2);
    for (const level of land) {
      const steps = (level - land[0]) / FIRST_STEP;
      expect(Math.abs(steps - Math.round(steps)) * FIRST_STEP).toBeLessThan(
        NEAR,
      );
    }
  });

  test("no slope is steeper than the angle, and what is not flat is at it", () => {
    const run = Math.round(
      FIRST_STEP / Math.tan((FIRST_ANGLE * Math.PI) / 180) / STEP,
    );
    const straight = FIRST_STEP / run;
    let steepest = 0;
    const steps = new Map<number, number>();
    for (let z = 1; z < SIDE; z++)
      for (let x = 1; x < SIDE; x++) {
        const at = z * SIDE + x;
        for (const beside of [at - 1, at - SIDE]) {
          const fall = Math.abs(ground[at] - ground[beside]);
          steepest = Math.max(steepest, fall);
          if (fall > NEAR) {
            const key = Math.round(fall);
            steps.set(key, (steps.get(key) ?? 0) + 1);
          }
        }
      }
    expect(steepest).toBeLessThan(straight + NEAR);
    // Straight walls and those at 45 degrees. Where two meet there can be others.
    const slant = FIRST_STEP / Math.round(run * Math.SQRT2);
    const own = [straight, slant].map(
      (fall) => steps.get(Math.round(fall)) ?? 0,
    );
    const all = [...steps.values()].reduce((sum, count) => sum + count, 0);
    expect((own[0] + own[1]) / all).toBeGreaterThan(0.9);
    expect(Math.min(...own)).toBeGreaterThan(100);
  });

  test("each deck has room for three by three cells", () => {
    let seen = 0;
    for (let row = 0; row < CELLS; row++)
      for (let column = 0; column < CELLS; column++) {
        const [x, z] = [column * CELL + CELL / 2, row * CELL + CELL / 2];
        const own = ground[z * SIDE + x];
        if (!levels.some((level) => Math.abs(level - own) < NEAR)) continue;
        seen++;
        expect(
          isInSquare(ground, own, column, row),
          `cell ${column},${row}`,
        ).toBe(true);
      }
    expect(seen).toBeGreaterThan(150);
  });

  test("the lake stays, deep enough, and the land is dry", () => {
    const wet = (heights: Float64Array) =>
      heights.reduce((sum, own) => sum + (own <= 0 ? 1 : 0), 0);
    const share = wet(ground) / wet(elmos(ROUGH));
    expect(share).toBeGreaterThan(0.75);
    expect(share).toBeLessThan(1.35);
    for (const level of levels)
      if (level < 0) expect(level).toBeLessThanOrEqual(-FIRST_STEP / 2 + NEAR);
      else expect(level).toBeGreaterThanOrEqual(FIRST_STEP / 4 - NEAR);
    expect(levels.some((level) => level < 0)).toBe(true);
  });
});

describe("corners", () => {
  /** A square block on a plain, from cell 4 to 11, with the cells of `out` taken off it. */
  const block = (out: (column: number, row: number) => boolean) =>
    mapOf((x, z) => {
      const [column, row] = [Math.floor(x / 128), Math.floor(z / 128)];
      const isIn = column >= 4 && column < 12 && row >= 4 && row < 12;
      return isIn && !out(column, row) ? 176 : 60;
    });
  /** The first sample of each row that is on the deck. */
  const edgeOf = (map: Heights) => {
    const ground = elmos(map);
    return Array.from({ length: SIDE }, (_, z) => {
      const row = [...ground.subarray(z * SIDE, (z + 1) * SIDE)];
      return row.findIndex((own) => own > 176 - NEAR);
    });
  };

  test("one that goes out is cut at 45 degrees", () => {
    const edge = edgeOf(built(block(() => false)));
    const [top, left] = [4 * CELL, 4 * CELL];
    const cut = edge[top] - left;
    expect(cut).toBeGreaterThanOrEqual(CELL);
    for (let n = 0; n <= cut; n++) expect(edge[top + n]).toBe(left + cut - n);
    expect(edge[top + cut + 1]).toBe(left);
  });

  test("a stair of single cells is one straight wall", () => {
    const edge = edgeOf(built(block((column, row) => column + row < 12)));
    // From the middle of the stair to three cells either way.
    for (let z = 5 * CELL + 1; z <= 7 * CELL; z++)
      expect(edge[z], `row ${z}`).toBe(edge[z - 1] - 1);
  });
});

test("a plain at one height does not move", () => {
  for (const height of [60, 63.7, 250]) {
    const { moves } = decks(jobOf(mapOf(() => height)));
    expect(moves.every((move) => move === 0)).toBe(true);
  }
});

test("a plain just above the water is lifted off it", () => {
  const map = mapOf((x, z) => 5 + knoll(x, z) - lake(x, z));
  const ground = elmos(built(map));
  const dry = ground.filter((own) => own > 0);
  // In the south west, where the plain is.
  expect(ground[SIDE * 200 + 20]).toBeGreaterThan(FIRST_STEP / 4 - 1);
  expect(ground[SIDE * 200 + 20]).toBeLessThan(FIRST_STEP / 2);
  expect(dry.length).toBeLessThan(ground.length);
});

describe("twice is the same as once", () => {
  const soil = soilOn((x) => x < 700);
  test.each<[string, Heights, Partial<DecksJob>]>([
    ["rough ground", ROUGH, {}],
    ["a small step", ROUGH, { step: 64 }],
    ["gentle slopes", ROUGH, { angle: ANGLES.least }],
    ["steep slopes", ROUGH, { angle: ANGLES.most }],
    ["starts and spots", ROUGH, { places: [{ x: 560, z: 900 }] }],
    ["metal beside soil", ROUGH, { materials: soil }],
    ["a half turn", ROUGH, { symmetry: "centre" }],
    ["a step larger than the hills", BUMPS, { step: 1000 }],
    ["a sea without land", mapOf((x) => -80 - x / 20), {}],
    [
      "a strip of metal between soil, which is all bank but for its middle",
      BUMPS,
      { materials: soilOn((x) => x < 704 || x > 1344) },
    ],
  ])("%s", (_, map, more) => {
    const once = built(map, more);
    const { moves } = decks(jobOf(once, more));
    expect(
      moves.reduce((most, move) => Math.max(most, Math.abs(move)), 0),
    ).toBe(0);
  });
});

describe("a new hill on decks", () => {
  test.each([
    [300, 300],
    [1750, 300],
    [300, 1750],
    [1750, 1750],
    [1100, 1000],
  ])("at %d, %d changes nothing far from it", (x, z) => {
    for (const map of [ROUGH, BUMPS]) {
      const own = hill(x, z, 300, 200);
      const once = elmos(built(map));
      const changed = mapOf(
        (atX, atZ) => once[(atZ / STEP) * SIDE + atX / STEP] + own(atX, atZ),
      );
      const { moves } = decks(jobOf(changed));
      let [near, far] = [0, 0];
      moves.forEach((move, at) => {
        const away = Math.hypot(
          (at % SIDE) * STEP - x,
          Math.floor(at / SIDE) * STEP - z,
        );
        if (away > 900) far = Math.max(far, Math.abs(move));
        else near = Math.max(near, Math.abs(move));
      });
      expect(near).toBeGreaterThan(20 * PER_ELMO);
      expect(far).toBe(0);
      const again = decks(jobOf(laid(changed, moves))).moves;
      expect(again.every((move) => move === 0)).toBe(true);
    }
  });
});

/** Metal with soil painted where `isSoil`. */
function soilOn(isSoil: (x: number, z: number) => boolean): LaidMaterials {
  const squares = new Map<string, Uint8Array>();
  for (let row = 0; row < 4; row++)
    for (let column = 0; column < 4; column++) {
      const square = new Uint8Array(PAINT_SQUARE * PAINT_SQUARE);
      for (let n = 0; n < square.length; n++) {
        const x = (column * PAINT_SQUARE + (n % PAINT_SQUARE)) * 4 + 2;
        const z = (row * PAINT_SQUARE + Math.floor(n / PAINT_SQUARE)) * 4 + 2;
        square[n] = isSoil(x, z) ? 255 : 0;
      }
      squares.set(`${column},${row}`, square);
    }
  return { ...METAL_GROUND, paint: { order: ["soil"], squares } };
}

describe("what is not metal", () => {
  /** How far the ground moves in elmos, at each sample. */
  const movedAt = (moves: Int32Array, x: number, z: number) =>
    moves[z * SIDE + x] / PER_ELMO;

  test("soil stays, and the metal comes to it with no step", () => {
    const isSoil = (x: number) => x < 700;
    // On the side of the hill, where the decks are most of a step away.
    const map = mapOf((x, z) => 60 + knoll(x, z) * 0.35 - lake(x, z));
    const { moves } = decks(jobOf(map, { materials: soilOn(isSoil) }));
    const ground = elmos(laid(map, moves));
    const before = elmos(map);
    let steepest = 0;
    for (let z = 0; z < SIDE; z++)
      for (let x = 0; x < SIDE; x++) {
        if (isSoil(x * STEP)) expect(movedAt(moves, x, z)).toBe(0);
        if (x === 0 || x * STEP < 700) continue;
        const at = z * SIDE + x;
        const fall = Math.abs(ground[at] - ground[at - 1]);
        const own = Math.abs(before[at] - before[at - 1]);
        steepest = Math.max(steepest, fall - Math.max(own, 0));
      }
    expect(moves.some((move) => move !== 0)).toBe(true);
    const run = Math.round(
      FIRST_STEP / Math.tan((FIRST_ANGLE * Math.PI) / 180) / STEP,
    );
    expect(steepest).toBeLessThan(FIRST_STEP / run + NEAR);
  });

  test("a map without metal does not move", () => {
    const materials = { ...METAL_GROUND, cover: "grass" };
    const { moves, isHeld } = decks(jobOf(ROUGH, { materials }));
    expect(isHeld).toBe(true);
    expect(moves.every((move) => move === 0)).toBe(true);
  });

  test("tiles do not move", () => {
    // Squares of 512 elmos are 8 of the tiles' own.
    const [across, down] = [32, 32];
    const squares = new Int32Array(across * down).fill(NO_TILE);
    for (let row = 0; row < 8; row++)
      squares.fill(0, row * across, row * across + 8);
    const tiles = { across, down, squares } as unknown as SquareOwners;
    const { moves } = decks(jobOf(ROUGH, { tiles }));
    // Each of them is 8 heights along a side.
    for (let z = 0; z <= 64; z++)
      for (let x = 0; x <= 64; x++) expect(movedAt(moves, x, z)).toBe(0);
    expect(moves.some((move) => move !== 0)).toBe(true);
  });
});

describe("starts and metal spots", () => {
  /** The greatest difference in height within 48 elmos of a place. */
  const unevenAt = (ground: Float64Array, { x, z }: MapPoint) => {
    const near: number[] = [];
    for (let row = 0; row < SIDE; row++)
      for (let column = 0; column < SIDE; column++)
        if (Math.abs(column * STEP - x) <= 48 && Math.abs(row * STEP - z) <= 48)
          near.push(ground[row * SIDE + column]);
    return Math.max(...near) - Math.min(...near);
  };
  // On the side of the hill, at the edge of the ridge, on the shore and on a corner of a cell.
  const places = [
    { x: 560, z: 880 },
    { x: 1130, z: 1290 },
    { x: 1450, z: 880 },
    { x: 896, z: 640 },
  ];

  test("they stand flat, also beside a high wall", () => {
    const before = elmos(ROUGH);
    const { moves, sloped } = decks(jobOf(ROUGH, { places }));
    const ground = elmos(laid(ROUGH, moves));
    for (const place of places) {
      expect(unevenAt(before, place)).toBeGreaterThan(5);
      expect(unevenAt(ground, place)).toBeLessThan(NEAR);
    }
    expect(sloped).toBe(0);
  });

  test("one beside a wall of two steps gets more room", () => {
    const map = mapOf((x, z) =>
      x >= 512 && x < 1536 && z >= 512 && z < 1536 ? 292 : 60,
    );
    // The slope of the wall would reach 152 elmos out from it.
    const place = { x: 380, z: 1000 };
    const { moves, sloped } = decks(jobOf(map, { places: [place] }));
    expect(unevenAt(elmos(laid(map, moves)), place)).toBeLessThan(NEAR);
    expect(sloped).toBe(0);
  });

  test("they stay on their side of the water", () => {
    const { moves } = decks(jobOf(ROUGH, { places }));
    const [before, after] = [elmos(ROUGH), elmos(laid(ROUGH, moves))];
    for (const { x, z } of places) {
      const at = Math.floor(z / STEP) * SIDE + Math.floor(x / STEP);
      expect(after[at] > 0).toBe(before[at] > 0);
    }
  });

  test("one that is on soil is counted where it slopes", () => {
    const materials = soilOn((x) => x < 900);
    const { sloped } = decks(jobOf(ROUGH, { places, materials }));
    expect(sloped).toBeGreaterThan(0);
  });
});

describe("with a symmetry", () => {
  const SPAN = (SIDE - 1) * STEP;
  const copiesOf = (symmetry: Symmetry) => symmetryCopies(symmetry, SPAN, SPAN);

  const all: Symmetry[] = [
    ...(["eastWest", "northSouth", "bothMirrors", "diagonal"] as const),
    ...(["otherDiagonal", "centre", "quarterTurn"] as const),
  ];
  test.each(all)("all sides of %s are alike to the last bit", (symmetry) => {
    // Only one side of this ground has the hill.
    const after = built(ROUGH, { symmetry, places: [{ x: 560, z: 880 }] });
    const twin = Int32Array.from(after.words);
    let apart = 0;
    for (const copy of copiesOf(symmetry))
      for (let z = 0; z < SIDE; z++)
        for (let x = 0; x < SIDE; x++) {
          const to = copy.at({ x: x * STEP, z: z * STEP });
          const other = twin[(to.z / STEP) * SIDE + to.x / STEP];
          // The ground of before is not alike, so a move is rounded on each side.
          if (Math.abs(other - twin[z * SIDE + x]) > 2) apart++;
        }
    expect(apart).toBe(0);
  });

  test.each(all)(
    "moves on ground that is alike on all sides of %s are the same",
    (symmetry) => {
      const copies = copiesOf(symmetry);
      const map = mapOf((x, z) => {
        const places = [{ x, z }, ...copies.map((copy) => copy.at({ x, z }))];
        return Math.max(
          ...places.map((place) => Math.round(rough(place.x, place.z))),
        );
      });
      // Without being told of the symmetry.
      const { moves } = decks(jobOf(map));
      expect(moves.some((move) => move !== 0)).toBe(true);
      let apart = 0;
      for (const copy of copies)
        for (let z = 0; z < SIDE; z++)
          for (let x = 0; x < SIDE; x++) {
            const to = copy.at({ x: x * STEP, z: z * STEP });
            if (
              moves[(to.z / STEP) * SIDE + to.x / STEP] !== moves[z * SIDE + x]
            )
              apart++;
          }
      expect(apart).toBe(0);
    },
  );
});

describe("the range of the map", () => {
  test("Min and Max height hold, and a deck that is past them is left out", () => {
    const [low, high] = [-20, 240];
    const map = mapOf(rough, SIDE, low, high);
    const { moves } = decks(jobOf(map));
    const before = elmos(map);
    for (let at = 0; at < moves.length; at++) {
      const own = before[at] + moves[at] / PER_ELMO;
      expect(own).toBeGreaterThan(low - NEAR);
      expect(own).toBeLessThan(high + NEAR);
    }
    // The highest deck is at 176 and not cut off at 240.
    const after = elmos(laid(map, moves));
    expect(Math.max(...after)).toBeCloseTo(176, 0);
  });

  test("a step larger than the range gives one deck", () => {
    const map = mapOf((x, z) => 60 + knoll(x, z));
    const ground = elmos(built(map, { step: 1000 }));
    expect(Math.max(...ground) - Math.min(...ground)).toBeLessThan(NEAR);
  });
});

// Of the numbers up to 100 these five had such an inlet once.
test.each([25, 43, 59, 67, 100])(
  "a lake close to hills has no narrow inlets, %i",
  (seed) => {
    const side = 2 * SIDE - 1;
    const random = mulberry32(seed);
    const middle = [1500 + random() * 1000, 1500 + random() * 1000];
    /** Hills and lakes, every second one long, at any angle. */
    const shapes = [260, 380, 200, -240, -260, 300].map((high, n) => {
      const [way, far] = [random() * 2 * Math.PI, 500 + random() * 1100];
      const x = middle[0] + Math.cos(way) * far;
      const z = middle[1] + Math.sin(way) * far;
      const radius = 420 + random() * 450;
      const lies = random() * 2 * Math.PI;
      const [cos, sin] = [Math.cos(lies), Math.sin(lies)];
      const half = n % 2 === 1 ? 700 : 0;
      return (atX: number, atZ: number) => {
        const along = (atX - x) * cos + (atZ - z) * sin;
        const held = Math.min(half, Math.max(-half, along));
        return hill(x + held * cos, z + held * sin, radius, high)(atX, atZ);
      };
    });
    const map = mapOf((x, z) => {
      const heights = shapes.map((shape) => shape(x, z));
      const rough =
        14 * Math.sin(x / 77 + z / 131) * Math.sin(z / 93 - x / 170);
      return 60 + Math.max(0, ...heights) + Math.min(0, ...heights) + rough;
    }, side);
    const ground = elmos(built(map));
    // None of these lakes has a deeper part in its floor.
    const floor = ground.reduce((least, own) => Math.min(least, own));
    const cells = (side - 1) / CELL;
    for (let row = 0; row < cells; row++)
      for (let column = 0; column < cells; column++) {
        const at = (row * CELL + CELL / 2) * side + column * CELL + CELL / 2;
        // An inlet one cell wide is under water in its middle and has no floor.
        if (ground[at] < 0)
          expect(
            isInSquare(ground, floor, column, row, side),
            `cell ${column},${row}`,
          ).toBe(true);
      }
  },
);

test("a high deck keeps away from a lake", () => {
  const map = mapOf((x, z) => {
    if (x < 768 && z >= 512 && z < 1536) return -90;
    return x < 1664 && z >= 768 && z < 1280 ? 176 : 60;
  });
  const row = elmos(built(map)).subarray(128 * SIDE, 129 * SIDE);
  expect(row[7 * CELL + 8]).toBeCloseTo(60, 1);
  expect(row[8 * CELL]).toBeCloseTo(60, 1);
  expect(row[10 * CELL + 8]).toBeCloseTo(176, 1);
});

test("a deck of three by three cells goes, and a lake of that size stays", () => {
  const square = (height: number) =>
    mapOf((x, z) =>
      x >= 768 && x < 1152 && z >= 768 && z < 1152 ? height : 60,
    );
  const middle = 120 * SIDE + 120;
  expect(elmos(built(square(176)))[middle]).toBeCloseTo(60, 1);
  expect(elmos(built(square(-60)))[middle]).toBeLessThan(-50);
});

test("a small pit in the floor of a lake is filled, and a large one stays", () => {
  const floor = (half: number) => {
    const map = mapOf((x, z) => {
      const away = Math.max(Math.abs(x - 1024), Math.abs(z - 1024));
      if (away < half) return -190;
      return away < 768 ? -70 : 60;
    });
    return elmos(built(map))[128 * SIDE + 128];
  };
  expect(floor(256)).toBeCloseTo(floor(0), 1);
  expect(floor(512)).toBeCloseTo(floor(0) - FIRST_STEP, 1);
});

describe("low land", () => {
  const middle = (map: Heights, more?: Partial<DecksJob>) =>
    elmos(built(map, more))[128 * SIDE + 128];

  test("a map without water stays as low as it is", () => {
    const dry = mapOf(() => 5, SIDE, 0, 500);
    expect(middle(dry)).toBeCloseTo(5, 1);
    expect(middle(dry, { step: 1000 })).toBeCloseTo(5, 1);
    expect(middle(mapOf(() => 0, SIDE, 0, 500))).toBe(0);
    // It would be a shore on a map that can have water.
    expect(middle(mapOf(() => 5))).toBeGreaterThan(FIRST_STEP / 4 - 1);
  });

  test("the next deck is a whole step above a plain that rises", () => {
    const wide = hill(1024, 1024, 900, 190);
    const map = mapOf((x, z) => 5 + wide(x, z));
    const ground = elmos(built(map));
    const plain = ground[SIDE - 1];
    const second = [...ground].filter(
      (height) => Math.abs(height - plain - FIRST_STEP) < NEAR,
    );
    expect(plain).toBeGreaterThan(20);
    expect(second.length).toBeGreaterThan(1000);
  });
});

test("it says when most of the water is gone", () => {
  // A stream one cell wide.
  const stream = mapOf((x) => (x > 900 && x < 1000 ? -60 : 60));
  expect(decks(jobOf(stream)).isDrier).toBe(true);
  expect(decks(jobOf(ROUGH)).isDrier).toBe(false);
});

test("it counts the ramps that no longer meet the ground", () => {
  const top = rough(560, 620);
  const end = (x: number, z: number, height: number) => ({ x, z, height });
  const landforms = [
    // From the plain to the top of the hill as it was, and one along the plain.
    { from: end(560, 1300, 60), to: end(560, 620, top) },
    { from: end(200, 1700, 60), to: end(400, 1700, 60) },
  ].map((ends, n) => sharp({ ...ends, width: 160 }, n));
  const map = mapOf((x, z) => 60 + knoll(x, z));
  expect(decks(jobOf(map, { landforms })).rampsOff).toBe(1);
});
