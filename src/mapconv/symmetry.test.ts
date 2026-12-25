import { describe, expect, it } from "vitest";

import {
  asSymmetry,
  axisOf,
  effective,
  mirrored,
  mirroredFeature,
  mirroredMarks,
  SYMMETRIES,
  type Symmetry,
  usable,
} from "./symmetry";

const SQUARE = { w: 1000, h: 1000 };
const WIDE = { w: 2000, h: 1000 };

const at = (s: Symmetry, x: number, z: number, size = SQUARE) =>
  mirrored({ x, z }, s, size.w, size.h);

describe("mirrored on a square map", () => {
  it("gives nothing for none", () => {
    expect(at("none", 300, 200)).toEqual([]);
  });

  it("reflects left to right across the vertical axis", () => {
    expect(at("eastWest", 300, 200)).toEqual([{ x: 700, z: 200 }]);
  });

  it("reflects top to bottom across the horizontal axis", () => {
    expect(at("northSouth", 300, 200)).toEqual([{ x: 300, z: 800 }]);
  });

  it("reflects across the diagonal from the north west corner", () => {
    expect(at("diagonal", 300, 200)).toEqual([{ x: 200, z: 300 }]);
  });

  it("reflects across the diagonal from the north east corner", () => {
    expect(at("otherDiagonal", 300, 200)).toEqual([{ x: 800, z: 700 }]);
  });

  it("turns half a turn about the centre", () => {
    expect(at("centre", 300, 200)).toEqual([{ x: 700, z: 800 }]);
  });

  it("gives three copies for a quarter turn, a quarter turn apart", () => {
    expect(at("quarterTurn", 300, 200)).toEqual([
      { x: 800, z: 300 },
      { x: 700, z: 800 },
      { x: 200, z: 700 },
    ]);
  });

  it("keeps every copy as far from the centre as the original", () => {
    const from = Math.hypot(300 - 500, 200 - 500);
    for (const copy of at("quarterTurn", 300, 200)) {
      expect(Math.hypot(copy.x - 500, copy.z - 500)).toBeCloseTo(from);
    }
  });
});

describe("mirrored on a wide map", () => {
  it("still mirrors left to right and top to bottom", () => {
    expect(at("eastWest", 300, 200, WIDE)).toEqual([{ x: 1700, z: 200 }]);
    expect(at("northSouth", 300, 200, WIDE)).toEqual([{ x: 300, z: 800 }]);
  });

  it("still turns half a turn", () => {
    expect(at("centre", 300, 200, WIDE)).toEqual([{ x: 1700, z: 800 }]);
  });

  it("gives nothing for the kinds that need a square map", () => {
    for (const s of ["diagonal", "otherDiagonal", "quarterTurn"] as const) {
      expect(at(s, 300, 200, WIDE)).toEqual([]);
    }
  });

  it("gives nothing for a square kind when the size is not known", () => {
    expect(at("diagonal", 300, 200, { w: 0, h: 0 })).toEqual([]);
  });
});

describe("a point on the axis", () => {
  it("is its own copy, so gives none", () => {
    expect(at("eastWest", 500, 200)).toEqual([]);
    expect(at("northSouth", 300, 500)).toEqual([]);
    expect(at("diagonal", 400, 400)).toEqual([]);
    expect(at("otherDiagonal", 300, 700)).toEqual([]);
    expect(at("eastWest", 1000, 200, WIDE)).toEqual([]);
  });

  it("is the centre, for a turn", () => {
    expect(at("centre", 500, 500)).toEqual([]);
    expect(at("quarterTurn", 500, 500)).toEqual([]);
  });

  it("gives only the copy off the axis when it is on one of two", () => {
    // On the vertical axis, but a half turn moves it across.
    expect(at("centre", 500, 200)).toEqual([{ x: 500, z: 800 }]);
  });
});

/** The way a heading faces, as the engine reads it. */
const facing = (rot: number) => ({
  x: Math.sin((rot * Math.PI) / 180),
  z: Math.cos((rot * Math.PI) / 180),
});

describe("mirroredFeature", () => {
  const feature = { x: 300, z: 200, rot: 30 };

  it("mirrors a heading as each kind turns or reflects it", () => {
    const rots = (s: Symmetry) =>
      mirroredFeature(feature, s, SQUARE.w, SQUARE.h).map((c) => c.rot);
    expect(rots("none")).toEqual([]);
    expect(rots("eastWest")).toEqual([330]);
    expect(rots("northSouth")).toEqual([150]);
    expect(rots("diagonal")).toEqual([60]);
    expect(rots("otherDiagonal")).toEqual([240]);
    expect(rots("centre")).toEqual([210]);
    expect(rots("quarterTurn")).toEqual([300, 210, 120]);
  });

  it("puts each copy at the position `mirrored` gives", () => {
    for (const s of SYMMETRIES) {
      const copies = mirroredFeature(feature, s, SQUARE.w, SQUARE.h);
      expect(copies.map(({ x, z }) => ({ x, z }))).toEqual(
        at(s, feature.x, feature.z),
      );
    }
  });

  it("faces each copy the way the original's nose maps to", () => {
    // A point a little way in front of the feature is carried to the copy's
    // front by the same fold, so the copy faces from its place to there.
    const reach = 10;
    for (const s of SYMMETRIES) {
      for (const rot of [0, 30, 90, 135, 270]) {
        const f = { x: 300, z: 200, rot };
        const d = facing(rot);
        const nose = { x: f.x + d.x * reach, z: f.z + d.z * reach };
        const copies = mirroredFeature(f, s, SQUARE.w, SQUARE.h);
        const noses = mirrored(nose, s, SQUARE.w, SQUARE.h);
        expect(noses).toHaveLength(copies.length);
        copies.forEach((copy, i) => {
          const want = {
            x: (noses[i].x - copy.x) / reach,
            z: (noses[i].z - copy.z) / reach,
          };
          expect(facing(copy.rot).x).toBeCloseTo(want.x);
          expect(facing(copy.rot).z).toBeCloseTo(want.z);
        });
      }
    }
  });

  it("keeps the heading between 0 and 360", () => {
    const [copy] = mirroredFeature(
      { x: 300, z: 200, rot: -45 },
      "eastWest",
      SQUARE.w,
      SQUARE.h,
    );
    expect(copy.rot).toBe(45);
    const [turned] = mirroredFeature(
      { x: 300, z: 200, rot: 450 },
      "centre",
      SQUARE.w,
      SQUARE.h,
    );
    expect(turned.rot).toBe(270);
  });

  it("gives no copy for a feature on the axis", () => {
    expect(
      mirroredFeature({ x: 500, z: 200, rot: 30 }, "eastWest", 1000, 1000),
    ).toEqual([]);
  });

  it("gives nothing for a kind the map's shape rules out", () => {
    expect(mirroredFeature(feature, "quarterTurn", WIDE.w, WIDE.h)).toEqual([]);
  });
});

describe("which kinds a map can use", () => {
  it("allows the diagonals and the quarter turn only on a square map", () => {
    for (const s of ["diagonal", "otherDiagonal", "quarterTurn"] as const) {
      expect(usable(s, 1000, 1000)).toBe(true);
      expect(usable(s, 2000, 1000)).toBe(false);
      expect(usable(s, 0, 0)).toBe(false);
    }
    for (const s of ["none", "eastWest", "northSouth", "centre"] as const) {
      expect(usable(s, 2000, 1000)).toBe(true);
    }
  });

  it("applies none in place of a kind the map cannot use", () => {
    expect(effective("diagonal", 2000, 1000)).toBe("none");
    expect(effective("diagonal", 1000, 1000)).toBe("diagonal");
    expect(effective("eastWest", 2000, 1000)).toBe("eastWest");
  });

  it("reads a saved name, and takes one it does not know as none", () => {
    for (const s of SYMMETRIES) expect(asSymmetry(s)).toBe(s);
    expect(asSymmetry("hexagonal")).toBe("none");
    expect(asSymmetry("")).toBe("none");
  });
});

describe("axisOf", () => {
  it("draws a vertical line down a left to right mirror", () => {
    expect(axisOf("eastWest", 2000, 1000)).toEqual({
      lines: [
        [
          { x: 1000, z: 0 },
          { x: 1000, z: 1000 },
        ],
      ],
      centre: null,
    });
  });

  it("draws a horizontal line across a top to bottom mirror", () => {
    expect(axisOf("northSouth", 2000, 1000).lines).toEqual([
      [
        { x: 0, z: 500 },
        { x: 2000, z: 500 },
      ],
    ]);
  });

  it("draws each diagonal corner to corner", () => {
    expect(axisOf("diagonal", 1000, 1000).lines).toEqual([
      [
        { x: 0, z: 0 },
        { x: 1000, z: 1000 },
      ],
    ]);
    expect(axisOf("otherDiagonal", 1000, 1000).lines).toEqual([
      [
        { x: 1000, z: 0 },
        { x: 0, z: 1000 },
      ],
    ]);
  });

  it("marks the centre for a half or quarter turn, with no line", () => {
    for (const s of ["centre", "quarterTurn"] as const) {
      expect(axisOf(s, 1000, 1000)).toEqual({
        lines: [],
        centre: { x: 500, z: 500 },
      });
    }
  });

  it("draws nothing for none, an unusable kind or an unknown size", () => {
    const nothing = { lines: [], centre: null };
    expect(axisOf("none", 1000, 1000)).toEqual(nothing);
    expect(axisOf("diagonal", 2000, 1000)).toEqual(nothing);
    expect(axisOf("eastWest", 0, 0)).toEqual(nothing);
  });

  it("lies on the points that are their own copy", () => {
    for (const s of [
      "eastWest",
      "northSouth",
      "diagonal",
      "otherDiagonal",
    ] as const) {
      const [[a, b]] = axisOf(s, 1000, 1000).lines;
      for (const k of [0, 0.25, 0.5, 1]) {
        const p = { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
        expect(mirrored(p, s, 1000, 1000)).toEqual([]);
      }
    }
  });
});

describe("both mirrors at once", () => {
  const W = 1000;
  const H = 600;
  it("gives three copies, and one of each where two land in one place", () => {
    const at = (x: number, z: number) =>
      mirrored({ x, z }, "bothMirrors", W, H).map((p) => [p.x, p.z]);
    expect(at(100, 200)).toEqual([
      [900, 200],
      [100, 400],
      [900, 400],
    ]);
    expect(at(500, 200)).toEqual([[500, 400]]);
    expect(at(100, 300)).toEqual([[900, 300]]);
    expect(at(500, 300)).toEqual([]);
  });

  it("keeps the headings and the marks in the order of the copies", () => {
    const marks = [{ picture: "p", x: 5, z: 7 }];
    const both = (x: number) => ({
      rot: mirroredFeature({ x, z: 200, rot: 30 }, "bothMirrors", W, H).map(
        (copy) => copy.rot,
      ),
      marks: mirroredMarks({ x, z: 200, marks }, "bothMirrors", W, H).map(
        (all) => all?.map((mark) => [mark.x, mark.z]),
      ),
    });
    expect(both(100)).toEqual({
      rot: [330, 150, 210],
      marks: [[[-5, 7]], [[5, -7]], [[-5, -7]]],
    });
    expect(both(500)).toEqual({ rot: [150], marks: [[[5, -7]]] });
  });

  it("works on any shape of map, and draws both axes", () => {
    expect(usable("bothMirrors", W, H)).toBe(true);
    expect(axisOf("bothMirrors", W, H).lines).toHaveLength(2);
  });
});
