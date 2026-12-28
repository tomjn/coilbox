import { describe, expect, it } from "vitest";
import type { FeatureType } from "@/content/bindings";
import {
  boxSelect,
  clampMove,
  deleteFeatures,
  deleteType,
  featuresOfType,
  GEO_VENT,
  movedCopies,
  moveFeatures,
  NUDGE,
  nearestWithin,
  placeFeature,
  plainVents,
  randomRot,
  setAngle,
  turnFeatures,
  turnFor,
  typeCounts,
  withCopies,
  withGeoVent,
} from "./featureEdits";
import type { MapFeature } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { nudgeFor } from "./metalEdits";
import {
  mirroredFeature,
  normalRot,
  SYMMETRIES,
  type Symmetry,
} from "./symmetry";

const W = 1024;

const rule = (symmetry: Symmetry = "none", on = true): MirrorRule => ({
  symmetry,
  worldWidth: W,
  worldHeight: W,
  on,
});

const tree = (x: number, z: number, rot = 0): MapFeature => ({
  name: "treetype0",
  x,
  z,
  rot,
});

describe("placeFeature", () => {
  it("adds the feature facing the angle and selects it", () => {
    const edit = placeFeature(
      [tree(1, 1)],
      { name: "rock", at: { x: 100, z: 200 }, rot: 45 },
      rule(),
    );
    expect(edit.features).toEqual([
      tree(1, 1),
      { name: "rock", x: 100, z: 200, rot: 45 },
    ]);
    expect(edit.selected).toEqual([1]);
  });

  it("holds the position on the map and the angle in 0 to 360", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: -5, z: 2000 }, rot: -90 },
      rule(),
    );
    expect(edit.features).toEqual([{ name: "rock", x: 0, z: W, rot: 270 }]);
  });

  it("copies it across a left to right mirror, facing the mirrored way", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("eastWest"),
    );
    expect(edit.features).toEqual([
      { name: "rock", x: 100, z: 200, rot: 30 },
      { name: "rock", x: 924, z: 200, rot: 330 },
    ]);
    expect(edit.selected).toEqual([0]);
  });

  it("copies it across a top to bottom mirror", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("northSouth"),
    );
    expect(edit.features[1]).toEqual({
      name: "rock",
      x: 100,
      z: 824,
      rot: 150,
    });
  });

  it("copies it across a diagonal", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("diagonal"),
    );
    expect(edit.features[1]).toEqual({ name: "rock", x: 200, z: 100, rot: 60 });
  });

  it("turns a copy half a turn under a half turn symmetry", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("centre"),
    );
    expect(edit.features[1]).toEqual({
      name: "rock",
      x: 924,
      z: 824,
      rot: 210,
    });
  });

  it("makes three copies under a quarter turn, each turned a quarter more", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("quarterTurn"),
    );
    expect(edit.features).toHaveLength(4);
    expect(edit.features.map((f) => f.rot)).toEqual([30, 300, 210, 120]);
  });

  it("gives a feature on the axis no copy", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 512, z: 200 }, rot: 30 },
      rule("eastWest"),
    );
    expect(edit.features).toHaveLength(1);
  });

  it("gives no copy with the mirror switch off", () => {
    const edit = placeFeature(
      [],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("eastWest", false),
    );
    expect(edit.features).toHaveLength(1);
  });

  it("does not put a copy where one of that type already stands", () => {
    const edit = placeFeature(
      [{ name: "Rock", x: 924, z: 200, rot: 7 }],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("eastWest"),
    );
    expect(edit.features).toHaveLength(2);
    expect(edit.selected).toEqual([1]);
  });

  it("puts a copy where a feature of another type stands", () => {
    const edit = placeFeature(
      [tree(924, 200)],
      { name: "rock", at: { x: 100, z: 200 }, rot: 30 },
      rule("eastWest"),
    );
    expect(edit.features).toHaveLength(3);
  });
});

describe("moveFeatures", () => {
  const edges: [string, { x: number; z: number }, { x: number; z: number }][] =
    [
      ["west", { x: -500, z: 0 }, { x: 0, z: 300 }],
      ["east", { x: 5000, z: 0 }, { x: W, z: 300 }],
      ["north", { x: 0, z: -500 }, { x: 200, z: 0 }],
      ["south", { x: 0, z: 5000 }, { x: 200, z: W }],
    ];
  for (const [edge, by, to] of edges) {
    it(`holds a feature at the ${edge} edge`, () => {
      const edit = moveFeatures([tree(200, 300)], [0], by, rule());
      expect(edit.features[0]).toMatchObject(to);
    });
  }

  it("moves the feature and keeps its angle", () => {
    const edit = moveFeatures(
      [tree(200, 300, 40)],
      [0],
      { x: 8, z: -8 },
      rule(),
    );
    expect(edit.features).toEqual([tree(208, 292, 40)]);
    expect(edit.selected).toEqual([0]);
  });

  it("moves its copy to where the mirror now puts it", () => {
    const features = [tree(100, 200, 30), tree(924, 200, 330)];
    const edit = moveFeatures(
      features,
      [0],
      { x: 20, z: 10 },
      rule("eastWest"),
    );
    expect(edit.features).toEqual([tree(120, 210, 30), tree(904, 210, 330)]);
  });

  it("leaves the copy alone with the mirror switch off", () => {
    const features = [tree(100, 200, 30), tree(924, 200, 330)];
    const edit = moveFeatures(
      features,
      [0],
      { x: 20, z: 10 },
      rule("eastWest", false),
    );
    expect(edit.features).toEqual([tree(120, 210, 30), tree(924, 200, 330)]);
  });

  it("does not put back a copy the author deleted", () => {
    const edit = moveFeatures(
      [tree(100, 200, 30)],
      [0],
      { x: 20, z: 0 },
      rule("eastWest"),
    );
    expect(edit.features).toEqual([tree(120, 200, 30)]);
  });

  it("does not take a feature of another type for the copy", () => {
    const features = [tree(100, 200), { name: "rock", x: 924, z: 200, rot: 0 }];
    const edit = moveFeatures(features, [0], { x: 20, z: 0 }, rule("eastWest"));
    expect(edit.features[1]).toEqual({ name: "rock", x: 924, z: 200, rot: 0 });
  });

  it("drops the copy when the feature moves onto the axis", () => {
    const features = [tree(100, 200), tree(924, 200)];
    const edit = moveFeatures(
      features,
      [0],
      { x: 412, z: 0 },
      rule("eastWest"),
    );
    expect(edit.features).toEqual([tree(512, 200)]);
    expect(edit.selected).toEqual([0]);
  });

  it("makes a copy when the feature moves off the axis", () => {
    const edit = moveFeatures(
      [tree(512, 200, 30)],
      [0],
      { x: -112, z: 0 },
      rule("eastWest"),
    );
    expect(edit.features).toEqual([tree(400, 200, 30), tree(624, 200, 330)]);
  });

  describe("a selection of several", () => {
    it("moves each by the same amount", () => {
      const edit = moveFeatures(
        [tree(100, 100), tree(200, 150), tree(900, 900)],
        [0, 1],
        { x: 8, z: 16 },
        rule(),
      );
      expect(edit.features).toEqual([
        tree(108, 116),
        tree(208, 166),
        tree(900, 900),
      ]);
      expect(edit.selected).toEqual([0, 1]);
    });

    it("stops the whole selection at an edge, so it keeps its shape", () => {
      const edit = moveFeatures(
        [tree(10, 100), tree(210, 100)],
        [0, 1],
        { x: -100, z: 0 },
        rule(),
      );
      expect(edit.features).toEqual([tree(0, 100), tree(200, 100)]);
    });

    it("moves the copies of every selected feature", () => {
      const features = [
        tree(100, 100),
        tree(200, 150),
        tree(924, 100),
        tree(824, 150),
      ];
      const edit = moveFeatures(
        features,
        [0, 1],
        { x: 8, z: 0 },
        rule("eastWest"),
      );
      expect(edit.features).toEqual([
        tree(108, 100),
        tree(208, 150),
        tree(916, 100),
        tree(816, 150),
      ]);
    });

    it("moves a selected copy by the selection's amount, not twice", () => {
      // Both sides are selected, so each goes where the selection takes it.
      const features = [tree(100, 100), tree(924, 100)];
      const edit = moveFeatures(
        features,
        [0, 1],
        { x: 8, z: 0 },
        rule("eastWest"),
      );
      expect(edit.features).toEqual([tree(108, 100), tree(932, 100)]);
    });
  });

  it("answers an empty selection with the list as it was", () => {
    const features = [tree(1, 1)];
    expect(moveFeatures(features, [], { x: 8, z: 0 }, rule()).features).toBe(
      features,
    );
    expect(
      moveFeatures(features, [4], { x: 8, z: 0 }, rule()).selected,
    ).toEqual([]);
  });
});

describe("clampMove", () => {
  it("answers the move as asked when it stays on the map", () => {
    expect(clampMove([tree(100, 100)], [0], { x: 8, z: -8 }, W, W)).toEqual({
      x: 8,
      z: -8,
    });
  });

  it("answers no move for no selection", () => {
    expect(clampMove([tree(100, 100)], [], { x: 8, z: 8 }, W, W)).toEqual({
      x: 0,
      z: 0,
    });
  });
});

describe("turnFeatures", () => {
  it("turns the feature and wraps past 360", () => {
    const edit = turnFeatures([tree(1, 1, 350)], [0], 15, rule());
    expect(edit.features[0].rot).toBe(5);
    expect(
      turnFeatures([tree(1, 1, 5)], [0], -15, rule()).features[0].rot,
    ).toBe(350);
  });

  it("turns the copy the mirrored way", () => {
    const features = [tree(100, 200, 30), tree(924, 200, 330)];
    const edit = turnFeatures(features, [0], 15, rule("eastWest"));
    expect(edit.features.map((f) => f.rot)).toEqual([45, 315]);
  });

  it("turns every selected feature", () => {
    const edit = turnFeatures(
      [tree(1, 1, 0), tree(2, 2, 90)],
      [0, 1],
      15,
      rule(),
    );
    expect(edit.features.map((f) => f.rot)).toEqual([15, 105]);
  });
});

describe("setAngle", () => {
  it("faces the feature the angle, held in 0 to 360, and its copy the mirrored way", () => {
    const features = [tree(100, 200, 30), tree(924, 200, 330)];
    const edit = setAngle(features, 0, 400, rule("eastWest"));
    expect(edit.features.map((f) => f.rot)).toEqual([40, 320]);
  });
});

describe("deleteFeatures", () => {
  it("takes the feature and its copy and selects nothing", () => {
    const features = [tree(100, 200), tree(500, 500), tree(924, 200)];
    const edit = deleteFeatures(features, [0], rule("eastWest"));
    expect(edit.features).toEqual([tree(500, 500)]);
    expect(edit.selected).toEqual([]);
  });

  it("leaves the copy with the mirror switch off", () => {
    const features = [tree(100, 200), tree(924, 200)];
    const edit = deleteFeatures(features, [0], rule("eastWest", false));
    expect(edit.features).toEqual([tree(924, 200)]);
  });

  it("takes every selected feature", () => {
    const features = [tree(1, 1), tree(2, 2), tree(3, 3)];
    expect(deleteFeatures(features, [0, 2], rule()).features).toEqual([
      tree(2, 2),
    ]);
  });
});

describe("types", () => {
  const features: MapFeature[] = [
    { name: "rock", x: 1, z: 1, rot: 0 },
    { name: "Tree", x: 2, z: 2, rot: 0 },
    { name: "tree", x: 3, z: 3, rot: 0 },
    { name: "rock", x: 4, z: 4, rot: 0 },
    { name: "rock", x: 5, z: 5, rot: 0 },
  ];

  it("counts each type, with names that differ in case as one", () => {
    expect(typeCounts(features)).toEqual([
      { name: "rock", count: 3 },
      { name: "Tree", count: 2 },
    ]);
  });

  it("finds every feature of a type", () => {
    expect(featuresOfType(features, "TREE")).toEqual([1, 2]);
    expect(featuresOfType(features, "wreck")).toEqual([]);
  });

  it("deletes every feature of a type", () => {
    const edit = deleteType(features, "Rock");
    expect(edit.features.map((f) => f.name)).toEqual(["Tree", "tree"]);
    expect(edit.selected).toEqual([]);
  });
});

describe("boxSelect", () => {
  const points = [
    { x: 10, y: 10 },
    { x: 50, y: 50 },
    null,
    { x: 90, y: 20 },
    { x: 100, y: 100 },
  ];

  it("selects the points inside, whichever corner is dragged from", () => {
    expect(boxSelect(points, { x: 0, y: 0 }, { x: 60, y: 60 })).toEqual([0, 1]);
    expect(boxSelect(points, { x: 60, y: 60 }, { x: 0, y: 0 })).toEqual([0, 1]);
  });

  it("counts the edges and skips what is off screen", () => {
    expect(boxSelect(points, { x: 50, y: 50 }, { x: 100, y: 100 })).toEqual([
      1, 4,
    ]);
  });

  it("selects nothing from an empty box", () => {
    expect(boxSelect(points, { x: 60, y: 60 }, { x: 80, y: 80 })).toEqual([]);
  });
});

describe("nearestWithin", () => {
  const points = [{ x: 10, y: 10 }, null, { x: 20, y: 10 }];

  it("finds the nearest inside the radius", () => {
    expect(nearestWithin(points, { x: 18, y: 10 }, 14)).toBe(2);
  });

  it("finds nothing past the radius", () => {
    expect(nearestWithin(points, { x: 60, y: 60 }, 14)).toBeNull();
  });
});

describe("keys", () => {
  it("moves 8 elmos an arrow", () => {
    expect(nudgeFor("ArrowLeft", NUDGE)).toEqual({ x: -8, z: 0 });
    expect(nudgeFor("ArrowRight", NUDGE)).toEqual({ x: 8, z: 0 });
    expect(nudgeFor("ArrowUp", NUDGE)).toEqual({ x: 0, z: -8 });
    expect(nudgeFor("ArrowDown", NUDGE)).toEqual({ x: 0, z: 8 });
    expect(nudgeFor("a", NUDGE)).toBeNull();
  });

  it("turns 15 degrees a bracket", () => {
    expect(turnFor("]")).toBe(15);
    expect(turnFor("[")).toBe(-15);
    expect(turnFor("a")).toBeNull();
  });
});

describe("angles", () => {
  it("holds an angle in 0 to 360", () => {
    expect(normalRot(-30)).toBe(330);
    expect(normalRot(360)).toBe(0);
    expect(normalRot(725)).toBe(5);
  });

  it("draws a whole number of degrees from the generator", () => {
    expect(randomRot(() => 0)).toBe(0);
    expect(randomRot(() => 0.5)).toBe(180);
    expect(randomRot(() => 0.99999)).toBe(359);
  });
});

describe("withGeoVent", () => {
  const type = (name: string): FeatureType => ({
    name,
    footprintX: 1,
    footprintZ: 1,
    metal: 0,
    energy: 0,
    reclaimable: false,
    blocking: false,
  });

  it("adds the vent in name order", () => {
    const names = withGeoVent([type("agorm"), type("treetype0")]).map(
      (t) => t.name,
    );
    expect(names).toEqual(["agorm", GEO_VENT, "treetype0"]);
  });

  it("adds it last when it comes last", () => {
    expect(withGeoVent([type("agorm")]).map((t) => t.name)).toEqual([
      "agorm",
      GEO_VENT,
    ]);
  });

  it("keeps a game's own vent", () => {
    const own = [type("geovent")];
    expect(withGeoVent(own).map((t) => t.name)).toEqual(["geovent"]);
  });
});

describe("a vent's marks", () => {
  const eastWest = rule("eastWest");
  const marks = [{ picture: "a", x: 15, z: 3 }];

  it("are mirrored on the copy, and stay as it turns and moves", () => {
    const placed = placeFeature(
      [],
      { name: "GeoVent", at: { x: 100, z: 200 }, rot: 0, marks },
      eastWest,
    );
    const turned = [{ picture: "a", x: -15, z: 3 }];
    expect(placed.features.map((f) => f.marks)).toEqual([marks, turned]);
    const moved = moveFeatures(placed.features, [0], { x: 10, z: 0 }, eastWest);
    const spun = turnFeatures(moved.features, [0], 90, eastWest);
    expect(spun.features.map((f) => f.marks)).toEqual([marks, turned]);
  });

  it("take the place of the document's vent mark", () => {
    const vent = { name: "geovent", x: 1, z: 1, rot: 0 };
    const rock = { ...vent, name: "rock" };
    expect(plainVents([vent, { ...vent, marks }, rock])).toEqual([vent]);
  });
});

it("turns the marks of a vent's copy when it goes from one axis to the other", () => {
  const both: MirrorRule = {
    symmetry: "bothMirrors",
    worldWidth: 1000,
    worldHeight: 1000,
    on: true,
  };
  const marks = [{ picture: "p", x: 5, z: 7 }];
  const vent = { name: "GeoVent", at: { x: 500, z: 200 }, rot: 30, marks };
  const { features } = placeFeature([], vent, both);
  expect(features).toHaveLength(2);
  const moved = moveFeatures(features, [0], { x: -400, z: 300 }, both).features;
  expect(moved[1]).toMatchObject({ x: 900, z: 500, rot: 330 });
  expect(moved[1].marks).toEqual([{ picture: "p", x: -5, z: 7 }]);
});

describe("withCopies", () => {
  /** What it has to answer, by a look through all the features for each place. */
  function lookedUp(all: MapFeature[], indices: number[], by: MirrorRule) {
    const taken = new Set(indices);
    return indices.map((index) => ({
      feature: all[index],
      copies: mirroredFeature(all[index], by.symmetry, W, W).map((place) => {
        const at = all.findIndex(
          ({ name, x, z }, i) =>
            !taken.has(i) &&
            name.toLowerCase() === all[index].name.toLowerCase() &&
            Math.abs(x - place.x) <= 0.5 &&
            Math.abs(z - place.z) <= 0.5,
        );
        if (at < 0) return null;
        taken.add(at);
        return all[at];
      }),
    }));
  }

  it("finds the first copy at each place, on maps made at random", () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 16807) % 2147483647;
      return seed % below;
    };
    let found = 0;
    for (const symmetry of SYMMETRIES)
      for (let map = 0; map < 40; map++) {
        const all: MapFeature[] = [];
        while (all.length < 60) {
          const one = {
            ...{ name: ["pine", "Pine", "rock"][random(3)], rot: random(360) },
            // Few enough places that some have several features, and the axes some.
            ...{
              x: 512 + (random(9) - 4) * 2.5,
              z: 512 + (random(9) - 4) * 2.5,
            },
          };
          all.push(one);
          // Copies, up to and just past the half elmo that is still the same place.
          for (const copy of mirroredFeature(one, symmetry, W, W)) {
            const off = [0, 0.5, -0.5, 0.51][random(4)];
            all.push({ ...one, ...copy, x: copy.x + off });
          }
        }
        const some = all.flatMap((_, i) => (random(3) === 0 ? [i] : []));
        const answer = withCopies(all, some, rule(symmetry));
        const right = lookedUp(all, some, rule(symmetry));
        answer.forEach(({ feature, copies }, n) => {
          expect(feature).toBe(right[n].feature);
          expect(copies.length).toBe(right[n].copies.length);
          copies.forEach((copy, k) => {
            expect(copy).toBe(right[n].copies[k]);
            if (copy) found++;
          });
        });
      }
    expect(found).toBeGreaterThan(1000);
  });

  it("finds none with Mirror off, nor one that is selected too", () => {
    const pair = [tree(100, 200), tree(924, 200)];
    const copies = (indices: number[], on: boolean) =>
      withCopies(pair, indices, rule("eastWest", on)).map((one) => one.copies);
    expect(copies([0], true)).toEqual([[pair[1]]]);
    expect(copies([0], false)).toEqual([[]]);
    expect(copies([0, 1], true)).toEqual([[null], [null]]);
  });
});

describe("movedCopies", () => {
  /** Where the copies go, and where `moveFeatures` puts all but the first feature. */
  const both = (all: MapFeature[], x: number, symmetry: Symmetry) => {
    const by = { x, z: 0 };
    const shown = movedCopies(
      withCopies(all, [0], rule(symmetry)),
      by,
      rule(symmetry),
    );
    const { features, selected } = moveFeatures(all, [0], by, rule(symmetry));
    const moved = features.filter((_, i) => i !== selected[0]);
    const places = (list: { x: number; z: number }[]) =>
      list.map(({ x, z }) => ({ x, z }));
    return [places(shown), places(moved)];
  };

  it("shows the copy that a feature gets when it comes off the axis", () => {
    const [shown, moved] = both([tree(512, 200)], -100, "eastWest");
    expect(shown).toEqual([{ x: 612, z: 200 }]);
    expect(shown).toEqual(moved);
  });

  it("shows more copies off one of two axes, and none for one that comes onto it", () => {
    const pair = [tree(512, 200), tree(512, 824)];
    const [shown, moved] = both(pair, -100, "bothMirrors");
    expect(shown).toHaveLength(3);
    expect(shown).toEqual(moved);
    expect(both([tree(412, 200), tree(612, 200)], 100, "eastWest")).toEqual([
      [],
      [],
    ]);
  });

  it("does not bring back a copy that was deleted", () => {
    expect(both([tree(100, 200)], 50, "eastWest")).toEqual([[], []]);
  });
});

describe("features in a ring", () => {
  it("move, turn and go with their copies", () => {
    const ring = rule("ring3");
    const { features } = placeFeature(
      [],
      { name: "treetype0", at: { x: 512, z: 300 }, rot: 0 },
      ring,
    );
    expect(features.map(({ rot }) => Math.round(rot))).toEqual([0, 240, 120]);
    const turned = turnFeatures(features, [1], 15, ring).features;
    expect(turned.map(({ rot }) => Math.round(rot))).toEqual([15, 255, 135]);
    const out = moveFeatures(turned, [0], { x: -512, z: -300 }, ring).features;
    expect(out).toHaveLength(1);
    const back = moveFeatures(out, [0], { x: 512, z: 300 }, ring).features;
    expect(back).toHaveLength(3);
    expect(deleteFeatures(back, [2], ring).features).toEqual([]);
  });
});
