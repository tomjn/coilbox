import { describe, expect, it } from "vitest";
import {
  emptyMapDoc,
  featuresOutput,
  type MapDoc,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";

const FULL: MapDoc = {
  version: 1,
  symmetry: "none",
  metalSpots: [{ x: 512, z: 256, metal: 2 }],
  startBoxes: [
    {
      nameLong: "North",
      nameShort: "N",
      startPoints: [{ x: 1024, z: 512 }],
      boxes: [
        [
          { x: 0, z: 0 },
          { x: 2048, z: 0 },
          { x: 2048, z: 1024 },
          { x: 0, z: 1024 },
        ],
      ],
    },
  ],
  features: [{ name: "tree1", x: 100.5, z: 200, rot: 90 }],
  outputs: { startBoxes: true, metalLua: false },
};

describe("parseMapDoc", () => {
  it("reads no file and an empty file as a document with nothing placed", () => {
    expect(parseMapDoc(null)).toEqual({ doc: emptyMapDoc() });
    expect(parseMapDoc("")).toEqual({ doc: emptyMapDoc() });
    expect(parseMapDoc("  \n")).toEqual({ doc: emptyMapDoc() });
    expect(parseMapDoc("{}")).toEqual({ doc: emptyMapDoc() });
  });

  it("reads a full file back the way it was saved", () => {
    expect(parseMapDoc(serializeMapDoc(FULL))).toEqual({ doc: FULL });
  });

  it("keeps a field it does not know, in the document and in an entry", () => {
    const text = JSON.stringify({
      ...FULL,
      version: 2,
      guides: [{ x: 1 }],
      metalSpots: [{ x: 1, z: 2, metal: 3, label: "mid" }],
    });
    const parsed = parseMapDoc(text);
    if (!("doc" in parsed)) throw new Error(parsed.error);
    expect(parsed.doc.version).toBe(2);
    expect(parsed.doc.guides).toEqual([{ x: 1 }]);
    const saved = JSON.parse(serializeMapDoc(parsed.doc));
    expect(saved.guides).toEqual([{ x: 1 }]);
    expect(saved.metalSpots[0].label).toBe("mid");
  });

  it("refuses a position that is not a number, and names it", () => {
    const bad = (patch: object) =>
      parseMapDoc(JSON.stringify({ ...FULL, ...patch }));
    expect(
      bad({ metalSpots: [FULL.metalSpots[0], { x: "5", z: 1, metal: 1 }] }),
    ).toEqual({ error: "metalSpots[1].x must be a number" });
    expect(bad({ features: [{ name: "t", x: 1, z: null, rot: 0 }] })).toEqual({
      error: "features[0].z must be a number",
    });
    expect(
      bad({
        startBoxes: [
          { ...FULL.startBoxes[0], boxes: [[{ x: 0, z: 0 }, { x: 1 }]] },
        ],
      }),
    ).toEqual({ error: "startBoxes[0].boxes[0][1].z must be a number" });
  });

  it("refuses a field of the wrong type", () => {
    expect(parseMapDoc('{"version":0}')).toEqual({
      error: "version must be a whole number, 1 or more",
    });
    expect(parseMapDoc('{"symmetry":3}')).toEqual({
      error: "symmetry must be text",
    });
    expect(parseMapDoc('{"features":{}}')).toEqual({
      error: "features must be a list",
    });
    expect(parseMapDoc('{"outputs":{"a":1}}')).toEqual({
      error: "outputs.a must be true, false or text",
    });
    expect(parseMapDoc("[]")).toEqual({
      error: "coilbox-map.json must be an object",
    });
  });

  it("reports text that is not JSON", () => {
    const result = parseMapDoc("{ nope");
    expect("error" in result && result.error).toContain("not valid JSON");
  });

  it("keeps a way of writing the features, as text, through a save", () => {
    const text = '{"outputs":{"features":"lua","metalLua":true}}';
    const parsed = parseMapDoc(text);
    expect("doc" in parsed && parsed.doc.outputs).toEqual({
      features: "lua",
      metalLua: true,
    });
    expect(
      parseMapDoc(serializeMapDoc((parsed as { doc: MapDoc }).doc)),
    ).toEqual(parsed);
  });
});

describe("featuresOutput", () => {
  const placed = { ...emptyMapDoc(), features: FULL.features };

  it("starts a project with placed features on the map file", () => {
    expect(featuresOutput(placed)).toBe("smf");
  });

  it("writes nothing for a project with no features that has not chosen", () => {
    expect(featuresOutput(emptyMapDoc())).toBe("none");
  });

  it("follows the choice saved, whether or not features are placed", () => {
    for (const way of ["smf", "lua", "none"] as const) {
      expect(featuresOutput({ ...placed, outputs: { features: way } })).toBe(
        way,
      );
      expect(
        featuresOutput({ ...emptyMapDoc(), outputs: { features: way } }),
      ).toBe(way);
    }
  });

  it("writes nothing for a way a newer coilbox saved", () => {
    expect(
      featuresOutput({ ...placed, outputs: { features: "scatter" } }),
    ).toBe("none");
    expect(featuresOutput({ ...placed, outputs: { features: true } })).toBe(
      "none",
    );
  });
});
