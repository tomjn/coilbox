import { describe, expect, it } from "vitest";
import {
  emptyMapDoc,
  type MapDoc,
  type Material,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import {
  addedMaterial,
  addMaterial,
  builtInMaterial,
  changeMaterial,
  coverOf,
  coverWith,
  groundMaterials,
  MATERIAL_KINDS,
  materialsOf,
  removeMaterial,
  usedMaterials,
} from "./materialEdits";

const EMPTY = emptyMapDoc();
const SAND = builtInMaterial("sand", ".materials/coilbox-1.png");
const ROCK = builtInMaterial("rock", ".materials/coilbox-2.png");
const CLAY: Material = {
  ...{ id: "clay", name: "Red clay", picture: ".materials/coilbox-3.jpg" },
  ...{ tileSize: 256, angle: 30, detail: "ground" },
};
const ids = (doc: MapDoc) => materialsOf(doc).map(({ id }) => id);

describe("the materials in the document", () => {
  it("are read back, with fields that are not known", () => {
    const materials = {
      list: [SAND, { ...CLAY, wetness: 3 }],
      ...{ cover: "sand", later: [1] },
    };
    const doc = { ...EMPTY, materials };
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it.each([
    [{ id: 3 }, "id must be text"],
    [{ picture: undefined }, "picture must be text"],
    [{ tileSize: 0 }, "tileSize must be above 0"],
    [{ angle: "30" }, "angle must be a number"],
    [{ detail: "mud" }, "detail must be one of rock, pebbles, ground, shore"],
  ])("are refused with %j", (over, why) => {
    const text = JSON.stringify({
      materials: { list: [{ ...CLAY, ...over }] },
    });
    expect(parseMapDoc(text)).toEqual({ error: `materials.list[0].${why}` });
  });

  it("have no cover where it is not in the list", () => {
    const text = JSON.stringify({ materials: { list: [CLAY], cover: "gone" } });
    const read = parseMapDoc(text);
    if ("error" in read) throw new Error(read.error);
    expect(coverOf(read.doc)).toBeUndefined();
    expect(usedMaterials(read.doc)).toEqual([]);
    expect(groundMaterials(read.doc, "/m")).toBeUndefined();
  });
});

describe("a cover", () => {
  it("puts the material in the list once", () => {
    const once = coverWith(EMPTY, SAND);
    expect(once.materials).toEqual({ list: [SAND], cover: "sand" });
    expect(coverWith(once, SAND)).toEqual(once);
  });

  it("takes one of coilbox's own out of the list where nothing uses it any more", () => {
    const sand = coverWith(EMPTY, SAND);
    expect(ids(coverWith(sand, ROCK))).toEqual(["rock"]);
    expect(coverWith(sand, null)).toEqual(EMPTY);
  });

  it("leaves one that the author changed or added", () => {
    let doc = coverWith(addMaterial(EMPTY, CLAY), SAND);
    doc = changeMaterial(doc, SAND, { tileSize: 100 });
    doc = coverWith(doc, null);
    expect(ids(doc)).toEqual(["clay", "sand"]);
    expect(doc.materials).not.toHaveProperty("cover");
  });

  it("is all that Compile is given", () => {
    const doc = coverWith(addMaterial(EMPTY, CLAY), SAND);
    expect(groundMaterials(doc, "/m")).toEqual({
      folder: "/m",
      list: [
        {
          ...{ id: "sand", name: "Sand", picture: SAND.picture },
          ...{ tileSize: 512, angle: 0 },
        },
      ],
      cover: "sand",
    });
    expect(groundMaterials(coverWith(doc, CLAY), "/m")?.list).toEqual([
      expect.objectContaining({ id: "clay", name: CLAY.name }),
    ]);
    expect(groundMaterials(EMPTY, "/m")).toBeUndefined();
    expect(groundMaterials(doc, "")).toBeUndefined();
  });
});

describe("a change", () => {
  it("is made to one that is not in the list yet, and keeps the angle under a turn", () => {
    const doc = changeMaterial(EMPTY, SAND, { angle: -30 });
    expect(materialsOf(doc)).toEqual([{ ...SAND, angle: 330 }]);
    expect(changeMaterial(doc, SAND, { angle: 0 })).toEqual(EMPTY);
  });
});

describe("Remove", () => {
  const both = coverWith(addMaterial(EMPTY, CLAY), CLAY);

  it("puts the other in its place wherever the map uses it", () => {
    const doc = removeMaterial(both, "clay", SAND);
    expect(doc.materials).toEqual({ list: [SAND], cover: "sand" });
  });

  it("leaves nothing of one that is not used", () => {
    expect(removeMaterial(addMaterial(EMPTY, CLAY), "clay")).toEqual(EMPTY);
  });
});

it("coilbox's own are those of the contract", () => {
  expect(
    MATERIAL_KINDS.map((kind) => [kind, builtInMaterial(kind, "").detail]),
  ).toEqual([
    ["grass", "ground"],
    ["dryGrass", "ground"],
    ["soil", "pebbles"],
    ["sand", "shore"],
    ["rock", "rock"],
    ["snow", "ground"],
    ["seabed", "shore"],
    ["metal", "rock"],
  ]);
  expect(addedMaterial("Clay", "a").id).toMatch(/^[0-9a-f-]{36}$/);
});
