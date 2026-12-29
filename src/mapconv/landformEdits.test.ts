import { describe, expect, it } from "vitest";
import {
  addLandform,
  changedPoint,
  changedRamp,
  deleteLandform,
  deletePoint,
  editLandform,
  landformAt,
  landformCopies,
  landformName,
  landformsOf,
  raiseLandforms,
  reorderLandform,
  withPointOn,
} from "./landformEdits";
import { layLandforms } from "./landforms";
import {
  emptyMapDoc,
  type Landform,
  type MapDoc,
  type Path,
  parseMapDoc,
  type Ramp,
  serializeMapDoc,
} from "./mapDoc";
import type { MapSides } from "./patchEdits";
import { copyFolds, SYMMETRIES, type Symmetry } from "./symmetry";

const SIDE = 1024;
const map = (symmetry: Symmetry = "none"): MapSides => ({
  ...{ width: SIDE, height: SIDE, symmetry },
});
const ramp = (id: string, over: Partial<Ramp> = {}): Ramp => ({
  ...{ id, kind: "ramp", width: 128, side: 64, runIn: 64, runOut: 48 },
  from: { x: 120, z: 96, height: 20 },
  to: { x: 304, z: 200, height: 90 },
  ...over,
});
const path = (id: string, over: Partial<Path> = {}): Path => ({
  ...{ id, kind: "path", curved: true, mode: "change" },
  points: [
    { x: 40, z: 300, height: 5 },
    { x: 300, z: 340, height: 9, width: 80 },
    { x: 480, z: 100, height: 3 },
  ],
  ...{ amount: 30, height: 4, width: 48, side: 64 },
  rough: { strength: 20, size: 64, seed: 3 },
  ...over,
});
const withAll = (...landforms: Landform[]): MapDoc => ({
  ...emptyMapDoc(),
  landforms,
});
const ids = (doc: MapDoc) => landformsOf(doc).map(({ id }) => id);
const moveTo = (x: number, z: number) => (one: Landform) =>
  one.kind === "ramp"
    ? changedRamp(one, { to: { ...one.to, x, z } }, map())
    : one;

/** The words of level ground with the landforms of a document. */
function wordsOf(doc: MapDoc) {
  const grid = { width: 129, height: 129 };
  const words = new Uint16Array(129 * 129).fill(20000);
  layLandforms(words, grid, { low: 0, high: 200 }, landformsOf(doc));
  return words;
}

/** The largest difference of a height and that at its place in a copy, in words. */
function difference(words: Uint16Array, symmetry: Symmetry) {
  let most = 0;
  for (const fold of copyFolds(symmetry, SIDE, SIDE))
    for (let z = 0; z < 129; z++)
      for (let x = 0; x < 129; x++) {
        const at = fold({ x: x * 8, z: z * 8 });
        const there = words[(at.z / 8) * 129 + at.x / 8];
        most = Math.max(most, Math.abs(words[z * 129 + x] - there));
      }
  return most;
}

describe("the name of a landform", () => {
  const names = (doc: MapDoc) => landformsOf(doc).map(landformName);

  it("has the next number that is free of its kind, and stays with it", () => {
    let doc = emptyMapDoc();
    for (const one of [ramp("a"), path("p"), ramp("b"), ramp("c")])
      doc = addLandform(doc, one, map());
    expect(names(doc)).toEqual(["Ramp 1", "Path 1", "Ramp 2", "Ramp 3"]);
    expect(landformsOf(doc)[2].name).toBe("Ramp 2");
    const down = reorderLandform(doc, "b", -1);
    expect(names(down)).toEqual(["Ramp 1", "Ramp 2", "Path 1", "Ramp 3"]);
    const less = deleteLandform(down, "b", map());
    expect(names(addLandform(less, ramp("d"), map()))).toEqual([
      ...["Ramp 1", "Path 1", "Ramp 3", "Ramp 2"],
    ]);
  });

  it("is the place of one that has none, which is not free", () => {
    const old = withAll(ramp("a"), path("p"), ramp("b"));
    expect(names(old)).toEqual(["Ramp 1", "Path 2", "Ramp 3"]);
    const doc = addLandform(old, ramp("c"), map());
    expect(names(doc)).toEqual(["Ramp 1", "Path 2", "Ramp 3", "Ramp 2"]);
    expect(landformsOf(doc)[0].name).toBeUndefined();
  });

  it("goes by the number of one that was named in another language", () => {
    const german = withAll(ramp("a", { name: "Rampe 1" }));
    const doc = addLandform(german, ramp("b"), map());
    expect(names(doc)).toEqual(["Rampe 1", "Ramp 2"]);
  });

  it("is a copy's own, which it keeps when it is made again", () => {
    const start = addLandform(emptyMapDoc(), ramp("a"), map("eastWest"));
    expect(names(start)).toEqual(["Ramp 1", "Ramp 2"]);
    const moved = editLandform(start, "a", map("eastWest"), moveTo(400, 300));
    expect(names(moved)).toEqual(["Ramp 1", "Ramp 2"]);
    const other = editLandform(moved, "a-1", map("eastWest"), moveTo(600, 300));
    expect(names(other)).toEqual(["Ramp 1", "Ramp 2"]);
    // Two more copies.
    const more = editLandform(other, "a", map("bothMirrors"), (one) => one);
    expect(names(more).toSorted()).toEqual([
      ...["Ramp 1", "Ramp 2", "Ramp 3", "Ramp 4"],
    ]);
  });

  it("is not given to the copy of an earlier build", () => {
    const group = "g";
    const start = withAll(
      ramp("a", { group }),
      ramp("b", {
        ...{ group, flip: true },
        from: { x: SIDE - 120, z: 96, height: 20 },
        to: { x: SIDE - 304, z: 200, height: 90 },
      }),
    );
    const doc = editLandform(start, "a", map("eastWest"), moveTo(400, 300));
    expect(ids(doc)).toEqual(["a", "b"]);
    expect(landformsOf(doc).some((one) => "name" in one)).toBe(false);
  });

  it("is read from the file and written to it", () => {
    const doc = withAll(ramp("a", { name: "Rampe 7" }));
    const read = parseMapDoc(serializeMapDoc(doc));
    expect(read).toMatchObject({ doc: { landforms: [{ name: "Rampe 7" }] } });
    const wrong = { landforms: [{ ...ramp("a"), name: 7 }] };
    expect(parseMapDoc(JSON.stringify(wrong))).toMatchObject({
      error: expect.stringContaining("landforms[0].name"),
    });
  });
});

describe("the copies of a new landform", () => {
  it.each(SYMMETRIES.filter((one) => one !== "none"))(
    "make the heights their own image under %s",
    (symmetry) => {
      const near = ramp("a");
      const across = ramp("b", {
        from: { x: 400, z: 300, height: 20 },
        to: { x: 620, z: 700, height: 160 },
      });
      const river = path("c");
      const crossing = path("d", {
        points: [
          { x: 100, z: 420, height: 0 },
          { x: 900, z: 560, height: 0 },
        ],
      });
      let doc = emptyMapDoc();
      for (const one of [near, across, river, crossing])
        doc = addLandform(doc, one, map(symmetry));
      const words = wordsOf(doc);
      expect(words.some((word) => word !== 20000)).toBe(true);
      expect(difference(words, symmetry)).toBe(0);
    },
  );

  it("are in one group right after it, with other ids and the same heights", () => {
    const doc = addLandform(withAll(ramp("z")), ramp("a"), map("quarterTurn"));
    expect(ids(doc)).toEqual(["z", "a", "a-1", "a-2", "a-3"]);
    const [z, ...made] = landformsOf(doc) as Ramp[];
    expect(z.group).toBeUndefined();
    expect(new Set(made.map(({ group }) => group)).size).toBe(1);
    expect(made.every(({ from }) => from.height === 20)).toBe(true);
    expect(made.map(({ flip }) => flip)).toEqual(Array(4).fill(undefined));
    // A turn has no other side of its edges, and a mirror does.
    const mirrored = landformsOf(
      addLandform(emptyMapDoc(), path("p"), map("bothMirrors")),
    );
    expect(mirrored.map(({ flip }) => flip)).toEqual([
      undefined,
      true,
      true,
      undefined,
    ]);
  });

  it("leave out one that is the landform itself, with its ends either way round", () => {
    const along = ramp("a", {
      from: { x: 512, z: 100, height: 0 },
      to: { x: 512, z: 400, height: 50 },
    });
    expect(landformCopies(along, map("eastWest"))).toEqual([null]);
    const bridge = ramp("b", {
      from: { x: 300, z: 100, height: 50 },
      to: { x: 724, z: 100, height: 50 },
    });
    expect(landformCopies(bridge, map("eastWest"))).toEqual([null]);
    const doc = addLandform(emptyMapDoc(), bridge, map("eastWest"));
    expect(landformsOf(doc)).toEqual([{ ...bridge, name: "Ramp 1" }]);
    // With two mirrors the other two land on each other.
    expect(ids(addLandform(emptyMapDoc(), bridge, map("bothMirrors")))).toEqual(
      ["b", "b-2"],
    );
  });

  it("go round a ring, without those that are outside the map", () => {
    const wide = { ...map("ring5"), height: 512 };
    const near = ramp("a", {
      from: { x: 512, z: 200, height: 0 },
      to: { x: 512, z: 100, height: 50 },
    });
    expect(ids(addLandform(emptyMapDoc(), near, wide))).toHaveLength(5);
    const far = ramp("a", {
      from: { x: 40, z: 256, height: 0 },
      to: { x: 100, z: 256, height: 50 },
    });
    expect(ids(addLandform(emptyMapDoc(), far, wide)).length).toBeLessThan(5);
  });
});

describe("a change", () => {
  it("makes the copies again from it, and they keep their ids and places", () => {
    const start = addLandform(
      addLandform(emptyMapDoc(), ramp("a"), map("eastWest")),
      ramp("b"),
      map("eastWest"),
    );
    const doc = editLandform(start, "a-1", map("eastWest"), moveTo(600, 300));
    expect(ids(doc)).toEqual(["a", "a-1", "b", "b-1"]);
    expect((landformsOf(doc)[0] as Ramp).to).toMatchObject({ x: 424, z: 300 });
    expect(landformsOf(doc).slice(2)).toEqual(landformsOf(start).slice(2));
  });

  it("takes it out of its group without a symmetry", () => {
    const start = addLandform(emptyMapDoc(), ramp("a"), map("eastWest"));
    const doc = editLandform(start, "a", map(), moveTo(400, 300));
    expect(landformsOf(doc).every((one) => one.group === undefined)).toBe(true);
    expect(landformsOf(doc)[1]).toMatchObject({ to: { x: SIDE - 304 } });
    // From then on the two are on their own.
    const again = editLandform(doc, "a", map("eastWest"), moveTo(100, 100));
    expect(landformsOf(again)[1]).toEqual(landformsOf(doc)[1]);
  });

  it("drops a copy on the axis and gives it back off it", () => {
    const start = addLandform(emptyMapDoc(), ramp("a"), map("eastWest"));
    const onto = editLandform(start, "a", map("eastWest"), (one) =>
      one.kind === "ramp"
        ? {
            ...one,
            from: { x: 512, z: 100, height: 0 },
            to: { x: 512, z: 300, height: 50 },
          }
        : one,
    );
    expect(ids(onto)).toEqual(["a"]);
    expect(landformsOf(onto)[0].group).toBeUndefined();
    const off = editLandform(onto, "a", map("eastWest"), moveTo(400, 300));
    expect(ids(off)).toEqual(["a", "a-1"]);
  });

  it("puts the copies where another symmetry has them", () => {
    const start = addLandform(emptyMapDoc(), ramp("a"), map("eastWest"));
    const doc = editLandform(start, "a", map("northSouth"), (one) => one);
    expect(ids(doc)).toEqual(["a", "a-1"]);
    expect(landformsOf(doc)[1]).toMatchObject({
      from: { x: 120, z: SIDE - 96 },
    });
  });

  it("leaves the others of a group that has more than the symmetry", () => {
    const start = addLandform(emptyMapDoc(), ramp("a"), map("bothMirrors"));
    const doc = editLandform(start, "a", map("eastWest"), moveTo(200, 300));
    expect(ids(doc)).toEqual(ids(start));
    expect(landformsOf(doc).slice(2)).toEqual(landformsOf(start).slice(2));
    expect(landformsOf(doc)[1]).toMatchObject({ to: { x: SIDE - 200 } });
  });

  it("holds an end that is moved to the map, and no other", () => {
    const own = ramp("a", { from: { x: -50, z: 10, height: 0 } });
    const next = changedRamp(own, { to: { x: 2000, z: -3, height: 5 } }, map());
    expect(next.to).toEqual({ x: SIDE, z: 0, height: 5 });
    expect(next.from).toEqual(own.from);
  });
});

it("deletes the copies too, and only itself without a symmetry", () => {
  const start = addLandform(withAll(ramp("z")), ramp("a"), map("eastWest"));
  expect(ids(deleteLandform(start, "a-1", map("eastWest")))).toEqual(["z"]);
  const alone = deleteLandform(start, "a", map());
  expect(ids(alone)).toEqual(["z", "a-1"]);
  expect(landformsOf(alone)[1].group).toBeUndefined();
  expect("landforms" in deleteLandform(withAll(ramp("a")), "a", map())).toBe(
    false,
  );
});

it("moves a group past a group", () => {
  const start = addLandform(
    addLandform(withAll(ramp("z")), ramp("a"), map("eastWest")),
    ramp("b"),
    map("eastWest"),
  );
  const up = reorderLandform(start, "a-1", 1);
  expect(ids(up)).toEqual(["z", "b", "b-1", "a", "a-1"]);
  expect(reorderLandform(up, "a", 1)).toBe(up);
  expect(ids(reorderLandform(up, "z", 1))).toEqual([
    ...["b", "b-1", "z", "a", "a-1"],
  ]);
  expect(ids(reorderLandform(up, "a", -1))).toEqual(ids(start));
});

it("raises every height of a ramp or a path, whatever the path does", () => {
  const doc = withAll(
    ramp("a"),
    path("b"),
    path("c", { mode: "level" }),
    path("d", { mode: "follow" }),
  );
  const [a, b, c, d] = landformsOf(raiseLandforms(doc, 10));
  expect(a).toMatchObject({ from: { height: 30 }, to: { height: 100 } });
  for (const one of [b, c, d] as Path[]) {
    expect(one.points.map(({ height }) => height)).toEqual([15, 19, 13]);
    expect(one).toMatchObject({ height: 14, amount: 30 });
  }
  const none = emptyMapDoc();
  expect(raiseLandforms(none, 10)).toBe(none);
});

it("finds the top one at a place", () => {
  const points = [
    { x: 100, z: 340, height: 0 },
    { x: 300, z: 340, height: 0, width: 80 },
    { x: 500, z: 340, height: 0 },
  ];
  const all = [ramp("a"), ramp("b"), path("c", { points })];
  expect(landformAt(all, { x: 200, z: 140 })?.id).toBe("b");
  expect(landformAt(all, { x: 300, z: 379 })?.id).toBe("c");
  expect(landformAt(all, { x: 300, z: 381 })).toBeUndefined();
});

describe("in the file", () => {
  it("comes back as it was, with what is not known", () => {
    const doc = withAll(
      { ...ramp("a", { group: "g", flip: true }), material: "rock" },
      path("b", { rough: { strength: 1, size: 2, seed: 3, more: 4 } as never }),
    );
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it.each([
    [{ ...ramp("a"), width: 0 }, "landforms[0].width must be above 0"],
    [{ ...ramp("a"), side: -1 }, "landforms[0].side must be 0 or more"],
    [
      { ...ramp("a"), to: { x: 1, z: 1 } },
      "landforms[0].to.height must be a number",
    ],
    [{ ...ramp("a"), kind: "hill" }, "landforms[0].kind must be ramp or path"],
    [
      { ...path("a"), mode: "dig" },
      "landforms[0].mode must be one of change, level, follow, none",
    ],
    [
      path("a", { points: [{ x: 0, z: 0, height: 0, width: 0 }] }),
      "landforms[0].points[0].width must be above 0",
    ],
  ])("says what is wrong with %o", (one, error) => {
    expect(parseMapDoc(JSON.stringify({ landforms: [one] }))).toEqual({
      error,
    });
  });
});

describe("the points of a path", () => {
  const line = (over: Partial<Path> = {}) =>
    path("a", {
      ...{ curved: false, mode: "follow" },
      points: [
        { x: 100, z: 100, height: 10 },
        { x: 500, z: 100, height: 50 },
        { x: 500, z: 500, height: 90, width: 88 },
      ],
      rough: { strength: 0, size: 64, seed: 1 },
      ...over,
    });

  it("gets one between two others, and stays as it was", () => {
    const own = line();
    const made = withPointOn(own, { x: 300, z: 130 });
    expect(made?.n).toBe(1);
    expect(made?.path.points[1]).toEqual({ x: 300, z: 100, height: 30 });
    // With the width that it has there, or it would be narrower between two wide points.
    const wide = withPointOn(own, { x: 520, z: 300 });
    expect(wide?.n).toBe(2);
    expect(wide?.path.points[2]).toEqual({
      ...{ x: 500, z: 300, height: 70, width: 68 },
    });
    if (!wide) throw new Error("no point");
    const [before, after] = [own, wide.path].map((one) =>
      wordsOf(withAll(one)),
    );
    const apart = before.map((word, n) => Math.abs(word - after[n]));
    expect(Math.max(...apart)).toBeLessThanOrEqual(1);
  });

  it("counts a point that is on the one before it", () => {
    const [first, ...rest] = line().points;
    const own = line({ points: [first, first, ...rest] });
    expect(withPointOn(own, { x: 300, z: 100 })?.n).toBe(2);
    expect(
      withPointOn(line({ points: [first, first] }), { x: 1, z: 1 }),
    ).toBeNull();
  });

  it("are held to the map, and can have the width of the path again", () => {
    const own = changedPoint(line(), 2, { x: 5000, width: undefined }, map());
    expect(own.points[2]).toEqual({ x: SIDE, z: 500, height: 90 });
    expect("width" in own.points[2]).toBe(false);
  });

  it("go one by one, and the path with the last but one", () => {
    const sides = map("eastWest");
    const doc = addLandform(emptyMapDoc(), line(), sides);
    expect(ids(doc)).toHaveLength(2);
    const two = deletePoint(doc, "a", 1, sides);
    expect(
      landformsOf(two).map((one) => one.kind === "path" && one.points.length),
    ).toEqual([2, 2]);
    expect(landformsOf(deletePoint(two, "a", 0, sides))).toEqual([]);
  });
});
