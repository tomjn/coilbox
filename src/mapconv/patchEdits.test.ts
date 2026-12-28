import { describe, expect, it } from "vitest";
import {
  emptyMapDoc,
  type MapDoc,
  type MapPatch,
  type MapPoint,
} from "./mapDoc";
import {
  addPatch,
  changedPatch,
  changePatch,
  deletePatch,
  flattenPatch,
  foldedPatch,
  hasPatchHeights,
  largestSide,
  type MapSides,
  patchAt,
  patchCopies,
  patchCorners,
  raisePatches,
  reorderPatch,
  turnPatch,
} from "./patchEdits";
import { copyFolds, SYMMETRIES } from "./symmetry";
import {
  ANTICLOCKWISE,
  CLOCKWISE,
  NORTH_TO_SOUTH,
  SYMMETRY_WAYS,
  turnOf,
  UNTURNED,
  WEST_TO_EAST,
} from "./tileTurn";

const MAP = { width: 2048, height: 1024 };
const patch = (id: string, over: Partial<MapPatch> = {}): MapPatch => ({
  id,
  name: id,
  picture: `.patches/${id}.png`,
  x: 500,
  z: 300,
  sizeX: 200,
  sizeZ: 100,
  angle: 0,
  blend: 32,
  ...over,
});
const ids = (doc: { patches?: MapPatch[] }) => doc.patches?.map(({ id }) => id);

describe("addPatch", () => {
  const photo = { name: "Road", picture: ".patches/a.png" };

  it("puts a picture on top at its own size, on whole elmos", () => {
    const doc = { ...emptyMapDoc(), patches: [patch("under")] };
    const picture = { ...photo, width: 301, height: 200 };
    const { doc: next, id } = addPatch(doc, picture, { x: 700.3, z: 90 }, MAP);
    expect(ids(next)).toEqual(["under", id]);
    // The corner is at 550, so the middle of an odd side is half an elmo on.
    expect(next.patches?.[1]).toEqual({
      ...photo,
      id,
      x: 700.5,
      z: 90,
      sizeX: 301,
      sizeZ: 200,
      angle: 0,
      blend: 32,
    });
  });

  it("makes a picture that is wider than the map fit it, in its own shape", () => {
    const picture = { ...photo, width: 4096, height: 512 };
    const { doc } = addPatch(emptyMapDoc(), picture, { x: 1024, z: 512 }, MAP);
    expect(doc.patches?.[0]).toMatchObject({ sizeX: 2048, sizeZ: 256 });
  });
});

describe("changedPatch", () => {
  it("snaps the corner while the patch lies along the map", () => {
    const odd = patch("a", { sizeX: 201, sizeZ: 100 });
    expect(changedPatch(odd, { x: 40.2, z: 40.2 }, MAP)).toMatchObject({
      x: 40.5,
      z: 40,
    });
    // The odd side runs from north to south now.
    const turned = { x: 40.2, z: 40.2, angle: 90 };
    expect(changedPatch(odd, turned, MAP)).toMatchObject({ x: 40, z: 40.5 });
  });

  it("snaps the middle at any other angle", () => {
    const odd = patch("a", { sizeX: 201, angle: 30 });
    expect(changedPatch(odd, { x: 40.2, z: 40.7 }, MAP)).toMatchObject({
      x: 40,
      z: 41,
    });
  });

  it.each([
    [200, 150],
    [200, 200],
    [256, 256],
    [301, 301],
    [64, 73],
  ])("ends where it began after a whole turn at %i by %i", (sizeX, sizeZ) => {
    const start = changedPatch(
      patch("a", { sizeX, sizeZ }),
      { x: 700.3, z: 410.8 },
      MAP,
    );
    for (const by of [15, 90]) {
      let turned = start;
      for (let angle = by; angle <= 360; angle += by)
        turned = changedPatch(turned, { angle }, MAP);
      expect(turned).toEqual(start);
    }
  });

  it("keeps the middle on the map, the angle in a turn and the size above 0", () => {
    const change = { x: -900, z: 5000, angle: -90, sizeX: 0.2, blend: -4 };
    expect(changedPatch(patch("a"), change, MAP)).toMatchObject({
      x: 0,
      // The corner is on a whole elmo, which can take the middle half of one over.
      z: 1024.5,
      angle: 270,
      sizeX: 1,
      sizeZ: 100,
      blend: 0,
    });
  });

  it("leaves a middle that is off the map where it is until it is moved", () => {
    const off = patch("a", { x: -40, z: 1050 });
    for (const change of [{ blend: 8 }, { angle: 90 }, { sizeX: 300 }])
      expect(changedPatch(off, change, MAP)).toMatchObject({ x: -40, z: 1050 });
    expect(changedPatch(off, { x: -30 }, MAP)).toMatchObject({ x: 0, z: 1050 });
  });

  it("snaps one with heights to the samples of the map", () => {
    const raised = patch("a", { heights: "h.png", low: 0, high: 9 });
    expect(changedPatch(raised, { x: 105, z: 57 }, MAP)).toMatchObject({
      x: 108,
      z: 58,
    });
    const turned = { x: 105, z: 57, angle: 45 };
    expect(changedPatch(raised, turned, MAP)).toMatchObject({ x: 104, z: 56 });
    // One that is given a heightmap goes to them, and one that is turned stays.
    const odd = patch("a", { x: 105, z: 57 });
    expect(changedPatch(odd, { heights: "h.png" }, MAP)).toMatchObject({
      x: 108,
      z: 58,
    });
    const side = patch("a", { x: 108, z: 58, heights: "h.png" });
    for (const angle of [45, 90])
      expect(changedPatch(side, { angle }, MAP)).toEqual({ ...side, angle });
  });

  it("keeps a field that a later coilbox wrote", () => {
    const later = { ...patch("a"), since: 3 };
    expect(changedPatch(later, { x: 100 }, MAP)).toEqual({ ...later, x: 100 });
  });
});

describe("the list of patches", () => {
  const doc = {
    ...emptyMapDoc(),
    patches: [patch("a"), patch("b"), patch("c")],
  };

  it("changes one patch alone", () => {
    const next = changePatch(doc, "b", { angle: 45 }, MAP);
    expect(next.patches?.map(({ angle }) => angle)).toEqual([0, 45, 0]);
  });

  it("moves one up or down, and no further than the ends", () => {
    expect(ids(reorderPatch(doc, "a", 1, MAP))).toEqual(["b", "a", "c"]);
    expect(ids(reorderPatch(doc, "c", -1, MAP))).toEqual(["a", "c", "b"]);
    expect(reorderPatch(doc, "c", 1, MAP)).toBe(doc);
    expect(reorderPatch(doc, "a", -1, MAP)).toBe(doc);
    expect(reorderPatch(doc, "gone", 1, MAP)).toBe(doc);
  });

  it("is gone from the document with its last patch", () => {
    expect(ids(deletePatch(doc, "b", MAP))).toEqual(["a", "c"]);
    const one = { ...emptyMapDoc(), patches: [patch("a")] };
    expect(deletePatch(one, "a", MAP)).toEqual(emptyMapDoc());
    expect("patches" in deletePatch(one, "a", MAP)).toBe(false);
  });
});

describe("on a map with a symmetry", () => {
  const SQUARE = { width: 2048, height: 2048 };
  const both = { ...SQUARE, symmetry: "eastWest" } as const;
  const at = (over: Partial<MapPatch> = {}, map: MapSides = both) => {
    const picture = { name: "a", picture: "a.png", width: 200, height: 100 };
    const { doc, id } = addPatch(
      emptyMapDoc(),
      picture,
      { x: 500, z: 300 },
      map,
    );
    return { doc: changePatch(doc, id, over, map), id };
  };

  /** Where a place on the picture is on the map, by the same steps as Compile. */
  const placed = (one: MapPatch, across: number, down: number) => {
    const { cos, sin } = turnOf(one.angle);
    const x = one.mirror ? -across : across;
    return { x: one.x + x * cos - down * sin, z: one.z + x * sin + down * cos };
  };

  it.each(SYMMETRIES.filter((kind) => kind !== "none"))(
    "puts each place of the picture where %s puts it",
    (symmetry) => {
      const map = { ...SQUARE, symmetry };
      const { doc } = at({ angle: 30 }, map);
      const [own, ...copies] = doc.patches ?? [];
      const folds = copyFolds(symmetry, map.width, map.height);
      expect(copies).toHaveLength(folds.length);
      copies.forEach((copy, n) => {
        const want = folds[n](placed(own, 70, -20));
        const found = placed(copy, 70, -20);
        expect(found.x).toBeCloseTo(want.x, 6);
        expect(found.z).toBeCloseTo(want.z, 6);
      });
    },
  );

  it("folds a patch that is mirrored already, and one that is only moved along", () => {
    const own = patch("a", { angle: 30, mirror: true });
    const [fold] = copyFolds("northSouth", 2048, 2048);
    const [way] = SYMMETRY_WAYS.northSouth;
    const copy = foldedPatch(own, fold, way);
    expect(copy).toEqual({ ...patch("a"), z: 1748, angle: 150 });
    expect(foldedPatch(copy, fold, way)).toEqual(own);
    const along = ({ x, z }: MapPoint) => ({ x: x + 512, z });
    expect(foldedPatch(own, along, UNTURNED)).toEqual({ ...own, x: 1012 });
  });

  it.each([
    // What a place south east of the middle becomes.
    [CLOCKWISE, -20, 70],
    [ANTICLOCKWISE, 20, -70],
    [WEST_TO_EAST, -70, 20],
    [NORTH_TO_SOUTH, 70, -20],
  ])("turns or mirrors a patch as it lies, with its copy: %j", (way, x, z) => {
    const { doc, id } = at();
    const next = turnPatch(doc, id, way, both);
    const [own, copy] = next.patches ?? [];
    const place = placed(own, 70, 20);
    expect([place.x - own.x, place.z - own.z]).toEqual([
      expect.closeTo(x, 6),
      expect.closeTo(z, 6),
    ]);
    const other = placed(copy, 70, 20);
    expect(other.x).toBeCloseTo(2048 - place.x, 6);
    expect(other.z).toBeCloseTo(place.z, 6);
    expect(ids(next)).toEqual(ids(doc));
    // Alone, the copy stays.
    const alone = turnPatch(doc, id, way, SQUARE);
    expect(alone.patches?.[1]).toEqual(doc.patches?.[1]);
  });

  it.each([
    [301, 200, undefined, 1],
    [200, 301, undefined, 1],
    // Half the difference is 4, which is as far from one sample as from the next.
    [256, 264, "h.png", 8],
    [200, 101, "h.png", 8],
  ])(
    "keeps a corner to copy from in each turn of %i by %i, and does not creep",
    (sizeX, sizeZ, heights, step) => {
      const start = at({ sizeX, sizeZ, ...(heights && { heights }), x: 503 });
      for (const way of [CLOCKWISE, ANTICLOCKWISE]) {
        let { doc } = start;
        for (let turn = 1; turn <= 8; turn++) {
          doc = turnPatch(doc, start.id, way, both);
          const [own, copy] = doc.patches ?? [];
          // The sides of one with heights say where its copy is on the samples.
          for (const one of heights ? [own] : [own, copy]) {
            const [x, z] = patchCorners(one).reduce(
              ([x, z], corner) => [
                Math.min(x, corner.x),
                Math.min(z, corner.z),
              ],
              [Infinity, Infinity],
            );
            expect([Math.abs(x % step), Math.abs(z % step)]).toEqual([0, 0]);
          }
          if (turn % 2 === 0)
            expect(own).toMatchObject({
              x: start.doc.patches?.[0].x,
              z: start.doc.patches?.[0].z,
            });
        }
        expect(doc).toEqual(start.doc);
      }
    },
  );

  it("moves, turns and deletes the copy of a patch with it, from either side", () => {
    const { doc } = at();
    const [first, second] = ids(doc) ?? [];
    for (const id of [first, second]) {
      let next = changePatch(doc, id, { x: 400, angle: 30 }, both);
      next = changePatch(next, id, { angle: 45, heights: "h.png" }, both);
      const [a, b] = next.patches ?? [];
      expect(ids(next)).toEqual([first, second]);
      expect([a.x + b.x, b.z, b.heights]).toEqual([2048, a.z, "h.png"]);
      expect([a.angle + b.angle, a.mirror, b.mirror]).toEqual([
        360,
        undefined,
        true,
      ]);
      expect(flattenPatch(next, id, both).patches?.[1].heights).toBeUndefined();
      expect(deletePatch(next, id, both)).toEqual(emptyMapDoc());
    }
  });

  it("has no copy of a patch that reaches the axis, until it no longer does", () => {
    const { doc, id } = at();
    const over = changePatch(doc, id, { x: 1000 }, both);
    expect(ids(over)).toEqual([id]);
    expect(ids(changePatch(over, id, { x: 924 }, both))).toHaveLength(2);
    // Up against the axis, the corners of the box round it are over but it is not.
    const turned = changePatch(doc, id, { angle: 45, x: 1024 - 107 }, both);
    expect(ids(turned)).toHaveLength(2);
  });

  it("leaves a patch that was moved on its own, or placed with no symmetry", () => {
    const { doc, id } = at();
    const alone = changePatch(doc, id, { x: 300 }, SQUARE);
    const next = changePatch(alone, id, { x: 310 }, both);
    expect(next.patches?.map(({ x }) => x)).toEqual([310, 1548]);
    expect(ids(deletePatch(next, id, both))).toHaveLength(1);
  });

  /** The names and sides of the patches, from the bottom to the top. */
  const stack = (doc: MapDoc) =>
    doc.patches?.map(({ name, x }) => name + (x < 1024 ? " west" : " east"));
  const added = (doc: MapDoc, name: string, x: number, z: number) =>
    addPatch(
      doc,
      { name, picture: `${name}.png`, width: 400, height: 400 },
      { x, z },
      both,
    );

  it("stacks both sides alike when patches from different sides pass each other", () => {
    // A's copy lies under B, and A lies under B's copy.
    const a = added(emptyMapDoc(), "A", 400, 400);
    const b = added(a.doc, "B", 1548, 500);
    expect(stack(b.doc)).toEqual(["A west", "A east", "B east", "B west"]);
    const down = reorderPatch(b.doc, b.id, -1, both);
    expect(stack(down)).toEqual(["B east", "B west", "A west", "A east"]);
    expect(reorderPatch(down, b.id, -1, both)).toBe(down);
    expect(reorderPatch(down, b.id, 1, both)).toEqual(b.doc);
  });

  it("moves a patch over the axis past both of a pair, and a pair past it", () => {
    const over = added(emptyMapDoc(), "over", 1000, 400);
    const { doc, id } = added(over.doc, "B", 700, 500);
    expect(stack(doc)).toEqual(["over west", "B west", "B east"]);
    const up = reorderPatch(doc, over.id, 1, both);
    expect(stack(up)).toEqual(["B west", "B east", "over west"]);
    expect(reorderPatch(doc, id, -1, both)).toEqual(up);
  });

  it("puts new copies beside a patch that leaves the axis, under what was over it", () => {
    const over = added(emptyMapDoc(), "over", 1000, 400);
    const { doc } = added(over.doc, "B", 700, 500);
    const off = changePatch(doc, over.id, { x: 600 }, both);
    expect(stack(off)).toEqual(["over west", "over east", "B west", "B east"]);
  });
});

describe("on a map with both mirrors", () => {
  const four: MapSides = {
    width: 2048,
    height: 2048,
    symmetry: "bothMirrors",
  };
  const add = (x: number, z: number) =>
    addPatch(
      emptyMapDoc(),
      { name: "A", picture: "a.png", width: 400, height: 200 },
      { x, z },
      four,
    );
  const lie = (doc: MapDoc) =>
    doc.patches?.map(({ x, z, angle, mirror = false }) => [
      ...[x, z, angle, mirror],
    ]) ?? [];

  it("has a copy across each axis that a patch does not reach over", () => {
    expect(lie(add(400, 300).doc)).toEqual([
      [400, 300, 0, false],
      [1648, 300, 0, true],
      [400, 1748, 180, true],
      [1648, 1748, 180, false],
    ]);
    expect(lie(add(1024, 300).doc)).toEqual([
      [1024, 300, 0, false],
      [1024, 1748, 180, true],
    ]);
    // Only a little over the axis, its copy still goes straight down.
    expect(lie(add(900, 300).doc)).toEqual([
      [900, 300, 0, false],
      [900, 1748, 180, true],
    ]);
    expect(lie(add(400, 1000).doc)).toEqual([
      [400, 1000, 0, false],
      [1648, 1000, 0, true],
    ]);
    expect(lie(add(1000, 1000).doc)).toHaveLength(1);
  });

  it("goes with one that moves over an axis, to the other and off again", () => {
    const { doc, id } = add(1024, 300);
    const copy = doc.patches?.[1].id;
    const turned = changePatch(doc, id, { angle: 30 }, four);
    expect(lie(turned)).toEqual([
      [1024, 300, 30, false],
      [1024, 1748, 150, true],
    ]);
    const other = changePatch(turned, id, { x: 400, z: 1024 }, four);
    expect(lie(other)).toEqual([
      [400, 1024, 30, false],
      [1648, 1024, 330, true],
    ]);
    expect(other.patches?.[1].id).toBe(copy);
    const off = changePatch(other, id, { z: 400 }, four);
    expect(lie(off)).toHaveLength(4);
    const on = changePatch(off, id, { x: 1024 }, four);
    expect(lie(on)).toHaveLength(2);
    expect(lie(changePatch(on, id, { z: 1024 }, four))).toHaveLength(1);
    // From the copy too.
    const [, last] = on.patches ?? [];
    expect(deletePatch(on, last.id, four)).toEqual(emptyMapDoc());
    expect(deletePatch(off, id, four)).toEqual(emptyMapDoc());
  });
});

describe("the heights of patches", () => {
  const raised = patch("a", { heights: "h.png", low: -5, high: 40.5 });
  const doc = { ...emptyMapDoc(), patches: [raised, patch("b")] };

  it("move with the sea level, and a patch without any stays as it is", () => {
    expect(raisePatches(doc, 3).patches).toEqual([
      { ...raised, low: -2, high: 43.5 },
      patch("b"),
    ]);
    const flat = { ...emptyMapDoc(), patches: [patch("b")] };
    expect(raisePatches(flat, 3)).toBe(flat);
  });

  it("are taken off one patch", () => {
    expect(hasPatchHeights(doc)).toBe(true);
    const next = flattenPatch(doc, "a", MAP);
    expect(next.patches).toEqual([patch("a"), patch("b")]);
    expect(hasPatchHeights(next)).toBe(false);
  });
});

describe("patchAt", () => {
  it("finds the top patch at a place, as it lies", () => {
    const patches = [patch("under"), patch("over", { angle: 90 })];
    // `over` is 100 wide and 200 high now.
    expect(patchAt(patches, { x: 500, z: 390 })?.id).toBe("over");
    expect(patchAt(patches, { x: 590, z: 300 })?.id).toBe("under");
    expect(patchAt(patches, { x: 590, z: 390 })).toBeUndefined();
  });

  it("does not find one in the box round it", () => {
    const patches = [patch("a", { angle: 45 })];
    expect(patchAt(patches, { x: 560, z: 360 })?.id).toBe("a");
    expect(patchAt(patches, { x: 560, z: 240 })).toBeUndefined();
  });
});

it("turns the corners of a patch clockwise, seen from above", () => {
  expect(patchCorners(patch("a", { angle: 90 }))).toEqual([
    { x: 550, z: 200 },
    { x: 550, z: 400 },
    { x: 450, z: 400 },
    { x: 450, z: 200 },
  ]);
});

describe("largestSide", () => {
  const corners = [0, MAP.width].flatMap((x) =>
    [0, MAP.height].map((z) => ({ x, z })),
  );
  /** Whether a square patch with its middle in a corner of the map has all of the map
   *  on it at every angle. */
  const covers = (side: number) =>
    corners.every((middle) =>
      Array.from({ length: 360 }, (_, angle) =>
        patch("p", { ...middle, sizeX: side, sizeZ: side, angle }),
      ).every((one) => corners.every((at) => patchAt([one], at))),
    );

  it("covers the map from any place and at any angle, and a smaller one does not", () => {
    const side = largestSide(MAP);
    expect(covers(side)).toBe(true);
    expect(covers(side * 0.99)).toBe(false);
  });
});

describe("patchCopies", () => {
  it("finds the copies that change with a patch, and none without a symmetry", () => {
    const map: MapSides = { ...MAP, symmetry: "eastWest" };
    const photo = { name: "Road", picture: ".patches/a.png" };
    const size = { width: 200, height: 100 };
    const at = { x: 500, z: 300 };
    const { doc, id } = addPatch(emptyMapDoc(), { ...photo, ...size }, at, map);
    expect(patchCopies(doc, id, map).map(({ x }) => x)).toEqual([1548]);
    expect(patchCopies(doc, id, MAP)).toEqual([]);
    expect(patchCopies(doc, "gone", map)).toEqual([]);
  });
});

describe("patches in a ring", () => {
  const RING: MapSides = { width: 2048, height: 2048, symmetry: "ring5" };
  const photo = { name: "a", picture: "a.png", width: 200, height: 100 };

  it("have copies turned by equal steps, which change with them", () => {
    const { doc, id } = addPatch(
      emptyMapDoc(),
      photo,
      { x: 1000, z: 400 },
      RING,
    );
    const turned = changePatch(doc, id, { angle: 30 }, RING);
    const angles = (turned.patches ?? []).map(({ angle }) => angle);
    [30, 102, 174, 246, 318].forEach((angle, n) => {
      expect(angles[n]).toBeCloseTo(angle);
    });
    const other = turned.patches?.[2].id ?? "";
    expect(patchCopies(turned, other, RING)).toHaveLength(4);
    expect(deletePatch(turned, other, RING).patches).toBeUndefined();
  });

  it("have no copy with its middle off the map, and get it back", () => {
    const at = { x: 1000, z: 400 };
    const { doc, id } = addPatch(emptyMapDoc(), photo, at, RING);
    const out = changePatch(doc, id, { x: 100, z: 100 }, RING);
    expect(out.patches?.length).toBeLessThan(5);
    for (const { x, z } of out.patches ?? []) {
      expect(x >= 0 && x <= 2048).toBe(true);
      expect(z >= 0 && z <= 2048).toBe(true);
    }
    expect(changePatch(out, id, at, RING).patches).toHaveLength(5);
  });

  it("have none over the middle of the map", () => {
    const { doc } = addPatch(emptyMapDoc(), photo, { x: 1000, z: 1000 }, RING);
    expect(doc.patches).toHaveLength(1);
  });
});
