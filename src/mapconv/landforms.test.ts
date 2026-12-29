import { describe, expect, it } from "vitest";
import {
  edgeNoise,
  fall,
  heightUnder,
  LandformHeights,
  layLandforms,
  pathPieces,
  pathSides,
  rampAngle,
} from "./landforms";
import type { Landform, MapPoint, Path, Ramp } from "./mapDoc";
import { heightsOf } from "./playability";
import { heightOn } from "./strokeHeights";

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

describe("the rough edge at a joint of two pieces", () => {
  const rough = { strength: 30, size: 64, seed: 1 };
  const path = { ...PATH, width: 64, side: 64, amount: 100, rough };
  // The first piece is along a row of samples.
  const start = at(200, 504);
  const corner = at(520, 504);
  const words = (landform: Path) => {
    const on = new Uint16Array(129 * 129).fill(32768);
    const grid = { width: 129, height: 129 };
    layLandforms(on, grid, { low: LOW, high: HIGH }, [landform]);
    return on;
  };

  it.each([
    ["less than 90 degrees to the right", at(720, 700)],
    ["less than 90 degrees to the left", at(720, 300)],
    ["more than 90 degrees to the right", at(320, 700)],
    ["more than 90 degrees to the left", at(320, 300)],
  ])("is mirrored on a copy where it turns %s", (_, end) => {
    const points = [start, corner, end];
    const own = words({ ...path, points });
    const copy = words({
      ...path,
      points: points.map((one) => ({ ...one, x: 1024 - one.x })),
      flip: true,
    });
    const apart = own.map((word, n) => {
      const x = n % 129;
      return Math.abs(word - copy[n - x + 128 - x]);
    });
    expect(Math.max(...apart)).toBeLessThanOrEqual(1);
  });

  it.each([
    ["right", at(320, 700)],
    ["left", at(320, 300)],
  ])(
    "has no step where it turns by more than 90 degrees to the %s",
    (_, end) => {
      const points = [start, corner, end];
      // In line with the first piece, past the corner.
      const beside = [-0.01, 0.01].map((z) =>
        heightAt(corner.x + 60, corner.z + z, [{ ...path, points }]),
      );
      expect(Math.abs(beside[0] - beside[1])).toBeLessThan(0.1);
    },
  );

  it("is on the side of the sample where a straight path only seems to turn", () => {
    // The pieces are 9.6 by 12.8 elmos, which has no exact number.
    const on = words({ ...path, points: [at(0, 0), at(480, 640)] });
    for (let s = 80; s < 800; s += 80)
      for (const a of [-40, 40]) {
        const share = fall(8 + rough.strength * edgeNoise(s, a, rough), 64);
        const [x, z] = [(s * 3 - a * 4) / 40, (s * 4 + a * 3) / 40];
        if (x < 0 || z < 0) continue;
        const height = LOW + (on[z * 129 + x] / 65535) * (HIGH - LOW);
        expect(height).toBeCloseTo(100 * share, 1);
      }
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
    words[80 * 129 + 28] = 1;
    heights.update([moved(420), other]);
    expect(words[80 * 129 + 28]).toBe(1);
  });

  describe("of a point of a path", () => {
    const line = [
      at(100, 100, 10),
      at(300, 180, 60),
      at(500, 90, -40),
      at(700, 300, 20),
      at(420, 520, 90),
      at(640, 760, 0),
      at(900, 900, 30),
    ];
    const rough = { strength: 20, size: 60, seed: 3 };
    const long: Path = { ...PATH, curved: true, points: line, amount: 30 };
    const dragged = (path: Path, n: number, x: number, z: number): Path => ({
      ...path,
      points: path.points.map((one, k) => (k === n ? { ...one, x, z } : one)),
    });

    it.each<[string, Partial<Path>]>([
      ["a curve", {}],
      ["straight parts", { curved: false }],
      ["heights to follow", { mode: "follow" }],
      ["a rough edge", { rough }],
      ["a rough edge and flip", { rough, flip: true, mode: "follow" }],
      [
        "a wide point",
        {
          points: line.map((one, n) =>
            n === 3 ? { ...one, width: 200 } : one,
          ),
        },
      ],
    ])("gives what laying all of it gives, with %s", (_, over) => {
      const path = { ...long, ...over };
      const heights = new LandformHeights(ground);
      heights.update([path, RAMP]);
      for (const [n, x, z] of [
        [0, 40, 300],
        [2, 520, 200],
        [3, 760, 380],
        [6, 700, 1000],
      ]) {
        const next = dragged(path, n, x, z);
        heights.update([next, RAMP]);
        if (heights.isBehind) heights.catchUp();
        expect(heights.isBehind).toBe(false);
        expect(heights.update([next, RAMP]).words).toEqual(fresh([next, RAMP]));
      }
    });

    it("is behind only past the drag, and only with a rough edge", () => {
      const heights = new LandformHeights(ground);
      heights.update([long]);
      heights.update([dragged(long, 1, 300, 240)]);
      expect(heights.isBehind).toBe(false);
      const path = { ...long, rough };
      heights.update([path]);
      const next = dragged(path, 1, 300, 240);
      const { words } = heights.update([next]);
      expect(heights.isBehind).toBe(true);
      const whole = fresh([next]);
      // The first square has the point in it. The path ends in the one across from it.
      const isAlike = (from: number) =>
        words.every((word, n) => {
          const [x, z] = [n % 129, Math.floor(n / 129)];
          const isIn = x >= from && x < from + 64 && z >= from && z < from + 64;
          return !isIn || word === whole[n];
        });
      expect(isAlike(0)).toBe(true);
      expect(isAlike(64)).toBe(false);
      expect(heights.catchUp().words).toEqual(whole);
    });
  });

  it("gives a part of a map what it gives all of it", () => {
    const rough = { strength: 20, size: 60, seed: 3 };
    const path = { ...other, rough, curved: true, width: 90 };
    const whole = fresh([path, RAMP]);
    const words = ground.words.slice();
    const within = { x0: 10, z0: 5, x1: 100, z1: 90 };
    const range = { low: LOW, high: HIGH };
    layLandforms(words, grid, range, [path, RAMP], within);
    const isWrong = words.some((word, n) => {
      const [x, z] = [n % 129, Math.floor(n / 129)];
      const isIn = x >= 10 && x < 100 && z >= 5 && z < 90;
      return word !== (isIn ? whole : ground.words)[n];
    });
    expect(isWrong).toBe(false);
  });

  it("has the height under some of them, and leaves the map alone", () => {
    const words = ground.words.slice();
    const path = { ...other, points: [at(0, 1024), at(1024, 1024)] };
    const [x, z] = [203, 101];
    const laid = heightsOf({ ...grid, words: fresh([RAMP]) }, LOW, HIGH);
    expect(heightUnder(ground, [RAMP], { x, z })).toBe(
      heightOn(laid.words, laid, { x, z }),
    );
    // On the last corner of the map.
    const corner = { x: 1024, z: 1024 };
    const bare = heightOn(words, ground, corner);
    expect(heightUnder(ground, [path], corner)).toBeCloseTo(bare + 40, 1);
    expect(heightUnder(ground, [], corner)).toBe(bare);
    expect(ground.words).toEqual(words);
  });
});

describe("the lines round a path", () => {
  const awayFrom = (path: Path) => (place: MapPoint) =>
    Math.min(
      ...pathPieces(path).pieces.map(({ from, to, length }) => {
        const [dx, dz] = [to.x - from.x, to.z - from.z];
        const [px, pz] = [place.x - from.x, place.z - from.z];
        const t = Math.min(
          1,
          Math.max(0, (px * dx + pz * dz) / (length * length)),
        );
        return Math.hypot(px - dx * t, pz - dz * t);
      }),
    );

  it.each([
    ["a tight bend", [at(100, 100), at(500, 100), at(520, 300), at(160, 260)]],
    ["a turn back", [at(100, 100), at(900, 100), at(300, 200)]],
    [
      "a crossing",
      [at(100, 500), at(900, 500), at(900, 900), at(500, 900), at(500, 100)],
    ],
  ])("are half its width away, also with %s", (_, points) => {
    const path: Path = { ...PATH, points, curved: true, width: 160 };
    const away = pathSides(path).map(({ from }) => awayFrom(path)(from));
    expect(away.length).toBeGreaterThan(60);
    expect(Math.max(...away)).toBeLessThan(80.01);
    expect(Math.min(...away)).toBeGreaterThan(65);
  });
});
