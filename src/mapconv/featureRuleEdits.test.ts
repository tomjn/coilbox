/** The rules of Automatic features in the document (issue #7426). */
import { describe, expect, it } from "vitest";
import {
  addFeatureRule,
  changeFeatureRule,
  newRule,
  removeFeatureRule,
  renameInRules,
  takeOverRule,
} from "./featureRuleEdits";
import {
  emptyMapDoc,
  featuresOutput,
  type MapDoc,
  type MapFeature,
  OWN_GROUND,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import {
  addedMaterial,
  addMaterial,
  builtInMaterial,
  coverWith,
  isMaterialUsed,
  removeMaterial,
} from "./materialEdits";
import { resizeDoc, resizedBy } from "./resizePlaced";

const EMPTY = emptyMapDoc();
const MAP = { width: 4096, height: 4096 };
const GRASS = builtInMaterial("grass", ".materials/grass.png");
const RULE = { ...newRule(EMPTY, "trees", MAP, 1), types: ["fir"] };
const tree = (x: number): MapFeature => ({ name: "fir", x, z: 5, rot: 0 });
const WITH: MapDoc = addFeatureRule(EMPTY, RULE, []);

describe("the document", () => {
  it("has its rules read back, with fields that are not known", () => {
    const doc = {
      ...EMPTY,
      features: [{ ...tree(3), room: 24 }],
      featureRules: [{ ...RULE, later: { a: 1 } }],
    };
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it("is written as before without any", () => {
    const text = serializeMapDoc(EMPTY);
    expect(text).not.toContain("featureRules");
    const none = removeFeatureRule(WITH, RULE.id);
    expect(serializeMapDoc(none)).toBe(text);
  });

  it.each([
    [{ types: "fir" }, "types must be a list"],
    [{ materials: [1] }, "materials[0] must be text"],
    [{ spacing: 0 }, "spacing must be above 0"],
    [{ density: -1 }, "density must be 0 or more"],
    [{ heightTo: "high" }, "heightTo must be a number"],
    [{ avoidRoads: null }, "avoidRoads must be true or false"],
    [{ origin: { x: 1 } }, "origin.z must be a number"],
  ])("is refused with %j in a rule", (over, why) => {
    const text = JSON.stringify({ featureRules: [{ ...RULE, ...over }] });
    expect(parseMapDoc(text)).toEqual({ error: `featureRules[0].${why}` });
  });

  it("is refused with a room below 0 for a feature", () => {
    const text = JSON.stringify({ features: [{ ...tree(3), room: -1 }] });
    const error = "features[0].room must be 0 or more";
    expect(parseMapDoc(text)).toEqual({ error });
  });

  it("goes in the map file with a rule alone", () => {
    expect(featuresOutput(EMPTY)).toBe("none");
    expect(featuresOutput(WITH)).toBe("smf");
  });
});

describe("a new rule", () => {
  it("has trees grow on what covers the map, and rocks anywhere below a cliff", () => {
    expect(newRule(EMPTY, "trees", MAP).materials).toEqual([OWN_GROUND]);
    const covered = coverWith(EMPTY, GRASS);
    expect(newRule(covered, "trees", MAP).materials).toEqual(["grass"]);
    const rocks = newRule(covered, "rocks", MAP);
    expect(rocks.materials).toEqual([]);
    expect(rocks.cliffDistance).toBeGreaterThan(0);
  });

  it("has trees further apart on a map above the usual size", () => {
    const spacing = (units: number) => {
      const side = units * 512;
      const { spacing } = newRule(EMPTY, "trees", {
        ...{ width: side, height: side },
      });
      return spacing;
    };
    expect(spacing(8)).toBe(spacing(16));
    expect(spacing(32)).toBe(spacing(16) * 2);
  });

  it("takes the features of the files, where the document has none", () => {
    const files = [tree(1), tree(2)];
    const first = addFeatureRule(EMPTY, RULE, files);
    expect(first.features).toEqual(files);
    const second = addFeatureRule(first, { ...RULE, id: "b" }, [tree(9)]);
    expect(second.features).toEqual(files);
    expect(second.featureRules?.map(({ id }) => id)).toEqual([RULE.id, "b"]);
    const own = { ...EMPTY, features: [tree(7)] };
    expect(addFeatureRule(own, RULE, files).features).toEqual([tree(7)]);
  });
});

describe("a change", () => {
  it("is to one rule, and leaves an empty limit out", () => {
    const two = addFeatureRule(WITH, { ...RULE, id: "b" }, []);
    const next = changeFeatureRule(two, "b", {
      ...{ density: 5, heightFrom: undefined },
    });
    expect(next.featureRules?.[0]).toBe(RULE);
    expect(next.featureRules?.[1].density).toBe(5);
    expect(next.featureRules?.[1]).not.toHaveProperty("heightFrom");
  });

  it("makes the features the author's own, which keep their room", () => {
    const doc = { ...WITH, features: [tree(1)] };
    const next = takeOverRule(doc, RULE.id, [tree(2)]);
    expect(next.featureRules).toBeUndefined();
    expect(next.features).toEqual([
      tree(1),
      { ...tree(2), room: RULE.spacing },
    ]);
    const off = changeFeatureRule(doc, RULE.id, { avoidFeatures: false });
    expect(takeOverRule(off, RULE.id, [tree(2)]).features).toEqual([
      tree(1),
      tree(2),
    ]);
  });
});

it("follows Remove, where another material takes the place of one", () => {
  const clay = addedMaterial("Clay", "c.png");
  const listed = changeFeatureRule(addMaterial(WITH, clay), RULE.id, {
    materials: [clay.id, "grass"],
  });
  expect(isMaterialUsed(listed, clay.id)).toBe(true);
  expect(isMaterialUsed(WITH, clay.id)).toBe(false);
  const next = removeMaterial(listed, clay.id, GRASS);
  expect(next.featureRules?.[0].materials).toEqual(["grass"]);
});

it("moves the pattern with the ground when the size of the map changes", () => {
  const resized = resizedBy(MAP, { west: 2, east: 0, north: -2, south: 4 });
  const world = {
    find: () => undefined,
    sizeOf: () => ({ sizeX: 0, sizeZ: 0, guessed: true }),
  };
  const { doc } = resizeDoc(WITH, resized, world as never);
  expect(doc.featureRules?.[0].origin).toEqual({ x: 1024, z: -1024 });
});

it("follows a new name of one of the map's own features", () => {
  const two = changeFeatureRule(WITH, RULE.id, { types: ["My_Rock", "fir"] });
  const next = renameInRules(two, "my_rock", "boulder");
  expect(next.featureRules?.[0].types).toEqual(["boulder", "fir"]);
  expect(renameInRules(WITH, "my_rock", "boulder")).toBe(WITH);
});

it("keeps one of coilbox's own that only a rule grows on in the list", () => {
  const clay = addedMaterial("Clay", ".materials/clay.png");
  const rule = { ...RULE, materials: [clay.id] };
  const doc = addFeatureRule(addMaterial(EMPTY, clay), rule, []);
  const next = removeMaterial(doc, clay.id, GRASS);
  expect(next.featureRules?.[0].materials).toEqual(["grass"]);
  expect(next.materials?.list).toEqual([GRASS]);
});
