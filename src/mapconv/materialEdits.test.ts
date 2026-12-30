import { describe, expect, it } from "vitest";
import { addLandform, deleteLandform, makeLandformOf } from "./landformEdits";
import {
  emptyMapDoc,
  type MapDoc,
  type Material,
  parseMapDoc,
  type Ramp,
  serializeMapDoc,
} from "./mapDoc";
import {
  addedMaterial,
  addMaterial,
  builtInMaterial,
  changeMaterial,
  changeRule,
  coverMaterials,
  coverOf,
  coverWith,
  detailMaterials,
  hasFormerPicture,
  laidMaterials,
  listedMaterial,
  MATERIAL_KINDS,
  materialsOf,
  newMaterial,
  paintedMaterials,
  paintWith,
  removeMaterial,
  usedMaterials,
  withListed,
  withRenewed,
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
    [
      { detail: "mud" },
      "detail must be one of rock, pebbles, ground, shore, none",
    ],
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
    expect(coverMaterials(read.doc, "/m")).toBeUndefined();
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
    expect(coverMaterials(doc, "/m")).toEqual({
      folder: "/m",
      list: [
        {
          ...{ id: "sand", name: "Sand", picture: SAND.picture },
          ...{ tileSize: 512, angle: 0, tones: SAND.tones },
        },
      ],
      cover: "sand",
    });
    expect(coverMaterials(coverWith(doc, CLAY), "/m")?.list).toEqual([
      expect.objectContaining({ id: "clay", name: CLAY.name }),
    ]);
    expect(coverMaterials(EMPTY, "/m")).toBeUndefined();
    expect(coverMaterials(doc, "")).toBeUndefined();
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
    ["metal", "none"],
    ["metalRibs", "none"],
  ]);
  expect(addedMaterial("Clay", "a").id).toMatch(/^[0-9a-f-]{36}$/);
});

describe("a Metal from before its picture had cells", () => {
  /** As 1.43.0 made it, which had Rock, and as coilbox made it after that. */
  const FORMER: Material = {
    ...{ id: "metal", builtIn: "metal", picture: ".materials/old.png" },
    ...{ tileSize: 512, angle: 0, detail: "rock" },
  };
  const BARE: Material = { ...FORMER, detail: "none" };
  const TODAY = builtInMaterial("metal", ".materials/new.png");
  const listed = (material: Material): MapDoc => ({
    ...EMPTY,
    materials: { list: [material] },
  });
  const squares = { "0,0": "a".repeat(64) };

  it("is as coilbox makes it today, but for its cells and what goes with them", () => {
    expect(TODAY).toEqual({
      ...{ ...BARE, picture: ".materials/new.png" },
      ...{ tileSize: 2048, cells: 16, shine: true },
    });
  });

  it("leaves the list when nothing uses it, but for one that the author changed", () => {
    for (const own of [FORMER, BARE, TODAY]) {
      const doc = coverWith(EMPTY, own);
      expect(materialsOf(doc)).toEqual([own]);
      expect(coverWith(doc, null)).toEqual(EMPTY);
      const turned = coverWith(EMPTY, { ...own, angle: 30 });
      expect(ids(coverWith(turned, null))).toEqual(["metal"]);
    }
    const gravel: Material = { ...FORMER, detail: "pebbles" };
    expect(ids(addMaterial(EMPTY, gravel))).toEqual(["metal"]);
  });

  it("is the map's own as long as it is on the map, and none after", () => {
    const turned = { ...FORMER, angle: 30 };
    expect(listedMaterial(coverWith(EMPTY, turned), "metal")).toEqual(turned);
    expect(listedMaterial(listed(turned), "metal")).toBeUndefined();
    expect(listedMaterial(listed(TODAY), "metal")).toEqual(TODAY);
    expect(listedMaterial(listed(CLAY), "clay")).toEqual(CLAY);
  });

  it("gives the new one its angle, its detail and the size of its plates", () => {
    const fresh = (material: Material) =>
      newMaterial(listed(material), "metal", ".materials/new.png");
    expect(fresh(FORMER)).toEqual(TODAY);
    expect(fresh(BARE)).toEqual(TODAY);
    const own: Material = {
      ...{ ...FORMER, tileSize: 256, angle: 30, detail: "pebbles" },
    };
    expect(fresh(own)).toEqual({
      ...{ ...TODAY, tileSize: 1024, angle: 30, detail: "pebbles" },
    });
    expect(fresh({ ...TODAY, angle: 5 })).toEqual(TODAY);
  });

  it("goes for the new one in every way to put a material on the map", () => {
    const doc = listed({ ...FORMER, angle: 30 });
    const own = newMaterial(doc, "metal", ".materials/new.png");
    const painted = paintWith(doc, {
      ...{ squares, order: ["metal"], material: own },
    });
    for (const next of [
      coverWith(doc, own),
      changeRule(doc, "slopes", { on: true }, own),
      changeMaterial(doc, own, {}),
      painted,
      withListed(doc, own),
    ])
      expect(materialsOf(next)).toEqual([own]);
  });

  it("stays under a stroke of its own", () => {
    const doc = coverWith(EMPTY, FORMER);
    const stroke = { squares, order: ["metal"], material: FORMER };
    expect(materialsOf(paintWith(doc, stroke))).toEqual([FORMER]);
  });

  it("is given to Compile without cells, and the one of today with them", () => {
    const sent = (material: Material) =>
      coverMaterials(coverWith(EMPTY, material), "/m")?.list[0];
    expect(sent(FORMER)).not.toHaveProperty("cells");
    expect(sent(TODAY)).toMatchObject({ tileSize: 2048, cells: 16 });
    const [detail] =
      detailMaterials(coverWith(EMPTY, TODAY), "/m").materials?.list ?? [];
    expect(detail).toMatchObject({ detail: "none", cells: 16 });
  });
});

describe("the shine of a material", () => {
  const sent = (material: Material) =>
    coverMaterials(coverWith(EMPTY, material), "/m")?.list[0];
  const from = (kind: "metal" | "metalRibs") => {
    const { shine: _, ...before } = builtInMaterial(kind, ".materials/a.png");
    return before;
  };

  it("is there for the two metals alone, and Compile hears of it", () => {
    const shining = MATERIAL_KINDS.filter(
      (kind) => sent(builtInMaterial(kind, "a.png"))?.shine,
    );
    expect(shining).toEqual(["metal", "metalRibs"]);
    expect(sent({ ...CLAY, shine: false })).not.toHaveProperty("shine");
  });

  it("is turned on slanted walls for Ribbed metal alone", () => {
    const turning = MATERIAL_KINDS.filter(
      (kind) => sent(builtInMaterial(kind, "a.png"))?.turns,
    );
    expect(turning).toEqual(["metalRibs"]);
    expect(sent(CLAY)).not.toHaveProperty("turns");
  });

  it("has to be true or false in the file", () => {
    const read = (shine: unknown) =>
      parseMapDoc(
        JSON.stringify({ materials: { list: [{ ...CLAY, shine }] } }),
      );
    for (const shine of [true, false])
      expect(read(shine)).toHaveProperty("doc.materials.list.0.shine", shine);
    for (const shine of ["yes", 1, null])
      expect(read(shine)).toEqual({
        error: expect.stringContaining("materials.list[0].shine"),
      });
  });

  it("does not come by itself to a metal from before", () => {
    for (const kind of ["metal", "metalRibs"] as const) {
      const before = from(kind);
      const doc = coverWith(EMPTY, before);
      expect(listedMaterial(doc, kind)).toEqual(before);
      expect(materialsOf(doc)).toEqual([before]);
      expect(sent(before)).not.toHaveProperty("shine");
      // Nothing about it is the author's, so it leaves the list with the cover.
      expect(coverWith(doc, null)).toEqual(EMPTY);
    }
  });

  it("comes with the look, and to one that is put on the map again", () => {
    for (const kind of ["metal", "metalRibs"] as const) {
      const today = builtInMaterial(kind, ".materials/b.png");
      const own = { ...from(kind), angle: 30, tileSize: 700 };
      const turned = { ...today, angle: 30, tileSize: 700 };
      const doc = coverWith(EMPTY, own);
      expect(materialsOf(withRenewed(doc, today))).toEqual([turned]);
      const off = coverWith(doc, null);
      expect(materialsOf(off)).toEqual([own]);
      expect(listedMaterial(off, kind)).toBeUndefined();
      expect(newMaterial(off, kind, ".materials/b.png")).toEqual(turned);
      const dull = coverWith(EMPTY, { ...own, shine: false });
      expect(withRenewed(dull, today)).toBe(dull);
    }
  });
});

describe("the materials of ramps and paths", () => {
  const ramp: Ramp = {
    ...{ id: "r", kind: "ramp", width: 64, side: 32, runIn: 0, runOut: 0 },
    from: { x: 100, z: 100, height: 0 },
    to: { x: 300, z: 100, height: 0 },
  };
  const map = { width: 1024, height: 1024, symmetry: "none" } as const;
  const made = (doc: MapDoc, part: "material" | "sideMaterial", of: Material) =>
    makeLandformOf(doc, "r", map, part, of);
  const start = addLandform(addMaterial(EMPTY, CLAY), ramp, map);
  const doc = made(made(start, "material", SAND), "sideMaterial", CLAY);

  it("are in the list and are read back", () => {
    expect(ids(doc)).toEqual(["clay", "sand"]);
    expect(doc.landforms?.[0]).toMatchObject({
      ...{ material: "sand", sideMaterial: "clay" },
    });
    expect(usedMaterials(doc)).toEqual([SAND, CLAY]);
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
    const wrong = JSON.stringify({ landforms: [{ ...ramp, material: 3 }] });
    expect(parseMapDoc(wrong)).toEqual({
      error: "landforms[0].material must be text",
    });
  });

  it("leave the list with None, and with the ramp", () => {
    const none = makeLandformOf(doc, "r", map, "material", null);
    expect(ids(none)).toEqual(["clay"]);
    expect(none.landforms?.[0]).not.toHaveProperty("material");
    expect(ids(deleteLandform(doc, "r", map))).toEqual(["clay"]);
    // Not while something else uses it.
    const covered = coverWith(doc, SAND);
    expect(ids(deleteLandform(covered, "r", map))).toEqual(["clay", "sand"]);
  });

  it("are changed where another takes the place of one", () => {
    const next = removeMaterial(doc, "clay", ROCK);
    expect(ids(next)).toEqual(["sand", "rock"]);
    expect(next.landforms?.[0]).toMatchObject({
      ...{ material: "sand", sideMaterial: "rock" },
    });
    const both = removeMaterial(doc, "clay", SAND);
    expect(ids(both)).toEqual(["sand"]);
    expect(both.landforms?.[0].sideMaterial).toBe("sand");
  });

  it("change nothing where the ramp is gone", () => {
    expect(makeLandformOf(EMPTY, "r", map, "material", SAND)).toBe(EMPTY);
  });

  it("are given to what lays and what reads the ground, and not to the cover", () => {
    expect(laidMaterials(doc)).toEqual([SAND, CLAY]);
    expect(coverMaterials(doc, "/m")).toBeUndefined();
    const { landforms } = doc;
    const { materials, ...rest } = detailMaterials(doc, "/m");
    expect(materials?.list.map(({ id }) => id)).toEqual(["sand", "clay"]);
    expect(rest).toEqual({ landforms });
    expect(detailMaterials(start, "/m")).toEqual({});
  });
});

describe("paint", () => {
  const NAME = "a".repeat(64);
  const squares = { "0,0": NAME };
  const order = ["sand", "clay", "sand"];
  const listed = addMaterial(EMPTY, CLAY);
  const doc = paintWith(listed, { squares, order, material: SAND });

  it("puts its material in the list once, and never over a changed one", () => {
    expect(ids(doc)).toEqual(["clay", "sand"]);
    expect(doc.strokes).toEqual({ order, paint: squares });
    expect(paintedMaterials(doc)).toEqual([SAND, CLAY]);
    const larger = changeMaterial(doc, SAND, { tileSize: 100 });
    const again = paintWith(larger, { squares, order, material: SAND });
    expect(materialsOf(again)[1].tileSize).toBe(100);
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it("is gone without a trace once there is none, and leaves the heights", () => {
    const none = { squares: {}, order: [], material: null };
    expect(paintWith(doc, none)).toEqual(listed);
    const heights = { ...doc, strokes: { ...doc.strokes, heights: squares } };
    expect(paintWith(heights, none).strokes).toEqual({ heights: squares });
  });

  it("keeps the planes where another material takes the place of one", () => {
    const next = removeMaterial(doc, "sand", CLAY);
    expect(next.strokes).toEqual({
      order: ["clay", "clay", "clay"],
      paint: squares,
    });
    expect(ids(next)).toEqual(["clay"]);
  });

  it("is given to ground detail with each kind, and not to the cover", () => {
    const covered = coverWith(doc, ROCK);
    expect(coverMaterials(doc, "/m")).toBeUndefined();
    expect(coverMaterials(covered, "/m")?.list.map(({ id }) => id)).toEqual([
      "rock",
    ]);
    const { materials, painted } = detailMaterials(covered, "/m");
    expect(materials?.cover).toBe("rock");
    expect(materials?.list.map(({ id, detail }) => [id, detail])).toEqual([
      ["rock", "rock"],
      ["sand", "shore"],
      ["clay", "ground"],
    ]);
    expect(painted).toEqual({ order, squares });
    expect(detailMaterials(EMPTY, "/m")).toEqual({});
  });
});

describe("how a material lies", () => {
  const KINDS = ["rock", "soil", "grass", "sand"] as const;
  const from = (kind: (typeof KINDS)[number]) => {
    const today = builtInMaterial(kind, ".materials/a.png");
    const { rough: _, tones: __, ...before } = today;
    return before as Material;
  };

  it("stays as it was on a map from before, and is no change of the author's", () => {
    for (const kind of KINDS) {
      const doc = coverWith(EMPTY, from(kind));
      expect(materialsOf(doc)).toEqual([from(kind)]);
      const [given] = coverMaterials(doc, "/m")?.list ?? [];
      expect(given).not.toHaveProperty("rough");
      expect(given).not.toHaveProperty("tones");
      expect(coverWith(doc, null)).toEqual(EMPTY);
    }
  });

  it("comes with the look, and the author's own numbers stay", () => {
    for (const kind of KINDS) {
      const today = builtInMaterial(kind, ".materials/b.png");
      const doc = coverWith(EMPTY, { ...from(kind), angle: 30 });
      expect(materialsOf(withRenewed(doc, today))).toEqual([
        { ...today, angle: 30 },
      ]);
    }
  });

  it("has another picture today only for rock and soil", () => {
    const former = KINDS.filter((kind) => hasFormerPicture(from(kind)));
    expect(former).toEqual(["rock", "soil"]);
    expect(hasFormerPicture(builtInMaterial("rock", "a.png"))).toBe(false);
  });

  it("is left out for one with cells and one that turns on slanted walls", () => {
    for (const kind of ["metal", "metalRibs"] as const) {
      const lay = { rough: true, tones: builtInMaterial("sand", "").tones };
      const doc = coverWith(EMPTY, { ...builtInMaterial(kind, "a"), ...lay });
      const [given] = coverMaterials(doc, "/m")?.list ?? [];
      expect(given).not.toHaveProperty("rough");
      expect(given).not.toHaveProperty("tones");
    }
  });

  it("is only of those four", () => {
    const laid = MATERIAL_KINDS.filter((kind) => {
      const { rough, tones } = builtInMaterial(kind, "a.png");
      return rough || tones;
    });
    expect([...laid].sort()).toEqual([...KINDS].sort());
  });
});
