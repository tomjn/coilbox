import { describe, expect, it } from "vitest";

import { slopeTolerance, standsOn } from "@/blueprint/buildable";
import { snapToBuildGrid } from "@/blueprint/footprint";
import {
  faultAt,
  mapGround,
  mapSize,
  placesRound,
  spotFaults,
} from "./extractorSpots";
import { extractorFootings } from "./extractors";
import { buildableShare, type Heights } from "./playability";

/** A map 512 elmos a side with the ground `at` each corner, to a 256th of an elmo. */
function ground(at: (x: number, z: number) => number, side = 65): Heights {
  const words = new Uint16Array(side * side);
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++)
      words[z * side + x] = Math.round((at(x * 8, z * 8) + 128) * 256);
  return { words, width: side, height: side, minHeight: -128, maxHeight: 128 };
}

const mex = (def: Record<string, unknown> = {}) => ({
  extractsmetal: 0.001,
  footprintx: 3,
  footprintz: 3,
  maxslope: 20,
  ...def,
});

const MIDDLE = { x: 256, z: 256 };
const faults = (
  heights: Heights,
  defs: Record<string, unknown>[],
  spot = MIDDLE,
  radius = 40,
) => {
  const footings = extractorFootings(
    Object.fromEntries(defs.map((def, i) => [`mex${i}`, def])),
  );
  return spotFaults({ heights, footings, spots: [spot], radius })[0];
};

const FLAT = ground(() => 10);
/** Flat ground on either side of a wall 100 elmos high at x 256. */
const CLIFF = ground((x) => (x < 256 ? 0 : 100));

describe("spotFaults", () => {
  it("passes a spot on flat ground", () => {
    expect(faults(FLAT, [mex()])).toBeNull();
  });

  it("passes a spot on a cliff where flat ground is within the radius", () => {
    expect(faults(CLIFF, [mex()], MIDDLE, 40)).toBeNull();
    expect(faults(CLIFF, [mex()], MIDDLE, 20)).toBe("steep");
  });

  it("takes a place closer than the radius, and not one just at it", () => {
    // The first place clear of the wall is 24 elmos from it.
    const spot = { x: 256, z: 264 };
    expect(faults(CLIFF, [mex()], spot, 24.1)).toBeNull();
    expect(faults(CLIFF, [mex()], spot, 24)).toBe("steep");
  });

  it("finds deep water too deep, until the game has one that takes it", () => {
    const sea = ground(() => -60);
    const land = mex({ maxwaterdepth: 20 });
    expect(faults(sea, [land])).toBe("deep");
    const water = { minwaterdepth: 15 };
    expect(faults(sea, [land, mex(water)])).toBeNull();
    expect(faults(sea, [land, mex({ ...water, floater: true })])).toBeNull();
  });

  it("does not hold the sea floor's slope against one that floats", () => {
    const floor = ground((x) => -100 + x / 8);
    expect(faults(floor, [mex({ maxslope: 0 })])).toBe("steep");
    // With no waterline, as Vroom has it.
    expect(faults(floor, [mex({ maxslope: 0, floater: true })])).toBeNull();
  });

  it("finds dry land too shallow for one that needs water", () => {
    expect(faults(FLAT, [mex({ minwaterdepth: 10 })])).toBe("shallow");
  });

  it("finds a corner too near the edge when no building fits on the map", () => {
    const corner = { x: 0, z: 0 };
    const large = mex({ footprintx: 6, footprintz: 6 });
    expect(faults(FLAT, [large], corner, 60)).toBe("edge");
    // Its middle is 48 elmos in on both sides, 68 away.
    expect(faults(FLAT, [large], corner, 68)).toBeNull();
    const far = { x: 512, z: 512 };
    expect(faults(FLAT, [large], far, 60)).toBe("edge");
    expect(faults(FLAT, [large], far, 68)).toBeNull();
  });

  it("puts an odd and an even footprint at different places", () => {
    // Level only on the two build squares round x 256 and z 256.
    const table = ground((x, z) =>
      Math.max(Math.abs(x - 256), Math.abs(z - 256)) <= 16 ? 0 : 100,
    );
    const size = (n: number) => mex({ footprintx: n, footprintz: n });
    expect(faults(table, [size(2)], MIDDLE, 16)).toBeNull();
    expect(faults(table, [size(3)], MIDDLE, 16)).toBe("steep");
    // One square further along, only an odd one fits.
    const odd = ground((x, z) =>
      Math.max(Math.abs(x - 264), Math.abs(z - 264)) <= 24 ? 0 : 100,
    );
    expect(faults(odd, [size(3)], MIDDLE, 16)).toBeNull();
    expect(faults(odd, [size(4)], MIDDLE, 16)).toBe("steep");
  });

  it("turns a footprint that is not square", () => {
    // A level strip one build square across, along each axis.
    const strip = (across: number) => (Math.abs(across - 264) <= 8 ? 0 : 100);
    const long = mex({ footprintx: 1, footprintz: 5 });
    expect(faults(ground(strip), [long], MIDDLE, 16)).toBeNull();
    expect(
      faults(
        ground((_, z) => strip(z)),
        [long],
        MIDDLE,
        16,
      ),
    ).toBeNull();
    const wide = mex({ footprintx: 2, footprintz: 5 });
    expect(faults(ground(strip), [wide], MIDDLE, 16)).toBe("steep");
  });

  it("needs level ground for a def with no maxSlope", () => {
    const { maxslope, ...level } = mex();
    expect(faults(FLAT, [level])).toBeNull();
    const slope = ground((x) => x / 256);
    expect(faults(slope, [level])).toBe("steep");
    expect(faults(slope, [mex({ maxslope: 5 })])).toBeNull();
  });

  it("takes water exactly as deep as the extractor allows", () => {
    const refused = Array.from({ length: 100 }, (_, i) => i / 10).filter(
      (depth) => {
        const sea = { ...ground(() => 0), minHeight: -depth };
        sea.words.fill(0);
        return faults(sea, [mex({ maxwaterdepth: depth })], MIDDLE, 1);
      },
    );
    expect(refused).toEqual([]);
  });

  it("stands one that does not level the ground at the height of its middle", () => {
    // A ridge one corner wide, 12 elmos high, down the middle of the building.
    const ridge = ground((x) => (x === 256 ? 12 : 0));
    const def = mex({ footprintx: 2, footprintz: 2, maxslope: 14 });
    expect(faults(ridge, [def], MIDDLE, 1)).toBeNull();
    // As Voidborn's extractors are.
    expect(faults(ridge, [{ ...def, levelGround: false }], MIDDLE, 1)).toBe(
      "steep",
    );
  });

  it("gives the reason of the extractor that got furthest", () => {
    const hill = ground((x) => (x < 256 ? 10 : 110));
    const water = mex({ minwaterdepth: 10 });
    expect(faults(hill, [water, mex()], MIDDLE, 10)).toBe("steep");
    expect(faults(hill, [mex(), water], MIDDLE, 10)).toBe("steep");
    const huge = mex({ footprintx: 40, footprintz: 40 });
    expect(faults(hill, [huge, water], MIDDLE, 10)).toBe("shallow");
  });

  it("tests the place on the spot at any radius", () => {
    expect(faults(FLAT, [mex()], MIDDLE, 1)).toBeNull();
    expect(faults(CLIFF, [mex()], MIDDLE, 1)).toBe("steep");
  });

  it("says nothing of a spot off the map or a game with no extractors", () => {
    expect(faults(CLIFF, [mex()], { x: -1, z: 256 }, 10)).toBeNull();
    expect(faults(CLIFF, [mex()], { x: 256, z: 513 }, 10)).toBeNull();
    expect(faults(CLIFF, [], MIDDLE, 10)).toBeNull();
  });
});

describe("placesRound", () => {
  it("gives each place within the radius once, whatever the spot", () => {
    const size = { x: 512, z: 512 };
    for (const spot of [MIDDLE, { x: 3, z: 500 }, { x: 249.9, z: 263.9 }])
      for (const side of [2, 3])
        for (const radius of [1, 30, 200, 2000]) {
          const first = snapToBuildGrid(spot, { x: side, z: side }, 0);
          const wanted: string[] = [];
          const from = side % 2 ? 8 : 0;
          for (let z = from; z <= size.z; z += 16)
            for (let x = from; x <= size.x; x += 16)
              if (
                (x !== first.x || z !== first.z) &&
                Math.hypot(x - spot.x, z - spot.z) < radius
              )
                wanted.push(`${x},${z}`);
          const got = [...placesRound(spot, first, radius, size)].map(
            ({ x, z }) => `${x},${z}`,
          );
          expect(got.sort()).toEqual(wanted.sort());
        }
  });
});

describe("faultAt", () => {
  it("agrees with buildableShare on every place of a rough map", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const rough = ground(() => random() * 24 - 16);
    const land = mapGround(rough);
    const size = mapSize(rough);
    const shares = [];
    for (const [side, maxslope] of [
      [1, 10],
      [2, 14],
      [3, 16],
      [4, 20],
    ]) {
      const [footing] = extractorFootings({
        mex: mex({
          footprintx: side,
          footprintz: side,
          maxslope,
          maxwaterdepth: 14,
        }),
      });
      let fine = 0;
      for (let z = side * 8; z + side * 8 <= size.z; z += 16)
        for (let x = side * 8; x + side * 8 <= size.x; x += 16)
          if (!faultAt(land, size, footing, 0, { x, z })) fine++;
      const { buildable, positions } = buildableShare(rough, {
        name: "mex",
        defs: 1,
        footprintX: side,
        footprintZ: side,
        maxSlope: maxslope,
        minWaterDepth: -10e6,
        maxWaterDepth: 14,
      });
      expect(fine).toBe(Math.round(buildable * positions));
      shares.push(buildable);
    }
    // It says nothing if every place stands, or none.
    expect(shares.some((share) => share > 0.05 && share < 0.95)).toBe(true);
  });
});

describe("standsOn", () => {
  it("stands on ground exactly as far away as the def tolerates", () => {
    // The engine pulls the height 0.01 inside what one high corner allows.
    const tolerance = slopeTolerance(20);
    const step = tolerance * 1.5;
    const land = {
      ...mapGround(FLAT),
      cornerAt: (x: number, z: number) => (x <= 3 && z <= 3 ? step : 0),
      minHeight: 0,
    };
    const limits = {
      tolerance,
      floats: false,
      waterline: 0,
      minWaterDepth: -10e6,
      maxWaterDepth: 10e6,
    };
    const mark = {
      pos: { x: 32, z: 32 },
      facing: 0 as const,
      footprint: { x: 2, z: 2 },
    };
    const refused = Array.from({ length: 200 }, (_, i) => i / 7).filter(
      (base) => {
        const cornerAt = (x: number, z: number) => base + land.cornerAt(x, z);
        return standsOn(mark, { ...land, cornerAt }, limits) !== "fine";
      },
    );
    expect(refused).toEqual([]);
  });
});
