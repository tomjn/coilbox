/** What the ground is made of at a place (issue #7426), with the cases that the 3D view and
 *  Compile are tested with. */
import { describe, expect, it } from "vitest";
import cases from "../../shared/ground-materials.json";
import { RULES_ON } from "./autoGround";
import { NO_PAINT, PLANE } from "./groundPaint";
import { type AutoGround, type MapPatch, OWN_GROUND } from "./mapDoc";
import {
  amountAt,
  type GroundParts,
  ruleAmounts,
  shareOf,
} from "./materialsAt";
import { heightsOf } from "./playability";
import { shoreNear } from "./shore";
import { NO_TILE } from "./tileGround";

const { rules: shared } = cases;

/** Ground of 1,024 by 1,024 elmos from 100 below the water to 200 above. */
const land = (height: (x: number, z: number) => number) =>
  heightsOf(
    {
      ...{ width: 129, height: 129 },
      words: Uint16Array.from({ length: 129 * 129 }, (_, n) =>
        Math.round(
          ((height((n % 129) * 8, Math.floor(n / 129) * 8) + 100) / 300) *
            65535,
        ),
      ),
    },
    -100,
    200,
  );
const parts = (more: Partial<GroundParts> = {}): GroundParts => ({
  ...{ heights: land(() => 100), rulesOff: NO_PAINT.squares, tiles: null },
  ...{ floorIsPainted: false, patches: [] },
  ...{ landforms: NO_PAINT, paint: NO_PAINT, ...more },
});
const IDS = ["grass", "rock", "sand", "seabed", OWN_GROUND];
/** The share of each material at a place, without those that are not there. */
const at = (ground: GroundParts, x: number, z: number) =>
  Object.fromEntries(
    IDS.map((id) => [id, shareOf(ground, [id])(x, z)] as const)
      .filter(([, share]) => share > 0)
      .map(([id, share]) => [id, Number(share.toFixed(3))]),
  );
/** A square of paint with planes that are the same all over. */
const square = (...amounts: number[]) =>
  Uint8Array.from(
    { length: amounts.length * PLANE },
    (_, n) => amounts[Math.floor(n / PLANE)],
  );
const painted = (order: string[], ...amounts: number[]) => ({
  ...{ order, squares: new Map([["0,0", square(...amounts)]]) },
});

describe("the amounts of the rules", () => {
  const amounts = (
    rules: Pick<AutoGround, "slopes" | "shore">,
    place: Partial<Parameters<typeof ruleAmounts>[1]>,
  ) => ruleAmounts(rules, { near: 0, height: 100, angle: 0, ...place });

  it("are the shared ones", () => {
    const { from, to, cases: steep } = shared.slopes;
    const slopes = { ...RULES_ON.slopes, from, to };
    for (const [angle, want] of steep)
      expect(amounts({ ...RULES_ON, slopes }, { angle })[0]).toBeCloseTo(want);
    const { height, steepest, cases: near } = shared.shore;
    const shore = { ...RULES_ON.shore, height, steepest };
    for (const one of near)
      expect(
        amounts({ ...RULES_ON, shore }, { ...one, near: one.near / 255 })[1],
      ).toBeCloseTo(one.amount);
    for (const [height, want] of shared.seaBed.cases)
      expect(amounts(RULES_ON, { height })[2]).toBeCloseTo(want);
  });
});

describe("a place", () => {
  it("is of the author's own picture, or of what covers it", () => {
    expect(at(parts(), 500, 500)).toEqual({ [OWN_GROUND]: 1 });
    expect(at(parts({ cover: "grass" }), 500, 500)).toEqual({ grass: 1 });
  });

  it("has the rules over the cover, but for where they are kept off", () => {
    // Under water in the west, and 45 degrees from there to the east.
    const heights = land((x) => Math.min(150, Math.max(-60, x - 560)));
    const ground = parts({ heights, cover: "grass", rules: RULES_ON });
    expect(at(ground, 200, 700)).toEqual({ seabed: 1 });
    expect(at(ground, 650, 700)).toEqual({ rock: 1 });
    expect(at(ground, 900, 700)).toEqual({ grass: 1 });
    // Half of the slopes, and all of the sea bed.
    const off = { rulesOff: new Map([["1,1", square(128, 0, 0)]]) };
    expect(at({ ...ground, ...off }, 650, 700)).toEqual({
      ...{ rock: 0.498, grass: 0.502 },
    });
    const bed = { rulesOff: new Map([["0,1", square(0, 0, 255)]]) };
    expect(at({ ...ground, ...bed }, 200, 700)).toEqual({ grass: 1 });
  });

  it("has sand as near the water as the 3D view does", () => {
    const heights = land((x) => (x - 512) / 20);
    const { land: reach, water } = RULES_ON.shore;
    const near = shoreNear({ heights, land: reach, water });
    const ground = parts({ heights, cover: "grass", rules: RULES_ON });
    for (const x of [470, 505, 520, 545, 558, 566, 590]) {
      const share = near[(Math.floor(500 / 4) * 256 + Math.floor(x / 4)) | 0];
      expect(shareOf(ground, ["sand"])(x, 500)).toBeCloseTo(share / 255);
    }
    expect(at(ground, 510, 500).sand).toBe(1);
    expect(at(ground, 640, 500)).toEqual({ grass: 1 });
  });

  it("is of nothing under a tile, a patch or a painted sea floor", () => {
    const squares = new Int32Array(64).fill(NO_TILE);
    squares[1] = 0;
    const tiles = { across: 8, down: 8, squares };
    expect(at(parts({ tiles }), 130, 5)).toEqual({});
    expect(at(parts({ tiles }), 120, 5)).toEqual({ [OWN_GROUND]: 1 });
    expect(at(parts({ tiles }), 1024, 1024)).toEqual({ [OWN_GROUND]: 1 });
    const patch: MapPatch = {
      ...{ id: "p", name: "p", picture: "p.png", x: 500, z: 500 },
      ...{ sizeX: 200, sizeZ: 100, angle: 90, blend: 40 },
    };
    const patches = parts({ patches: [patch] });
    expect(at(patches, 500, 580)[OWN_GROUND]).toBe(0.5);
    expect(at(patches, 500, 540)).toEqual({});
    expect(at(patches, 580, 500)).toEqual({ [OWN_GROUND]: 1 });
    const heights = land((x) => (x < 500 ? -20 : 20));
    const floor = parts({ heights, floorIsPainted: true });
    expect(at(floor, 300, 500)).toEqual({});
    expect(at(floor, 700, 500)).toEqual({ [OWN_GROUND]: 1 });
  });

  it("has the materials of roads over all of that, and paint over those", () => {
    const squares = new Int32Array(64).fill(0);
    const ground = parts({
      tiles: { across: 8, down: 8, squares },
      landforms: painted(["sand"], 204),
    });
    expect(at(ground, 100, 100)).toEqual({ sand: 0.8 });
    const paint = painted(["rock", "sand"], 51, 51);
    expect(at({ ...ground, paint }, 100, 100)).toEqual({
      ...{ rock: 0.2, sand: 0.68 },
    });
    expect(at({ ...ground, paint }, 600, 100)).toEqual({});
  });

  it("has what is painted up to the last edge on that edge", () => {
    const paint = {
      ...{ order: ["sand"], squares: new Map([["1,1", square(255)]]) },
    };
    expect(at(parts({ paint }), 1024, 1024)).toEqual({ sand: 1 });
    expect(at(parts({ landforms: paint }), 1024, 700)).toEqual({ sand: 1 });
    const heights = land((x) => (x - 512) * 0.2);
    const steep = {
      ...RULES_ON,
      slopes: { ...RULES_ON.slopes, from: 1, to: 5 },
    };
    const rulesOff = new Map([["1,1", square(255, 0, 0)]]);
    const ruled = parts({ heights, cover: "grass", rules: steep });
    expect(at(ruled, 1024, 1024)).toEqual({ rock: 1 });
    expect(at({ ...ruled, rulesOff }, 1024, 1024)).toEqual({ grass: 1 });
    const corner = { x: 1024, z: 1024 };
    expect(amountAt(paint.squares, heights, corner)).toBe(1);
  });

  it("has shares that add up, and to 1 where nothing is without a material", () => {
    const heights = land((x, z) => (x - 400) / 4 + (z > 500 ? z / 3 : 0));
    const ground = parts({
      ...{ heights, cover: "grass", rules: RULES_ON },
      paint: painted(["sand", "rock"], 90, 30),
    });
    const all = shareOf(ground, IDS);
    for (let z = 4; z < 1024; z += 60)
      for (let x = 4; x < 1024; x += 60) {
        expect(all(x, z)).toBeCloseTo(1);
        const each = IDS.map((id) => shareOf(ground, [id])(x, z));
        expect(each.reduce((sum, share) => sum + share)).toBeCloseTo(1);
      }
  });
});
