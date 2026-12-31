import { describe, expect, it } from "vitest";
import {
  emptyMapDoc,
  featuresOutput,
  type MapDoc,
  marksOf,
  missingMarkPictures,
  parseMapDoc,
  placedMarks,
  serializeMapDoc,
} from "./mapDoc";
import { choosePointKind, movePoint } from "./overlayEdits";

describe("the pictures of points", () => {
  const made: MapDoc = {
    ...emptyMapDoc(),
    metalSpots: [
      { x: 90, z: 90, metal: 1, marks: [{ picture: "ore", x: 0, z: 0 }] },
    ],
    overlays: [
      {
        key: "oil",
        color: "#000000",
        kinds: [
          { id: "small", picture: "drip" },
          { id: "large", picture: "pool" },
          { id: "bare", feature: "derrick" },
        ],
        points: [
          { x: 50, z: 60, rot: 0, kind: "large" },
          { x: 10, z: 20, rot: 0, kind: "small" },
          { x: 1, z: 1, rot: 0, kind: "bare" },
          { x: 2, z: 2, rot: 0 },
        ],
      },
    ],
    markPictures: { ore: "ore.png", drip: "drip.png", pool: "pool.png" },
  };
  const rule = {
    symmetry: "none",
    worldWidth: 512,
    worldHeight: 512,
    on: false,
  } as const;

  it("are stamped at their points, over those of spots", () => {
    expect(placedMarks(made)).toEqual([
      { picture: "ore.png", x: 90, z: 90 },
      { picture: "drip.png", x: 10, z: 20 },
      { picture: "pool.png", x: 50, z: 60 },
    ]);
  });

  it("follow a point that moves or changes its kind", () => {
    const moved = movePoint(made, 0, 0, { x: 70, z: 80 }, rule).doc;
    expect(placedMarks(choosePointKind(moved, 0, 0, "small"))).toContainEqual({
      picture: "drip.png",
      x: 70,
      z: 80,
    });
  });
});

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

  it("reads terrain tiles in order and names a bad one", () => {
    const tile = { id: "t1", set: "demo", tile: "hill", x: -128, z: 256 };
    const tiles = [
      { ...tile, height: 2.5, later: 90 },
      { ...tile, id: "t2", height: -4 },
    ];
    const parsed = parseMapDoc(JSON.stringify({ ...FULL, tiles }));
    if (!("doc" in parsed)) throw new Error(parsed.error);
    expect(parsed.doc.tiles).toEqual(tiles);
    expect(JSON.parse(serializeMapDoc(parsed.doc)).tiles).toEqual(tiles);

    const bad = (patch: object) =>
      parseMapDoc(JSON.stringify({ tiles: [tiles[0], { ...tile, ...patch }] }));
    expect(bad({})).toEqual({ error: "tiles[1].height must be a number" });
    expect(bad({ height: 1, x: "0" })).toEqual({
      error: "tiles[1].x must be a number",
    });
    expect(bad({ height: 1, set: 4 })).toEqual({
      error: "tiles[1].set must be text",
    });
  });

  it("reads patches in order and names a bad one", () => {
    const patch = {
      ...{ id: "p1", name: "Road", picture: ".patches/a.png", x: -3.5, z: 256 },
      ...{ sizeX: 300, sizeZ: 200.5, angle: 30, blend: 0 },
    };
    const patches = [
      { ...patch, mirror: true, heights: "h.png", low: -4, high: 9 },
      { ...patch, id: "p2", since: 3 },
    ];
    const parsed = parseMapDoc(JSON.stringify({ ...FULL, patches }));
    if (!("doc" in parsed)) throw new Error(parsed.error);
    expect(parsed.doc.patches).toEqual(patches);
    expect(JSON.parse(serializeMapDoc(parsed.doc)).patches).toEqual(patches);

    for (const [over, error] of [
      [{ picture: 4 }, "picture must be text"],
      [{ x: "0" }, "x must be a number"],
      [{ sizeX: 0 }, "sizeX must be above 0"],
      [{ blend: -1 }, "blend must be 0 or more"],
      [{ mirror: 1 }, "mirror must be true or false"],
      [{ heights: "h.png", low: 0 }, "high must be a number"],
    ] as const)
      expect(
        parseMapDoc(
          JSON.stringify({ patches: [patch, { ...patch, ...over }] }),
        ),
      ).toEqual({ error: `patches[1].${error}` });
  });

  it("reads the look of the tiles, whatever is in its settings", () => {
    const look = { set: "ta-lava", settings: [3], uncrossable: 2, since: 1 };
    const read = (tileLook: object) =>
      parseMapDoc(JSON.stringify({ ...FULL, tileLook }));
    const parsed = read(look);
    if (!("doc" in parsed)) throw new Error(parsed.error);
    expect(parsed.doc.tileLook).toEqual(look);
    expect(JSON.parse(serializeMapDoc(parsed.doc)).tileLook).toEqual(look);
    expect(read({ ...look, ownGround: true })).toMatchObject({
      doc: { tileLook: { ownGround: true } },
    });
    expect(read({ ...look, ownGround: 1 })).toEqual({
      error: "tileLook.ownGround must be true or left out",
    });
    expect(read({ ...look, shine: true })).toMatchObject({
      doc: { tileLook: { shine: true } },
    });
    expect(read({ ...look, shine: false })).toEqual({
      error: "tileLook.shine must be true or left out",
    });
    for (const importType of ["Lava", "Cloud"])
      expect(read({ ...look, importType })).toMatchObject({
        doc: { tileLook: { importType } },
      });
    expect(read({ ...look, importType: "Acid" })).toEqual({
      error: "tileLook.importType must be Lava, Cloud or left out",
    });
    for (const uncrossable of [0, 1.5, 256, "2"])
      expect(read({ ...look, uncrossable })).toEqual({
        error: "tileLook.uncrossable must be a whole number from 1 to 255",
      });
  });

  it("reads the width that joins are blended over", () => {
    const read = (tileBlend: unknown) =>
      parseMapDoc(JSON.stringify({ ...FULL, tileBlend }));
    for (const width of [0, 16, 32, 48, 64])
      expect(read(width)).toMatchObject({ doc: { tileBlend: width } });
    for (const width of [8, 128, "32", null])
      expect(read(width)).toEqual({
        error: "tileBlend must be one of 0, 16, 32, 48, 64",
      });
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
  it("starts on the map file where rooms have walls", () => {
    expect(featuresOutput(emptyMapDoc(), true)).toBe("smf");
    const none = { ...emptyMapDoc(), outputs: { features: "none" } };
    expect(featuresOutput(none, true)).toBe("none");
  });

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

describe("marks", () => {
  const doc = (more: object) => {
    const read = parseMapDoc(JSON.stringify(more));
    if ("error" in read) throw new Error(read.error);
    return read.doc;
  };

  it("names the mark that is wrong", () => {
    const error = (more: object) => parseMapDoc(JSON.stringify(more));
    const spot = { x: 1, z: 1, metal: 1 };
    expect(
      error({ metalSpots: [{ ...spot, marks: [{ x: 1, z: 1 }] }] }),
    ).toEqual({ error: "metalSpots[0].marks[0].picture must be text" });
    expect(
      error({ features: [{ name: "GeoVent", x: 1, z: 1, rot: 0, marks: 3 }] }),
    ).toEqual({ error: "features[0].marks must be a list" });
    expect(error({ markPictures: { ore: 1 } })).toEqual({
      error: "markPictures.ore must be text",
    });
    expect(error({ groundMarks: [{ picture: "ore", x: 1 }] })).toEqual({
      error: "groundMarks[0].z must be a number",
    });
  });

  it("leaves out a picture the document does not have, and says so", () => {
    const at = { x: 10, z: 20, metal: 1 };
    const made = doc({
      metalSpots: [
        {
          ...at,
          marks: [
            { picture: "ore", x: 1, z: 2 },
            { picture: "constructor", x: 0, z: 0 },
          ],
        },
      ],
      markPictures: { ore: "marks/ore.png" },
    });
    expect(placedMarks(made)).toEqual([
      { picture: "marks/ore.png", x: 11, z: 22 },
    ]);
    expect(missingMarkPictures(made)).toEqual(["constructor"]);
    expect(marksOf(made, "constructor")).toBeUndefined();
    expect(marksOf(made, "ore")).toEqual([{ picture: "ore", x: 0, z: 0 }]);
  });

  it("are drawn from north to south, and a vent over a spot beside it", () => {
    const mark = (picture: string) => [{ picture, x: 0, z: 0 }];
    const made = doc({
      metalSpots: [
        { x: 9, z: 50, metal: 1, marks: mark("a") },
        { x: 5, z: 20, metal: 1, marks: mark("b") },
        { x: 3, z: 20, metal: 1, marks: mark("a") },
      ],
      features: [
        { name: "geovent", x: 1, z: 20, rot: 0, marks: mark("b") },
        { name: "rock", x: 1, z: 1, rot: 0, marks: mark("b") },
      ],
      markPictures: { a: "a.png", b: "b.png" },
    });
    expect(placedMarks(made).map((m) => [m.x, m.z])).toEqual([
      [3, 20],
      [5, 20],
      [1, 20],
      [9, 50],
    ]);
  });
});

describe("point overlays", () => {
  const point = { x: 10, z: 20, rot: 90, value: 5, kind: "well", extra: 1 };
  const overlay = {
    key: "oil",
    name: "Oil",
    description: "Where derricks go",
    color: "#222222",
    valueName: "Barrels",
    kinds: [
      { id: "well", feature: "derrick", picture: "stain", from: 2, extra: [1] },
    ],
    points: [point, { x: 1, z: 2, rot: 0, chosen: true }],
    extra: { a: true },
  };
  const read = (more: object) => parseMapDoc(JSON.stringify(more));

  it("reads what it saves, with the fields it does not know", () => {
    const more = {
      overlays: [{ ...overlay, id: "a", from: "f", over: "o" }],
      deletedOverlays: ["b"],
    };
    const parsed = read(more) as { doc: MapDoc };
    expect(parsed.doc).toMatchObject(more);
    expect(parseMapDoc(serializeMapDoc(parsed.doc))).toEqual(parsed);
  });

  it("saves neither field for a project with no overlays", () => {
    const saved = serializeMapDoc((read({}) as { doc: MapDoc }).doc);
    expect(saved).toBe(serializeMapDoc(emptyMapDoc()));
    expect(saved).not.toMatch(/overlays/i);
  });

  it("names a bad field", () => {
    const bad = (patch: object) =>
      read({ overlays: [{ ...overlay, ...patch }] });
    expect(bad({ points: [point, { ...point, value: "5" }] })).toEqual({
      error: "overlays[0].points[1].value must be a number",
    });
    expect(bad({ points: [{ ...point, chosen: false }] })).toEqual({
      error: "overlays[0].points[0].chosen must be true or left out",
    });
    expect(bad({ kinds: [{ id: "a", from: "1" }] })).toEqual({
      error: "overlays[0].kinds[0].from must be a number",
    });
    expect(bad({ color: undefined })).toEqual({
      error: "overlays[0].color must be text",
    });
    for (const field of ["id", "from", "over"])
      expect(bad({ [field]: 1 })).toEqual({
        error: `overlays[0].${field} must be text`,
      });
    expect(read({ deletedOverlays: [1] })).toEqual({
      error: "deletedOverlays[0] must be text",
    });
  });

  it("opens a key that is not allowed or used twice", () => {
    const overlays = [
      { ...overlay, key: "../Oil" },
      { ...overlay, key: "../Oil" },
    ];
    expect(read({ overlays })).toMatchObject({ doc: { overlays } });
  });
});

it("keeps the number of sides of a ring", () => {
  const read = parseMapDoc(JSON.stringify({ ...FULL, symmetry: "ring5" }));
  if (!("doc" in read)) throw new Error(read.error);
  expect(JSON.parse(serializeMapDoc(read.doc)).symmetry).toBe("ring5");
});

describe("rooms", () => {
  const later = { fromLater: { a: [1] } };
  const door = {
    id: "d",
    from: "c1",
    on: "cut",
    at: 2,
    width: 96,
    state: "open",
  };
  const room = {
    ...{
      id: "a",
      kind: "room",
      is: "floor",
      border: 64,
      name: "Lab",
      ...later,
    },
    corners: [
      { id: "c1", x: 0, z: 0, cut: 64, ...later },
      { id: "c2", x: 256, z: 0 },
      { id: "c3", x: 256, z: 256 },
    ],
    doors: [{ ...door, ...later }],
    use: "lab",
    bays: [{ from: "c2", at: 3, piece: "vent", ...later }],
  };
  const hall = {
    ...{ id: "b", kind: "hall", is: "solid", width: 128, group: "g" },
    points: [
      { id: "c1", x: 0, z: 0 },
      { id: "c2", x: 256, z: 0 },
    ],
  };
  const read = (shapes: unknown[], over: object = {}) =>
    parseMapDoc(JSON.stringify({ rooms: { height: 8, shapes, ...over } }));
  const errorOf = (shape: object, over?: object) => {
    const made = read([shape], over);
    return "error" in made ? made.error : null;
  };

  it("are the same after saving and reading, with fields of a later version", () => {
    const rooms = { height: 8, shapes: [room, hall], seed: 3, style: "dim" };
    const doc = { ...emptyMapDoc(), rooms };
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it("keep a kind, a lay and a state that this version does not know", () => {
    const shapes = [
      { id: "r", kind: "ramp", from: [1, 2], level: 1 },
      { ...room, is: "glass", doors: [{ ...door, state: "melted" }] },
    ];
    const made = read(shapes);
    expect(made).toMatchObject({ doc: { rooms: { shapes } } });
    if (!("doc" in made)) throw new Error(made.error);
    const saved = JSON.parse(serializeMapDoc(made.doc));
    expect(saved.rooms.shapes).toEqual(shapes);
  });

  it("are not written where a file has none", () => {
    const text = serializeMapDoc(emptyMapDoc());
    expect(text).not.toContain("rooms");
    expect(parseMapDoc(text)).toEqual({ doc: emptyMapDoc() });
  });

  it("name the field that is wrong", () => {
    const [first, ...others] = room.corners;
    const { x: _, ...noX } = first;
    expect(errorOf({ ...room, corners: [...others, noX] })).toBe(
      "rooms.shapes[0].corners[2].x must be a number",
    );
    const withDoor = (over: object) => ({
      ...room,
      doors: [{ ...door, ...over }],
    });
    expect(errorOf(withDoor({ at: 1.5 }))).toBe(
      "rooms.shapes[0].doors[0].at must be a whole number",
    );
    expect(errorOf(withDoor({ width: 0 }))).toBe(
      "rooms.shapes[0].doors[0].width must be above 0",
    );
    expect(errorOf({ ...room, bays: [{ from: "c2", at: 0.5 }] })).toBe(
      "rooms.shapes[0].bays[0].at must be a whole number",
    );
    expect(errorOf({ ...room, kind: 4 })).toBe(
      "rooms.shapes[0].kind must be text",
    );
    expect(errorOf({ ...room, border: -1 })).toBe(
      "rooms.shapes[0].border must be 0 or more",
    );
    expect(errorOf({ ...hall, width: "wide" })).toBe(
      "rooms.shapes[0].width must be a number",
    );
    expect(errorOf(room, { height: null })).toBe(
      "rooms.height must be a number",
    );
  });
});
