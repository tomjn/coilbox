import { describe, expect, it } from "vitest";

import {
  emptyHistory,
  recordEdit,
  undoEdit,
} from "@/lib/scenarioEditing/history";

import { emptyMapDoc, type MapDoc, type PointOverlay } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import {
  addKind,
  addOverlay,
  changeKind,
  changeOverlay,
  choosePointKind,
  deleteKind,
  deleteOverlay,
  deletePoint,
  GOOD_ID,
  keyProblem,
  movePoint,
  newOverlayColour,
  OVERLAY_COLOURS,
  overlayId,
  pickAgain,
  placePoint,
  renameKindFeature,
  renameOverlay,
  replaceFile,
  setPointValue,
  takeOverlay,
  turnPoint,
} from "./overlayEdits";
import { SYMMETRIES, type Symmetry } from "./symmetry";

const overlay = (key: string): PointOverlay => ({
  key,
  color: "#000000",
  kinds: [],
  points: [],
});

const doc = (...keys: string[]): MapDoc =>
  keys.reduce((d, key) => addOverlay(d, overlay(key)), emptyMapDoc());

const rule = (symmetry: Symmetry, on = true): MirrorRule => ({
  symmetry,
  worldWidth: 1024,
  worldHeight: 1024,
  on,
});

const points = (d: MapDoc, index = 0) => d.overlays?.[index].points ?? [];

/** Each point as its place and angle. */
const lie = (d: MapDoc) => points(d).map((p) => [p.x, p.z, p.rot]);

const what = { rot: 30, value: 5, kind: "well" };

describe("keyProblem", () => {
  it.each(["oil", "oil_2", "a", "com10", "console"])("allows %s", (key) => {
    expect(keyProblem(key, ["gas"])).toBeNull();
  });

  it.each([
    ["", "form"],
    ["Oil", "form"],
    ["2oil", "form"],
    ["_oil", "form"],
    ["oil-spot", "form"],
    ["oil spot", "form"],
    ["../oil", "form"],
    ["con", "reserved"],
    ["lpt1", "reserved"],
    ["gas", "used"],
  ])("refuses '%s'", (key, problem) => {
    expect(keyProblem(key, ["gas"])).toBe(problem);
  });

  it("allows a key as long as its file can be written", () => {
    expect(keyProblem("a".repeat(214), [])).toBeNull();
    expect(keyProblem("a".repeat(215), [])).toBe("form");
  });
});

describe("the ids of overlays", () => {
  const known = { ...overlay("oil"), id: "a", from: "f", over: "o" };
  const held = { ...emptyMapDoc(), overlays: [known] };

  it("stay through a rename, which ends a yes and can hold a new one", () => {
    const { over: _, ...rest } = known;
    const renamed = renameOverlay(held, 0, "gas");
    expect(renamed.overlays).toEqual([{ ...rest, key: "gas" }]);
    expect(renamed).not.toHaveProperty("deletedOverlays");
    expect(renameOverlay(held, 0, "gas", "n").overlays?.[0].over).toBe("n");
  });

  it("are the key as it was saved for an overlay that has none", () => {
    expect(overlayId(overlay("oil"))).toBe("oil");
    expect(overlayId({ ...overlay("oil"), id: "a b" })).toBe("oil");
    const renamed = renameOverlay(doc("oil"), 0, "gas");
    expect(renamed.overlays?.[0]).toMatchObject({ key: "gas", id: "oil" });
  });

  it("are listed when their overlay is deleted or replaced", () => {
    const gone = deleteOverlay(held, 0);
    expect(gone).not.toHaveProperty("overlays");
    expect(gone.deletedOverlays).toEqual(["a", "f"]);
    expect(deleteOverlay(doc("oil"), 0).deletedOverlays).toEqual(["oil"]);
    const other = takeOverlay(held, 0, { ...overlay("gas"), id: "b" });
    expect(other.overlays?.[0].id).toBe("b");
    expect(other.deletedOverlays).toEqual(["a", "f"]);
    expect(deleteOverlay(other, 0).deletedOverlays).toEqual(["a", "f", "b"]);
  });

  it("have a yes put beside them", () => {
    expect(replaceFile(held, 0, "n").overlays?.[0]).toEqual({
      ...known,
      over: "n",
    });
    expect(replaceFile(held, 1, "n")).toBe(held);
  });

  it.each([
    ["a", true],
    ["0d9b-4f_", true],
    ["a".repeat(214), true],
    ["a".repeat(215), false],
    ["", false],
    ["A", false],
    ["a b", false],
    ["a\n", false],
  ])("can be %j: %s", (id, good) => {
    expect(GOOD_ID.test(id)).toBe(good);
  });

  it("answers the same document for an edit that cannot be done", () => {
    const d = doc("oil", "gas");
    expect(addOverlay(d, overlay("oil"))).toBe(d);
    expect(renameOverlay(d, 0, "gas")).toBe(d);
    expect(renameOverlay(d, 0, "oil")).toBe(d);
    expect(renameOverlay(d, 0, "CON")).toBe(d);
    expect(deleteOverlay(d, 2)).toBe(d);
  });

  it("changes the texts, and removes one that is emptied", () => {
    const named = changeOverlay(doc("oil"), 0, {
      name: "Oil",
      valueName: "Barrels",
      color: "#ffffff",
    });
    expect(named.overlays?.[0]).toMatchObject({
      name: "Oil",
      valueName: "Barrels",
      color: "#ffffff",
    });
    const emptied = changeOverlay(named, 0, { name: "" });
    expect(emptied.overlays?.[0]).not.toHaveProperty("name");
  });

  it.each([
    ["rename", (d: MapDoc) => renameOverlay(d, 0, "gas")],
    ["delete", (d: MapDoc) => deleteOverlay(d, 0)],
  ])("takes back a %s and its listed id in one undo", (_, edit) => {
    const before = {
      ...emptyMapDoc(),
      overlays: [{ ...overlay("oil"), id: "a" }],
    };
    const after = edit(before);
    const history = recordEdit<MapDoc>(emptyHistory, before, after);
    expect(undoEdit(history, after)?.document).toEqual(before);
  });
});

describe("points", () => {
  const at = { x: 100, z: 200 };
  const place = (symmetry: Symmetry, d = doc("oil"), where = at) =>
    placePoint(d, 0, where, what, rule(symmetry));

  const placed: Record<Symmetry, number[][]> = {
    none: [],
    eastWest: [[924, 200, 330]],
    northSouth: [[100, 824, 150]],
    bothMirrors: [
      [924, 200, 330],
      [100, 824, 150],
      [924, 824, 210],
    ],
    diagonal: [[200, 100, 60]],
    otherDiagonal: [[824, 924, 240]],
    centre: [[924, 824, 210]],
    quarterTurn: [
      [824, 100, 300],
      [924, 824, 210],
      [200, 924, 120],
    ],
  };

  it.each(SYMMETRIES)("places, moves and deletes with %s", (symmetry) => {
    const first = place(symmetry);
    expect(first.selected).toBe(0);
    expect(lie(first.doc)).toEqual([[100, 200, 30], ...placed[symmetry]]);
    for (const p of points(first.doc))
      expect(p).toMatchObject({ value: 5, kind: "well" });

    const moved = movePoint(first.doc, 0, 0, { x: 300, z: 50 }, rule(symmetry));
    expect(lie(moved.doc)).toEqual(
      lie(place(symmetry, doc("oil"), { x: 300, z: 50 }).doc),
    );

    const gone = deletePoint(moved.doc, 0, 0, rule(symmetry));
    expect(points(gone.doc)).toEqual([]);
    expect(gone.selected).toBeNull();
  });

  it("gives and takes a copy as a point leaves and reaches an axis", () => {
    const on = place("eastWest", doc("oil"), { x: 512, z: 200 }).doc;
    expect(points(on)).toHaveLength(1);
    const off = movePoint(on, 0, 0, at, rule("eastWest")).doc;
    expect(points(off)).toHaveLength(2);
    expect(points(off)[1]).toMatchObject({
      x: 924,
      rot: 330,
      value: 5,
      kind: "well",
    });
    const back = movePoint(off, 0, 0, { x: 512, z: 200 }, rule("eastWest"));
    expect(points(back.doc)).toEqual(points(on));
  });

  const own = () => {
    const d = place("eastWest").doc;
    const [a, b] = points(d);
    const overlays = [
      {
        ...overlay("oil"),
        points: [a, { ...b, value: 9, kind: "seep", chosen: true as const }],
      },
    ];
    return { ...d, overlays };
  };
  const kept = { value: 9, kind: "seep", chosen: true };

  it("keeps a copy's own value and kind when its original moves or turns", () => {
    const moved = movePoint(own(), 0, 0, { x: 50, z: 60 }, rule("eastWest"));
    expect(points(moved.doc)[1]).toMatchObject({ x: 974, z: 60, ...kept });
    const turned = turnPoint(own(), 0, 0, 100, rule("eastWest"));
    expect(points(turned.doc)[1]).toMatchObject(kept);
    expect(lie(turned.doc)).toEqual([
      [100, 200, 100],
      [924, 200, 260],
    ]);
    expect(turned.selected).toBe(0);
  });

  it("leaves the copy alone when a value is set or cleared", () => {
    const set = setPointValue(own(), 0, 0, 7);
    expect(points(set).map((p) => p.value)).toEqual([7, 9]);
    const cleared = setPointValue(set, 0, 0, undefined);
    expect(points(cleared)[0]).not.toHaveProperty("value");
    expect(points(cleared)[1].value).toBe(9);
  });

  it("holds a moved point on the map", () => {
    const d = place("none").doc;
    const moved = movePoint(d, 0, 0, { x: -5, z: 9000 }, rule("none"));
    expect(lie(moved.doc)).toEqual([[0, 1024, 30]]);
  });

  it("mirrors nothing with Mirror what I place off", () => {
    const off = rule("eastWest", false);
    const d = placePoint(doc("oil"), 0, at, what, off).doc;
    expect(points(d)).toHaveLength(1);
    const both = place("eastWest").doc;
    expect(lie(movePoint(both, 0, 0, { x: 50, z: 60 }, off).doc)[1]).toEqual([
      924, 200, 330,
    ]);
    expect(points(deletePoint(both, 0, 0, off).doc)).toHaveLength(1);
  });

  it("does not let a point of another overlay stand in a copy's place", () => {
    const there = placePoint(
      doc("oil", "gas"),
      1,
      { x: 924, z: 200 },
      what,
      rule("none"),
    ).doc;
    const d = place("eastWest", there).doc;
    expect(points(d)).toHaveLength(2);
    expect(points(deletePoint(d, 0, 0, rule("eastWest")).doc, 1)).toEqual(
      points(there, 1),
    );
  });

  it("answers the same document for a point that is not there", () => {
    const d = place("none").doc;
    expect(movePoint(d, 0, 4, at, rule("none")).doc).toBe(d);
    expect(turnPoint(d, 1, 0, 4, rule("none")).doc).toBe(d);
    expect(setPointValue(d, 0, 4, 1)).toBe(d);
  });
});

describe("a point with a field called marks", () => {
  // From a file changed by hand or saved by another version.
  const marks = [{ picture: "p", x: 8, z: -6 }];

  it.each([["a"], [[null]], [marks]])(
    "is moved, turned and copied with %j as it was",
    (held) => {
      const point = { x: 100, z: 200, rot: 0, marks: held };
      const before: MapDoc = {
        ...emptyMapDoc(),
        overlays: [{ ...overlay("oil"), points: [point] }],
      };
      const east = rule("eastWest");
      // A move with no copy there yet, then one with a copy.
      const moved = movePoint(before, 0, 0, { x: 120, z: 200 }, east).doc;
      const turned = turnPoint(moved, 0, 0, 90, east).doc;
      for (const after of [moved, turned])
        for (const one of points(after))
          expect(one).toHaveProperty("marks", held);
      const two = movePoint(
        {
          ...before,
          overlays: [
            { ...overlay("oil"), points: [point, { ...point, x: 924 }] },
          ],
        },
        0,
        0,
        { x: 100, z: 800 },
        rule("bothMirrors"),
      ).doc;
      for (const one of points(two)) expect(one).toHaveProperty("marks", held);
      // Off the axis, where it gets a copy made from it.
      const off = movePoint(
        {
          ...before,
          overlays: [{ ...overlay("oil"), points: [{ ...point, x: 512 }] }],
        },
        0,
        0,
        { x: 100, z: 200 },
        east,
      ).doc;
      expect(points(off)).toHaveLength(2);
      for (const one of points(off)) expect(one).toHaveProperty("marks", held);
    },
  );
});

describe("a number that is not finite", () => {
  const point = { x: 100, z: 200, rot: 0, value: 5 };
  const doc: MapDoc = {
    ...emptyMapDoc(),
    overlays: [{ key: "oil", color: "#000000", kinds: [], points: [point] }],
  };
  const rule = {
    symmetry: "none" as const,
    worldWidth: 1024,
    worldHeight: 1024,
    on: true,
  };

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "changes nothing: %s",
    (n) => {
      const at = { x: 1, z: 2 };
      const value = { rot: 0, value: undefined };
      for (const to of [
        { x: n, z: 2 },
        { x: 1, z: n },
      ]) {
        expect(placePoint(doc, 0, to, value, rule).doc).toBe(doc);
        expect(movePoint(doc, 0, 0, to, rule).doc).toBe(doc);
      }
      expect(placePoint(doc, 0, at, { rot: n }, rule).doc).toBe(doc);
      expect(placePoint(doc, 0, at, { rot: 0, value: n }, rule).doc).toBe(doc);
      expect(turnPoint(doc, 0, 0, n, rule).doc).toBe(doc);
      expect(setPointValue(doc, 0, 0, n)).toBe(doc);
    },
  );
});

describe("the colour of a new overlay", () => {
  const taken = (colors: string[]) =>
    newOverlayColour(
      colors.map((color, i) => ({
        key: `a${i}`,
        color,
        kinds: [],
        points: [],
      })),
    );

  it("is the first that no overlay has", () => {
    expect(taken([])).toBe(OVERLAY_COLOURS[0]);
    expect(taken([OVERLAY_COLOURS[0].toUpperCase()])).toBe(OVERLAY_COLOURS[1]);
    expect(taken([OVERLAY_COLOURS[1]])).toBe(OVERLAY_COLOURS[0]);
  });

  it("goes round again when all are taken", () => {
    expect(taken([...OVERLAY_COLOURS])).toBe(OVERLAY_COLOURS[0]);
    expect(taken([...OVERLAY_COLOURS, "#000000"])).toBe(OVERLAY_COLOURS[1]);
  });
});

describe("the kinds of points", () => {
  const first = () => 0;
  const last = () => 0.9999;
  const OFF = rule("centre", false);
  const MIRROR = rule("centre");

  /** An overlay with kinds `a` and `b` from 0, and `big` from 100. */
  const withKinds = (...points: PointOverlay["points"]): MapDoc => ({
    ...emptyMapDoc(),
    overlays: [
      {
        ...overlay("oil"),
        kinds: [
          { id: "a", from: 0 },
          { id: "b", from: 0 },
          { id: "big", from: 100 },
        ],
        points,
      },
    ],
  });
  const at = (x: number, z: number, more: object = {}) => ({
    x,
    z,
    rot: 0,
    ...more,
  });
  const kinds = (d: MapDoc) => points(d).map((p) => p.kind);

  it("keeps a kind that a new value still allows, and changes one it does not", () => {
    const d = withKinds(
      at(100, 100, { value: 5, kind: "b" }),
      at(924, 924, { value: 5, kind: "b" }),
    );
    expect(kinds(setPointValue(d, 0, 0, 50, first))).toEqual(["b", "b"]);
    // The copy keeps its own value, so it keeps its kind.
    expect(kinds(setPointValue(d, 0, 0, 150, first))).toEqual(["big", "b"]);
  });

  it("leaves a kind chosen by hand, and None, through every change", () => {
    let d = withKinds(at(100, 100, { value: 5 }), at(300, 100, { value: 5 }));
    d = choosePointKind(d, 0, 0, "big", first);
    d = choosePointKind(d, 0, 1, null, first);
    d = setPointValue(d, 0, 0, 1, first);
    d = setPointValue(d, 0, 1, 500, first);
    d = changeKind(d, 0, "big", { from: 900 }, OFF, first);
    d = pickAgain(d, 0, OFF, first);
    expect(points(d).map((p) => [p.kind, p.chosen])).toEqual([
      ["big", true],
      [undefined, true],
    ]);
    d = choosePointKind(d, 0, 0, undefined, first);
    expect(points(d)[0]).toEqual(at(100, 100, { value: 1, kind: "a" }));
  });

  it("puts a point back on Automatic when its kind is deleted", () => {
    let d = withKinds(at(100, 100, { value: 5 }));
    d = choosePointKind(d, 0, 0, "big", first);
    d = deleteKind(d, 0, "big", OFF, last);
    expect(points(d)).toEqual([at(100, 100, { value: 5, kind: "b" })]);
  });

  it("picks one kind for a point and its copy, where the copy's value allows it", () => {
    const d = withKinds(
      at(100, 100, { value: 5, kind: "a" }),
      at(924, 924, { value: 5, kind: "a" }),
      at(200, 300, { value: 5, kind: "a" }),
      at(824, 724, { value: 500, kind: "big" }),
    );
    // Each call to the random source would give the other of `a` and `b`.
    let turn = 0;
    const turns = () => (turn++ % 2 === 0 ? 0.9 : 0);
    expect(kinds(pickAgain(d, 0, MIRROR, turns))).toEqual([
      "b",
      "b",
      "a",
      "big",
    ]);
    turn = 0;
    expect(kinds(pickAgain(d, 0, OFF, turns))).toEqual(["b", "a", "b", "big"]);
  });

  it("gives the first kind to every point, and no new one for a second kind or feature", () => {
    const empty: MapDoc = {
      ...emptyMapDoc(),
      overlays: [{ ...overlay("oil"), points: [at(1, 1), at(2, 2)] }],
    };
    const one = addKind(empty, 0, OFF, first);
    const id = one.overlays?.[0].kinds[0].id;
    expect(kinds(one)).toEqual([id, id]);
    const two = addKind(one, 0, OFF, last);
    expect(points(two)).toBe(points(one));
    const named = changeKind(two, 0, id as string, { feature: "seep" }, OFF);
    expect(points(named)).toBe(points(one));
  });

  it("chooses a picture for a kind that has a feature, and takes it away", () => {
    const d = withKinds(at(100, 100, { value: 50, kind: "a" }));
    const seep = changeKind(d, 0, "a", { feature: "seep" }, OFF);
    const both = changeKind(seep, 0, "a", { picture: "stain" }, OFF);
    expect(both.overlays?.[0].kinds[0]).toEqual({
      id: "a",
      from: 0,
      feature: "seep",
      picture: "stain",
    });
    expect(changeKind(both, 0, "a", { picture: undefined }, OFF)).toEqual(seep);
  });

  it("adds a kind from the lowest From, so no point moves to it", () => {
    const d: MapDoc = {
      ...emptyMapDoc(),
      overlays: [
        {
          ...overlay("oil"),
          kinds: [
            { id: "low", from: 100 },
            { id: "lowest", from: 0 },
          ],
          points: [
            at(1, 1, { kind: "lowest" }),
            at(2, 2, { value: -5, kind: "lowest" }),
          ],
        },
      ],
    };
    const next = addKind(d, 0, OFF, last);
    expect(next.overlays?.[0].kinds[2].from).toBe(0);
    expect(points(next)).toBe(points(d));
    const blank = changeKind(d, 0, "low", { from: undefined }, OFF, first);
    expect(addKind(blank, 0, OFF).overlays?.[0].kinds[2].from).toBeUndefined();
  });

  it("picks again when a From changes what is allowed", () => {
    const d = withKinds(at(100, 100, { value: 50, kind: "a" }));
    const next = changeKind(d, 0, "big", { from: 10 }, OFF, first);
    expect(kinds(next)).toEqual(["big"]);
    expect(changeKind(d, 0, "big", { from: Number.NaN }, OFF)).toBe(d);
  });

  it("renames a feature in the kinds of every overlay, whatever the case", () => {
    const one = (key: string, feature: string): PointOverlay => ({
      ...overlay(key),
      kinds: [{ id: key, feature }],
    });
    const d: MapDoc = {
      ...emptyMapDoc(),
      overlays: [one("oil", "Seep"), one("gas", "seep"), one("tar", "pit")],
    };
    const next = renameKindFeature(d, "seep", "well");
    expect(next.overlays?.map((o) => o.kinds[0].feature)).toEqual([
      "well",
      "well",
      "pit",
    ]);
    expect(renameKindFeature(d, "rock", "well")).toBe(d);
  });
});
