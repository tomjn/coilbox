import { describe, expect, it } from "vitest";
import type { Extension, MirrorKeep } from "./bindings";
import type { MapPoint } from "./mapDoc";
import { type KeepRule, keptSide, sidesOf } from "./mirrorPlaced";
import { resizedBy } from "./resizePlaced";
import type { Side } from "./resizeSides";
import {
  copiedChanges,
  mirroredChanges,
  movedChanges,
  newSquares,
} from "./sculptedEdits";
import { type Samples, squareOf, withSquares } from "./strokeHeights";
import { mirrored, type NamedSymmetry, ringOf, SYMMETRIES } from "./symmetry";

/** The samples of a map of so many units. */
const samplesOf = (columns: number, rows: number): Samples => ({
  width: columns * 64 + 1,
  height: rows * 64 + 1,
});
const fill = (
  { width, height }: Samples,
  value: (x: number, z: number) => number,
) =>
  Int32Array.from({ length: width * height }, (_, at) =>
    value(at % width, Math.floor(at / width)),
  );
/** Another value for each sample, and none of them 0. */
const everywhere = (map: Samples) =>
  fill(map, (x, z) => (z * 1000 + x + 1) * (x % 2 ? -1 : 1));
const at = (changes: Int32Array, { width }: Samples, x: number, z: number) =>
  changes[z * width + x];
const NONE = { west: 0, east: 0, north: 0, south: 0 };

describe("the changes on a map of another size", () => {
  const FROM = samplesOf(3, 2);
  const size = { width: 3 * 512, height: 2 * 512 };
  const before = everywhere(FROM);
  const resize = (units: Partial<Record<Side, number>>) => {
    const resized = resizedBy(size, { ...NONE, ...units });
    const to = samplesOf(resized.to.width / 512, resized.to.height / 512);
    return { resized, to, after: movedChanges(before, FROM, resized) };
  };

  it.each<Partial<Record<Side, number>>>([
    { west: 2 },
    { east: 2 },
    { north: 2 },
    { south: 2 },
    { west: -1 },
    { east: -1 },
    { north: -1 },
    { south: -1 },
    { west: 1, east: -2, north: -1, south: 3 },
  ])("are on the same ground and nowhere else with %o", (units) => {
    const { to, after } = resize(units);
    const { west, north } = { ...NONE, ...units };
    expect(after).toEqual(
      fill(to, (x, z) => {
        const [ox, oz] = [x - west * 64, z - north * 64];
        const wasThere =
          ox >= 0 && oz >= 0 && ox < FROM.width && oz < FROM.height;
        return wasThere ? at(before, FROM, ox, oz) : 0;
      }),
    );
  });

  it("do not come back on ground that is cut off and added again", () => {
    const cut = resize({ east: -1, north: -1 });
    const back = resizedBy(cut.resized.to, { ...NONE, east: 1, north: 1 });
    expect(movedChanges(cut.after, cut.to, back)).toEqual(
      fill(FROM, (x, z) => (x <= 128 && z >= 64 ? at(before, FROM, x, z) : 0)),
    );
  });
});

describe("the squares to write", () => {
  const FROM = samplesOf(3, 3);
  const size = { width: 1536, height: 1536 };

  it("are not those that only have another key", () => {
    const grown = resizedBy(size, { ...NONE, west: 1 });
    const changes = fill(FROM, (x, z) =>
      x === z && [0, 130, 192].includes(x) ? 5 : 0,
    );
    const { kept, changed } = newSquares(
      { changes, map: FROM, names: { "0,0": "a", "2,2": "b", "3,3": "c" } },
      {
        changes: movedChanges(changes, FROM, grown),
        map: samplesOf(4, 3),
        by: grown.by,
      },
    );
    expect(kept).toEqual({ "1,0": "a", "3,2": "b" });
    // Its file could hold more than is on the map.
    expect([...changed.keys()]).toEqual(["4,3"]);
    expect(changed.get("4,3")?.[0]).toBe(5);
  });

  it("are all with other values, but for those that have none", () => {
    const { kept, changed } = newSquares(
      {
        changes: fill(FROM, (x, z) => (x === 0 && z === 0 ? 5 : 0)),
        ...{ map: FROM, names: { "0,0": "a" } },
      },
      {
        changes: fill(FROM, (x, z) => (x === 70 && z === 0 ? 6 : 0)),
        map: FROM,
      },
    );
    expect(kept).toEqual({});
    expect([...changed.keys()]).toEqual(["1,0"]);
  });

  it("have no sample past the edge of a map that is cut", () => {
    const cut = resizedBy(size, { ...NONE, east: -1 });
    const before = everywhere(FROM);
    const { kept, changed } = newSquares(
      { changes: before, map: FROM, names: { "2,0": "a", "3,0": "b" } },
      {
        changes: movedChanges(before, FROM, cut),
        ...{ map: samplesOf(2, 3), by: cut.by },
      },
    );
    expect(kept).toEqual({});
    const edge = changed.get("2,0") as Int32Array;
    expect(edge[0]).toBe(at(before, FROM, 128, 0));
    expect(edge.filter((value) => value !== 0)).toHaveLength(64);
    expect(changed.has("3,0")).toBe(false);
  });

  it("give the changes again when they are read", () => {
    const map = samplesOf(1, 1);
    const changes = everywhere(map);
    const { changed } = newSquares(
      { changes: null, map, names: {} },
      { changes, map },
    );
    expect(changed.size).toBe(4);
    expect(changed.get("1,1")).toEqual(squareOf(changes, "1,1", map));
    expect(withSquares(null, changed, map)).toEqual(changes);
  });
});

describe("the changes on copies of the map", () => {
  const FROM = samplesOf(2, 2);
  const size = { width: 1024, height: 1024 };
  const before = everywhere(FROM);
  const old = (x: number, z: number) => at(before, FROM, x, z);

  it.each([
    ["mirrored", (x: number, z: number) => old(128 - x, z)],
    ["turned", (x: number, z: number) => old(128 - x, 128 - z)],
    ["repeated", (x: number, z: number) => old(x, z)],
  ] as const)("lie %s at the west, with none in the gap", (way, copied) => {
    const extension: Extension = {
      across: { side: "west", way, gap: 2 },
      down: null,
    };
    expect(copiedChanges(before, FROM, extension, size)).toEqual(
      fill(samplesOf(6, 2), (x, z) => {
        if (x >= 256) return old(x - 256, z);
        return x <= 128 ? copied(x, z) : 0;
      }),
    );
  });

  it("leave the map's own where a copy meets it", () => {
    const extension: Extension = {
      across: { side: "east", way: "repeated", gap: 0 },
      down: { side: "south", way: "repeated", gap: 0 },
    };
    expect(copiedChanges(before, FROM, extension, size)).toEqual(
      // As `Axis::at` in `layout.rs`: a sample on the line is the one before it.
      fill(samplesOf(4, 4), (x, z) =>
        old(x <= 128 ? x : x - 128, z <= 128 ? z : z - 128),
      ),
    );
  });
});

/** `samples` in `mirror.rs`, one line after the other. */
function asRust(
  before: Int32Array,
  { width: w, height: h }: Samples,
  symmetry: NamedSymmetry,
  keep: MirrorKeep,
  blend: number,
) {
  type Pixel = [number, number];
  const data = before.slice();
  const orbitOf = (x: number, y: number): Pixel[] => {
    const [mx, my] = [w - 1 - x, h - 1 - y];
    const others: Record<string, Pixel[]> = {
      eastWest: [[mx, y]],
      northSouth: [[x, my]],
      diagonal: [[y, x]],
      otherDiagonal: [[my, mx]],
      centre: [[mx, my]],
      bothMirrors: [
        [mx, y],
        [x, my],
        [mx, my],
      ],
      quarterTurn: [
        [my, x],
        [mx, my],
        [y, mx],
      ],
    };
    return [[x, y], ...others[symmetry]];
  };
  const doubled = ([x, y]: Pixel) => [2 * x - (w - 1), 2 * y - (h - 1)];
  const rank = ([a, b]: number[]) => {
    const side = {
      ...{ west: -a, east: a, north: -b, south: b },
      ...{ northEast: a - b, southWest: b - a },
      ...{ northWest: -a - b, southEast: a + b },
    }[keep];
    return [side, -b, -a];
  };
  const above = (one: number[], other: number[]) => {
    const n = one.findIndex((value, i) => value !== other[i]);
    return n >= 0 && one[n] > other[n];
  };
  const inside = (x: number, z: number) => {
    if (symmetry === "quarterTurn" || symmetry === "bothMirrors") {
      if (keep === "northEast") return Math.min(x, -z);
      if (keep === "southEast") return Math.min(x, z);
      return keep === "southWest" ? Math.min(-x, z) : Math.min(-x, -z);
    }
    const diagonal = Math.SQRT1_2;
    return {
      ...{ west: -x, east: x, north: -z, south: z },
      ...{ northEast: (x - z) * diagonal, southWest: (z - x) * diagonal },
      ...{ northWest: (-x - z) * diagonal, southEast: (x + z) * diagonal },
    }[keep];
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const orbit = orbitOf(x, y);
      const mine = rank(doubled([x, y]));
      if (orbit.some((p) => above(rank(doubled(p)), mine))) continue;
      const weights = orbit.map((p) => {
        if (blend === 0) return 0;
        const [a, b] = doubled(p);
        const far = inside((a / 2) * 8, (b / 2) * 8);
        const t = Math.min(1, Math.max(0, (far + blend) / (2 * blend)));
        return t * t * (3 - 2 * t);
      });
      const total = weights.reduce((sum, one) => sum + one, 0);
      let value = data[y * w + x];
      if (total > 0 && weights[0] < total) {
        const sum = orbit.reduce(
          (sum, [a, b], n) => sum + weights[n] * data[b * w + a],
          0,
        );
        value = Math.round(sum / total);
      }
      for (const [a, b] of orbit) data[b * w + a] = value;
    }
  return data;
}

const SIDES = SYMMETRIES.flatMap((symmetry) =>
  sidesOf(symmetry).map((keep): [NamedSymmetry, MirrorKeep] => [
    symmetry,
    keep,
  ]),
);
const ruleOf = (
  symmetry: NamedSymmetry,
  keep: MirrorKeep,
  { width, height }: Samples,
): KeepRule => ({
  ...{ symmetry, keep },
  ...{ worldWidth: (width - 1) * 8, worldHeight: (height - 1) * 8 },
});
const sliceOf = (
  sides: number,
  slice: number,
  { width, height }: Samples,
): KeepRule => ({
  ...{ symmetry: ringOf(sides), slice },
  ...{ worldWidth: (width - 1) * 8, worldHeight: (height - 1) * 8 },
});

describe("the changes made symmetric", () => {
  const MAP = { width: 9, height: 9 };
  /** The numbers of the tests in `mirror.rs`. */
  const before = fill(MAP, (x, z) => x * 700 + z * 37);
  const run = (symmetry: NamedSymmetry, keep: MirrorKeep, blend = 0) =>
    mirroredChanges(before, MAP, ruleOf(symmetry, keep, MAP), blend);

  it("are those of the kept side, by hand", () => {
    // Sample 8 has that of 0, and the column in the middle stays.
    expect([...run("eastWest", "west").slice(9, 18)]).toEqual([
      37, 737, 1437, 2137, 2837, 2137, 1437, 737, 37,
    ]);
    const quarter = run("quarterTurn", "northWest");
    // (1, 0) goes to (8, 1), (7, 8) and (0, 7).
    expect(at(quarter, MAP, 1, 0)).toBe(700);
    expect(at(quarter, MAP, 8, 1)).toBe(700);
    expect(at(quarter, MAP, 7, 8)).toBe(700);
    expect(at(quarter, MAP, 0, 7)).toBe(700);
    // On the line between two halves of a turn, the west is kept.
    const turned = run("centre", "north");
    expect(at(turned, MAP, 0, 4)).toBe(148);
    expect(at(turned, MAP, 8, 4)).toBe(148);
  });

  it.each(SIDES)(
    "are what `mirror.rs` makes of heights, %s keeping %s",
    (symmetry, keep) => {
      for (const blend of [0, 20])
        expect(run(symmetry, keep, blend)).toEqual(
          asRust(before, MAP, symmetry, keep, blend),
        );
    },
  );

  it.each(["eastWest", "northSouth", "bothMirrors", "centre"] as const)(
    "work on a map that is not square, %s",
    (symmetry) => {
      const map = { width: 17, height: 9 };
      const wide = everywhere(map);
      for (const keep of sidesOf(symmetry))
        expect(mirroredChanges(wide, map, ruleOf(symmetry, keep, map))).toEqual(
          asRust(wide, map, symmetry, keep, 0),
        );
    },
  );

  it.each(SIDES)(
    "take a sculpted corner to its copies and no further, %s keeping %s",
    (symmetry, keep) => {
      const map = samplesOf(1, 1);
      for (const cx of [0, 64])
        for (const cz of [0, 64]) {
          const corner = fill(map, (x, z) =>
            Math.max(0, 6 - Math.abs(x - cx) - Math.abs(z - cz)),
          );
          expect(
            mirroredChanges(corner, map, ruleOf(symmetry, keep, map)),
          ).toEqual(asRust(corner, map, symmetry, keep, 0));
        }
    },
  );

  it("are the same when they are symmetric already", () => {
    const once = run("quarterTurn", "southEast");
    const rule = ruleOf("quarterTurn", "southEast", MAP);
    expect(mirroredChanges(once, MAP, rule)).toEqual(once);
  });
});

describe("the changes made symmetric in a ring", () => {
  const placesOf = (p: MapPoint, sides: number, map: Samples) => {
    const [w, h] = [(map.width - 1) * 8, (map.height - 1) * 8];
    return [p, ...mirrored(p, ringOf(sides), w, h)];
  };

  it("put a hill of the kept slice at the place of each copy", () => {
    const map = samplesOf(4, 4);
    const top = { x: 1390, z: 520 };
    const hill = (p: MapPoint, to: MapPoint) =>
      6400 * Math.max(0, 1 - Math.hypot(p.x - to.x, p.z - to.z) / 200);
    const before = fill(map, (x, z) =>
      Math.round(hill({ x: x * 8, z: z * 8 }, top)),
    );
    const rule = sliceOf(5, 0, map);
    const after = mirroredChanges(before, map, rule);
    const tops = placesOf(top, 5, map);
    expect(tops).toHaveLength(5);
    let most = 0;
    after.forEach((value, n) => {
      const p = {
        x: (n % map.width) * 8,
        z: Math.floor(n / map.width) * 8,
      };
      const wanted = Math.max(...tops.map((one) => hill(p, one)));
      most = Math.max(most, Math.abs(value - wanted));
    });
    // Half of what the slope of 32 an elmo makes in a sample, at the point of the top.
    expect(most).toBeLessThan(128);
    expect(at(after, map, 174, 65)).toBe(at(before, map, 174, 65));
  });

  // Of 255 slices, one is narrower than a sample out to a long way from the middle.
  it.each([
    [3, 1],
    [16, 15],
    [255, 100],
  ])(
    "have nothing of the other slices of %i, also at the lines",
    (sides, slice) => {
      const map = samplesOf(2, 2);
      const rule = sliceOf(sides, slice, map);
      const isKept = (p: MapPoint) => keptSide(p, rule);
      const before = fill(map, (x, z) =>
        isKept({ x: x * 8, z: z * 8 }) ? 700 : -300,
      );
      const after = mirroredChanges(before, map, rule);
      // Ground whose source is outside the map keeps what it has.
      const wanted = fill(map, (x, z) =>
        placesOf({ x: x * 8, z: z * 8 }, sides, map).some(isKept) ? 700 : -300,
      );
      expect(after).toEqual(wanted);
      expect(wanted).toContain(-300);
    },
  );

  it("are those of a quarter turn with four slices", () => {
    const map = { width: 33, height: 33 };
    const before = everywhere(map);
    // Slice 3 is from west to north.
    const kept = ["northEast", "southEast", "southWest", "northWest"] as const;
    for (const [slice, keep] of kept.entries()) {
      const ring = mirroredChanges(before, map, sliceOf(4, slice, map));
      const quarter = mirroredChanges(
        ...([before, map, ruleOf("quarterTurn", keep, map)] as const),
      );
      // On the lines the two keep another end.
      const offLines = (all: Int32Array) =>
        [...all].filter((_, n) => n % 33 !== 16 && Math.floor(n / 33) !== 16);
      expect(offLines(ring)).toEqual(offLines(quarter));
    }
  });

  it("have no step at the lines with a blend", () => {
    const map = samplesOf(4, 4);
    const middle = (map.width - 1) / 2;
    const steps = (blend: number, sides: number) => {
      const rule = sliceOf(sides, 1, map);
      const before = fill(map, (x, z) =>
        // Higher with every step round the slice, so its two lines do not meet.
        Math.round(
          ((Math.atan2(x - middle, middle - z) + 2 * Math.PI) % (2 * Math.PI)) *
            1000,
        ),
      );
      const after = mirroredChanges(before, map, rule, blend);
      let most = 0;
      for (let z = 1; z < map.height; z++)
        for (let x = 1; x < map.width; x++) {
          const away = Math.hypot(x - middle, z - middle);
          // Out to where every place has a source on the map.
          if (away < middle / 2 || away > middle - 1) continue;
          const here = at(after, map, x, z);
          most = Math.max(
            most,
            Math.abs(here - at(after, map, x - 1, z)),
            Math.abs(here - at(after, map, x, z - 1)),
          );
        }
      return most;
    };
    for (const sides of [3, 5]) {
      const height = (2000 * Math.PI) / sides;
      expect(steps(0, sides)).toBeGreaterThan(height * 0.9);
      // The blend is steepest at the line, with 3 quarters of the step in its width.
      expect(steps(200, sides)).toBeLessThan((height * 0.75 * 8) / 200 + 30);
    }
  });
});
