import { describe, expect, it } from "vitest";
import {
  edgeNoise,
  LandformHeights,
  landformRect,
  layLandforms,
  pathPieces,
  rampAngle,
} from "./landforms";
import type { Landform, Path, Ramp } from "./mapDoc";
import { heightsOf } from "./playability";

const RAMP: Ramp = {
  id: "a",
  kind: "ramp",
  from: { x: 100, z: 100, height: 10 },
  to: { x: 300, z: 100, height: 110 },
  width: 64,
  side: 32,
  runIn: 48,
  runOut: 0,
};
const PATH: Path = {
  ...{ id: "p", kind: "path", curved: false, mode: "change" },
  points: [
    { x: 0, z: 0, height: 0 },
    { x: 100, z: 0, height: 0 },
  ],
  ...{ amount: 0, height: 0, width: 48, side: 32 },
  rough: { strength: 0, size: 64, seed: 1 },
};
const [LOW, HIGH] = [-200, 200];

/** The height at a place, with the landforms moved so that it is on a sample. */
function heightAt(x: number, z: number, landforms: Landform[], ground = 50) {
  const grid = { width: 129, height: 129 };
  const by = { x: 512 - x, z: 512 - z };
  const move = <T extends { x: number; z: number }>(at: T): T => ({
    ...at,
    x: at.x + by.x,
    z: at.z + by.z,
  });
  const words = new Uint16Array(129 * 129).fill(
    Math.round(((ground - LOW) / (HIGH - LOW)) * 65535),
  );
  const moved = landforms.map((one) =>
    one.kind === "ramp"
      ? { ...one, from: move(one.from), to: move(one.to) }
      : { ...one, points: one.points.map(move) },
  );
  layLandforms(words, grid, { low: LOW, high: HIGH }, moved);
  return LOW + (words[64 * 129 + 64] / 65535) * (HIGH - LOW);
}

/** The cases of the rule, which `landforms.rs` keeps to as well. */
describe("the rule", () => {
  it.each([
    [200, 100, 60],
    [200, 132, 60],
    [200, 148, 55],
    [200, 170, 50],
    [76, 100, 30],
    [76, 148, 40],
    [300, 100, 110],
    [304, 100, 50],
  ])("has a ramp at %d, %d at %d", (x, z, height) => {
    expect(heightAt(x, z, [RAMP])).toBeCloseTo(height, 1);
  });

  it.each([
    [0, 0, 0.531179258],
    [100, 20, -0.152511546],
    [100, -20, 0.21426601],
    [-40.5, 8, 0.224760325],
  ])("has the noise at %d, %d", (s, a, noise) => {
    expect(edgeNoise(s, a, { size: 64, seed: 1 })).toBeCloseTo(noise, 9);
  });

  it("takes a curve through its points", () => {
    const at = (x: number, z: number) => ({ x, z, height: 0 });
    const points = [at(0, 0), at(256, 0), at(256, 256)];
    const { pieces } = pathPieces({ ...PATH, curved: true, points });
    expect(pieces).toHaveLength(32);
    expect(pieces[15].to).toEqual(points[1]);
    // Halfway in each part, 2.56 times the case of the contract.
    expect(pieces[7].to.x).toBeCloseTo(56.25 * 2.56, 9);
    expect(pieces[7].to.z).toBeCloseTo(-6.25 * 2.56, 9);
    expect(pieces[23].to.x).toBeCloseTo(106.25 * 2.56, 9);
    expect(pieces[23].to.z).toBeCloseTo(43.75 * 2.56, 9);
  });
});

const at = (x: number, z: number, height = 0) => ({ x, z, height });

describe("a path", () => {
  const along = { ...PATH, points: [at(0, 0, 20), at(100, 0, 40)] };

  it("adds to the ground, brings it to a height, follows its points or leaves it", () => {
    const with_ = (over: Partial<Path>) =>
      heightAt(50, 0, [{ ...along, ...over }]);
    expect(with_({ amount: -30 })).toBeCloseTo(20, 1);
    expect(with_({ mode: "level", height: 70 })).toBeCloseTo(70, 1);
    expect(with_({ mode: "follow" })).toBeCloseTo(30, 1);
    expect(with_({ mode: "none", amount: 9, height: 9 })).toBeCloseTo(50, 1);
  });

  it("goes evenly from the width of one point to that of the next", () => {
    const points = [at(0, 0), { ...at(100, 0), width: 96 }];
    const wide = { ...PATH, points, side: 0, amount: 10 };
    expect(heightAt(50, 36, [wide])).toBeCloseTo(60, 1);
    expect(heightAt(50, 37, [wide])).toBeCloseTo(50, 1);
  });

  it("does nothing with fewer than two places", () => {
    const short = { ...PATH, points: [at(0, 0), at(0.5, 0)], amount: 10 };
    expect(heightAt(0, 0, [short])).toBeCloseTo(50, 1);
  });

  it("crosses itself without adding twice", () => {
    const points = [
      at(0, 0),
      at(200, 0),
      at(200, 100),
      at(100, 100),
      at(100, -100),
    ];
    const loop = { ...PATH, points, amount: 10 };
    expect(heightAt(100, 0, [loop])).toBeCloseTo(60, 1);
  });

  it("has no step in its rough edge round an end", () => {
    const rough = { strength: 30, size: 64, seed: 1 };
    const path = { ...PATH, width: 128, side: 64, amount: 100, rough };
    const [above, below] = [-0.01, 0.01].map((z) => heightAt(-70, z, [path]));
    expect(Math.abs(above - below)).toBeLessThan(0.1);
    // At the end itself the edge goes by the noise 0 beside the line.
    const edge = 30 * edgeNoise(0, 0, rough);
    const t = (70 + edge - 64) / 64;
    const share = 1 - t * t * (3 - 2 * t);
    expect(heightAt(-70, 0, [path])).toBeCloseTo(50 + 100 * share, 1);
  });

  it("has its rough edge the other way round with flip", () => {
    const rough = { strength: 30, size: 64, seed: 1 };
    const path = { ...PATH, width: 64, side: 64, amount: 100, rough };
    const flipped = { ...path, flip: true };
    expect(heightAt(40, 50, [path])).not.toBeCloseTo(
      heightAt(40, -50, [path]),
      0,
    );
    expect(heightAt(40, 50, [path])).toBeCloseTo(
      heightAt(40, -50, [flipped]),
      5,
    );
  });
});

describe("a group", () => {
  const river: Path = { ...PATH, group: "g", amount: -20, side: 100 };
  const other: Path = {
    ...river,
    id: "q",
    points: [at(50, -50), at(50, 50)],
  };

  it("adds its amount once where it overlaps itself", () => {
    expect(heightAt(50, 0, [river, other])).toBeCloseTo(30, 1);
    const alone = [river, other].map(({ group: _, ...one }) => one as Path);
    expect(heightAt(50, 0, alone)).toBeCloseTo(10, 1);
  });

  it("has the targets by their shares, whichever is first", () => {
    const up = { ...RAMP, group: "g" };
    const down = {
      ...{ ...up, id: "b" },
      from: { ...up.to, height: 10 },
      to: { ...up.from, height: 110 },
    };
    // At 200 both want 60 and at 250 one wants 85 and the other 35.
    for (const both of [
      [up, down],
      [down, up],
    ]) {
      expect(heightAt(200, 100, both)).toBeCloseTo(60, 1);
      expect(heightAt(250, 100, both)).toBeCloseTo(60, 1);
    }
    // Beside them, each has half a share.
    expect(heightAt(250, 148, [up, down])).toBeCloseTo(55, 1);
  });

  it("is laid at the place of its first member, also in a part of the map", () => {
    const far = { ...river, points: [at(-900, 0), at(-800, 0)] };
    const level: Path = { ...PATH, id: "l", mode: "level", height: 0 };
    // The level path is over the group, though `other` comes after it.
    expect(heightAt(50, 0, [far, level, other])).toBeCloseTo(0, 1);
    expect(heightAt(50, 0, [level, other])).toBeCloseTo(-20, 1);
  });

  it("leaves a member out that leaves the ground", () => {
    const none: Path = { ...river, id: "n", mode: "none" };
    const level: Path = { ...PATH, id: "l", mode: "level", height: 0 };
    expect(heightAt(50, 0, [none, level, other])).toBeCloseTo(-20, 1);
  });
});

it("stops at the range, and does nothing to a map without one", () => {
  const steep = { ...RAMP, to: { ...RAMP.to, height: 900 } };
  expect(heightAt(300, 100, [steep])).toBeCloseTo(HIGH, 3);
  const words = new Uint16Array(9).fill(7);
  const grid = { width: 3, height: 3 };
  layLandforms(words, grid, { low: 5, high: 5 }, [{ ...RAMP, from: at(0, 0) }]);
  expect([...words]).toEqual(Array(9).fill(7));
});

it("does nothing with both ends at one place", () => {
  expect(
    heightAt(100, 100, [{ ...RAMP, to: { ...RAMP.from, height: 99 } }]),
  ).toBeCloseTo(50, 1);
});

it("has the slope that its angle says", () => {
  expect(rampAngle(RAMP)).toBeCloseTo((Math.atan(0.5) * 180) / Math.PI, 9);
  const rise = heightAt(260, 100, [RAMP]) - heightAt(140, 100, [RAMP]);
  expect(rise / 120).toBeCloseTo(0.5, 3);
});

describe("a drag", () => {
  const grid = { width: 129, height: 129 };
  const ground = heightsOf(
    {
      ...grid,
      words: Uint16Array.from(
        { length: 129 * 129 },
        (_, n) => 20000 + ((n * 7919) % 9000),
      ),
    },
    LOW,
    HIGH,
  );
  const other: Landform = {
    ...PATH,
    id: "p",
    amount: 40,
    points: [at(500, 60), at(200, 700)],
  };
  const fresh = (landforms: Landform[]) => {
    const words = ground.words.slice();
    layLandforms(words, grid, { low: LOW, high: HIGH }, landforms);
    return words;
  };
  const moved = (x: number): Ramp => ({ ...RAMP, to: { ...RAMP.to, x } });

  it("gives what laying everything new gives, and the same when it moves back", () => {
    const heights = new LandformHeights(ground);
    const first = heights.update([RAMP, other]).words.slice();
    expect(first).toEqual(fresh([RAMP, other]));
    for (const x of [420, 640, 90])
      expect(heights.update([moved(x), other]).words).toEqual(
        fresh([moved(x), other]),
      );
    expect(heights.update([RAMP, other]).words).toEqual(first);
    expect(heights.update([other]).words).toEqual(fresh([other]));
    expect(heights.update([]).words).toEqual(ground.words);
  });

  it("touches no sample outside the ground that is and was covered", () => {
    const heights = new LandformHeights(ground);
    const { words } = heights.update([RAMP, other]);
    // A mark that nothing puts there, far from the ramp and under the path.
    words[60 * 129 + 40] = 1;
    const inside = landformRect(RAMP, grid);
    expect(inside && inside.z1 < 60).toBe(true);
    heights.update([moved(420), other]);
    expect(words[60 * 129 + 40]).toBe(1);
  });
});
