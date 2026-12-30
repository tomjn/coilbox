import { describe, expect, it } from "vitest";
import { hasWet, RULES_ON, workingRules } from "./autoGround";
import {
  emptyMapDoc,
  type MapDoc,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import {
  addMaterial,
  builtInMaterial,
  changeRule,
  coverMaterials,
  coverWith,
  detailMaterials,
  materialsOf,
  removeMaterial,
  withRulesOff,
} from "./materialEdits";
import { heightsOf } from "./playability";

const EMPTY = emptyMapDoc();
const [ROCK, SAND, SEABED] = (["rock", "sand", "seabed"] as const).map((kind) =>
  builtInMaterial(kind, `.materials/${kind}.png`),
);
const CLAY = { ...ROCK, id: "clay", builtIn: undefined, name: "Red clay" };
const ON: MapDoc = {
  ...EMPTY,
  ...{ materials: { list: [ROCK, SAND, SEABED] }, autoGround: RULES_ON },
};
const ids = (doc: MapDoc) => materialsOf(doc).map(({ id }) => id);
const which = (doc: MapDoc, isPainted = false) => {
  const rules = workingRules(doc, isPainted);
  return rules && [rules.slopes.on, rules.shore.on, rules.seaBed.on];
};

describe("the rules in the document", () => {
  it("are read back, with fields that are not known", () => {
    const doc = {
      ...ON,
      autoGround: { ...RULES_ON, later: 1, seaBed: { on: true, soft: 3 } },
    };
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it.each([
    [
      { slopes: { ...RULES_ON.slopes, on: 1 } },
      "slopes.on must be true or false",
    ],
    [
      { shore: { ...RULES_ON.shore, land: -1 } },
      "shore.land must be 0 or more",
    ],
    [{ slopes: { on: true, to: 3 } }, "slopes.from must be a number"],
    [{ seaBed: undefined }, "seaBed must be an object"],
  ])("are refused with %j", (over, why) => {
    const text = JSON.stringify({ autoGround: { ...RULES_ON, ...over } });
    expect(parseMapDoc(text)).toEqual({ error: `autoGround.${why}` });
  });

  it("are all off in a project from before", () => {
    expect(which(EMPTY)).toBeUndefined();
    expect(coverMaterials(coverWith(EMPTY, SAND), "/m")).not.toHaveProperty(
      "rules",
    );
  });

  it("do nothing without a material of the list, and Sea bed not under a painted floor", () => {
    expect(which(ON)).toEqual([true, true, true]);
    expect(which(ON, true)).toEqual([true, true, false]);
    expect(which({ ...ON, materials: { list: [SAND] } })).toEqual([
      false,
      true,
      false,
    ]);
    const bed = changeRule(changeRule(ON, "slopes", { on: false }), "shore", {
      on: false,
    });
    expect(which(bed, true)).toBeUndefined();
  });
});

describe("a change of a rule", () => {
  it("brings its material in, and takes one that nothing uses any more out", () => {
    const one = changeRule(EMPTY, "slopes", { on: true }, ROCK);
    expect(ids(one)).toEqual(["rock"]);
    expect(one.autoGround).toEqual({
      ...RULES_ON,
      shore: { ...RULES_ON.shore, on: false },
      seaBed: { ...RULES_ON.seaBed, on: false },
    });
    expect(ids(changeRule(one, "slopes", {}, SAND))).toEqual(["sand"]);
    const off = changeRule(one, "slopes", { on: false, from: 20 });
    expect(off.materials).toBeUndefined();
    expect(off.autoGround?.slopes).toMatchObject({
      on: false,
      from: 20,
      material: "rock",
    });
  });

  it("follows Remove, where another material takes the place of one", () => {
    const clay = changeRule(addMaterial(ON, CLAY), "slopes", {}, CLAY);
    const doc = removeMaterial(clay, "clay", SAND);
    expect(doc.autoGround?.slopes.material).toBe("sand");
    expect(ids(doc)).toEqual(["sand", "seabed"]);
  });
});

describe("what Compile and ground detail are given", () => {
  const off = { "0,0": "a".repeat(64) };

  it("is the rules that show, with their materials and where they are kept off", () => {
    const doc = withRulesOff(coverWith(ON, SAND), off);
    const rules = workingRules(doc, true);
    const given = coverMaterials(doc, "/m", rules);
    expect(given).toEqual({
      ...{ folder: "/m", cover: "sand", rulesOff: off },
      rules: { ...RULES_ON, seaBed: { ...RULES_ON.seaBed, on: false } },
      list: [
        { ...{ id: "sand", name: "Sand" }, tones: SAND.tones },
        { ...{ id: "rock", name: "Rock" }, rough: true },
      ].map((one, n) => ({
        ...one,
        picture: [SAND, ROCK][n].picture,
        tileSize: 512,
        angle: 0,
      })),
    });
    const { materials } = detailMaterials(doc, "/m", rules);
    expect(materials).toMatchObject({ rules, rulesOff: off });
    expect(materials?.list.map(({ detail }) => detail)).toEqual([
      "shore",
      "rock",
    ]);
  });

  it("is what it was for a cover alone, also where a rule was kept off once", () => {
    const doc = withRulesOff(coverWith(EMPTY, SAND), off);
    expect(Object.keys(coverMaterials(doc, "/m") ?? {})).toEqual([
      "folder",
      "list",
      "cover",
    ]);
    expect(withRulesOff(doc, {}).strokes).toBeUndefined();
  });
});

it("tells whether any ground is under water", () => {
  const ground = (words: number[], low: number) =>
    heightsOf(
      { words: Uint16Array.from(words), width: 2, height: 1 },
      low,
      100,
    );
  expect(hasWet(ground([0, 65535], -10))).toBe(true);
  expect(hasWet(ground([0, 65535], 0))).toBe(false);
  expect(hasWet(ground([32768, 65535], -10))).toBe(false);
});
