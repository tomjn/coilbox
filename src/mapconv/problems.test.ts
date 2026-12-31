import { describe, expect, it } from "vitest";
import type { Inspection, SeaPaint } from "./bindings";
import type { SpotFault } from "./extractorSpots";
import { emptyMapDoc, type MapDoc, type PointOverlay } from "./mapDoc";
import { overlayFile } from "./overlayDisk.testhelper";
import { cutOffStarts, heightsOf, type MoveClassSpec } from "./playability";
import { effectiveStarts, findProblems, type ProblemInputs } from "./problems";

const facts = (over: Partial<Inspection> = {}): Inspection => ({
  images: {
    "h.png": [129, 129],
    "m.png": [64, 64],
    "t.png": [64, 64],
    "v.png": [32, 32],
    "s.png": [64, 64],
    "mini.png": [1024, 1024],
  },
  mapinfo: { entries: [], teams: [] },
  mirroredMetal: null,
  longFeatureNames: [],
  seaPaint: null,
  decompiled: false,
  ...over,
});

/** Flat ground 100 elmos up on a 1024 elmo map. */
const flat = (height = 32768) =>
  heightsOf(
    {
      words: new Uint16Array(129 * 129).fill(height),
      width: 129,
      height: 129,
    },
    -100,
    300,
  );

const good = (over: Partial<ProblemInputs> = {}): ProblemInputs => ({
  form: {
    name: "Tumbledown",
    version: "1",
    startRows: [
      { x: "100", z: "100" },
      { x: "900", z: "900" },
    ],
  },
  sources: {
    heightmap: "h.png",
    metalmap: "m.png",
    typemap: "t.png",
    vegmap: "v.png",
    shinemap: "s.png",
    minimap: "mini.png",
    minh: "-100",
    maxh: "300",
  },
  texture: { width: 1024, height: 1024 },
  doc: emptyMapDoc(),
  unfitSpots: [],
  featuresInSmf: true,
  facts: facts(),
  missing: [],
  heights: flat(),
  cutOff: [],
  ...over,
});

const texts = (over: Partial<ProblemInputs>) =>
  findProblems(good(over)).map((p) => p.text);

const doc = (over: Partial<MapDoc>): MapDoc => ({ ...emptyMapDoc(), ...over });
const sources = (over: Partial<ProblemInputs["sources"]>) => ({
  ...good().sources,
  ...over,
});
const image = (path: string, size: [number, number]) =>
  facts({ images: { ...facts().images, [path]: size } });
const rows = (...at: [number, number][]) => ({
  ...good().form,
  startRows: at.map(([x, z]) => ({ x: String(x), z: String(z) })),
});

describe("findProblems", () => {
  it("finds nothing wrong with a good map", () => {
    expect(findProblems(good())).toEqual([]);
  });

  it("says what Maximum metal keeps every wide spot in one place", () => {
    const spot = (x: number, metal: number) => ({ x, z: 64, metal });
    expect(
      findProblems(
        good({
          doc: doc({ metalSpots: [spot(64, 2), spot(512, 4)] }),
          wideSpots: [
            { index: 0, needs: 0.25 },
            { index: 1, needs: 0.5 },
          ],
        }),
      ),
    ).toEqual([
      {
        level: "warning",
        text: "Spot 2 at X 512, Z 64 gives 4 metal over so much ground that a game can find several spots there. Set Maximum metal to 0.5 or more. 1 more spot has the same problem.",
        where: { tool: "metal", at: spot(512, 4) },
      },
    ]);
  });

  it("lists a terrain tile that cannot be read once, and points at it", () => {
    const tile = (id: string, x: number) => ({
      id,
      set: "mars",
      tile: "crater",
      x,
      z: 256,
      height: 0,
    });
    const tiles = [tile("a", -128), tile("b", 512)];
    const found = findProblems(
      good({
        doc: doc({ tiles }),
        sources: sources({ minimap: "coilbox-minimap-3d.png" }),
        tileFaults: tiles.map((placed) => ({
          placed,
          why: "It has no picture.",
        })),
      }),
    );
    expect(found).toEqual([
      {
        level: "error",
        text: "It has no picture. It is placed 1 more time.",
        where: { tool: "tiles", at: { x: 0, z: 256 }, tile: "a" },
      },
    ]);
  });

  it("lists each patch that cannot be read, and a minimap without the patches", () => {
    const patch = {
      ...{ id: "p", name: "Road", picture: "a.png", x: 300, z: 256 },
      ...{ sizeX: 100, sizeZ: 100, angle: 0, blend: 0 },
    };
    const of = (minimap: string) =>
      findProblems(
        good({
          doc: doc({ patches: [patch] }),
          sources: sources({ minimap }),
          patchFaults: [
            { patch, part: "picture", why: "it is not there" },
            { patch, part: "heights", why: "it is cut short" },
          ],
        }),
      );
    const unread = {
      level: "error",
      text: "The picture of the patch Road cannot be read: it is not there",
      where: { tool: "patches", at: { x: 300, z: 256 }, patch: "p" },
    };
    expect(of("coilbox-minimap-3d.png")).toEqual([
      unread,
      {
        ...unread,
        text: "The heightmap of the patch Road cannot be read: it is cut short",
      },
    ]);
    expect(of("/m/mini.png").map(({ text }) => text)).toContain(
      "The minimap file shows the map without its patches.",
    );
  });

  it("names a patch that is far larger than the map", () => {
    const patch = (id: string, sizeX: number, sizeZ: number) => ({
      ...{ id, name: id, picture: "a.png", x: 300, z: 256 },
      ...{ sizeX, sizeZ, angle: 0, blend: 0 },
    });
    const patches = [
      patch("Road", 99999999, 100),
      patch("Lake", 100, 3000),
      patch("Field", 2896, 2896),
    ];
    const found = findProblems(
      good({
        doc: doc({ patches }),
        sources: sources({ minimap: "coilbox-minimap-3d.png" }),
      }),
    );
    expect(found).toEqual(
      ["Road", "Lake"].map((name) => ({
        level: "warning",
        text: `The patch ${name} is far larger than the map.`,
        where: { tool: "patches", at: { x: 300, z: 256 }, patch: name },
      })),
    );
  });

  it("counts the joins of tiles that do not fit, and points at the first", () => {
    const side = (z: number, fit: "fits" | "not") => ({
      from: { x: 256, z },
      to: { x: 256, z: z + 128 },
      fit,
    });
    const joins = [
      { fit: "nearly" as const, sides: [] },
      { fit: "not" as const, sides: [side(0, "fits"), side(128, "not")] },
    ];
    const of = (joins: NonNullable<ProblemInputs["joins"]>) =>
      findProblems(good({ joins })).filter(({ text }) => /join/.test(text));
    expect(of(joins)).toEqual([
      {
        level: "warning",
        text: "1 join between terrain tiles does not fit.",
        where: { tool: "tiles", at: { x: 256, z: 192 } },
      },
    ]);
    expect(of([joins[1], joins[1]])[0].text).toMatch(/^2 joins/);
    expect(of([joins[0]])).toEqual([]);
  });

  it("names the world of tiles that the map does not suit", () => {
    const tile = {
      ...{ id: "a", set: "ta-lava", tile: "x" },
      ...{ x: -128, z: 256, height: 0 },
    };
    const looks = [
      { name: "Lava", tile },
      { name: "Mars", tile, other: "Lava" },
    ];
    const found = findProblems(good({ looks }));
    expect(found.map((p) => p.text)).toEqual([
      "The map's settings do not match its Lava tiles.",
      "Mars tiles are on a map with Lava's settings.",
    ]);
    expect(found[0]).toMatchObject({
      level: "warning",
      where: { tool: "tiles", at: { x: 0, z: 256 }, tile: "a" },
    });
  });

  it("says when units can cross lava or cloud", () => {
    for (const crossed of ["Lava", "Cloud"] as const)
      expect(findProblems(good({ crossed }))).toEqual([
        {
          level: "warning",
          text: `Units can cross the map's ${crossed.toLowerCase()}, because no terrain type stops them.`,
          where: { section: "terrainTypes" },
        },
      ]);
  });

  it("says when an imported map has been given other water", () => {
    const paint: SeaPaint = {
      cover: 0.3,
      tint: [0, 47, 153],
      light: [1, 1, 1],
    };
    const look = doc({ tileLook: { set: "ta-mars", settings: {} } });
    const text =
      "The sea floor of the imported map was made for other water, so its colours are off.";
    const imported = facts({ seaPaint: paint });
    const other: SeaPaint = { ...paint, tint: [90, 30, 0] };
    expect(texts({ doc: look, facts: imported, paint: other })).toEqual([text]);
    expect(texts({ doc: look, facts: imported, paint })).toEqual([]);
    expect(texts({ doc: look, paint: other })).toEqual([]);
    // Only the button brings it.
    expect(texts({ facts: imported, paint: other })).toEqual([]);
    // Painted anew, that floor is not seen.
    const over = (seaFloor: boolean) =>
      doc({ tileLook: { set: "", settings: {}, seaFloor } });
    const given = { facts: imported, paint: other };
    expect(texts({ ...given, doc: over(true) })).not.toContain(text);
    expect(texts({ ...given, doc: over(false) })).toContain(text);
    // Nothing is painted for water that has no paint.
    const none = { ...given, paint: undefined };
    expect(texts({ ...none, doc: over(true) })).toContain(text);
  });

  it("warns about a minimap file that was made without the tiles", () => {
    const placed = {
      id: "a",
      set: "mars",
      tile: "crater",
      x: 0,
      z: 0,
      height: 0,
    };
    const without = "The minimap file shows the map without its terrain tiles.";
    expect(texts({ doc: doc({ tiles: [placed] }) })).toContain(without);
    expect(texts({})).not.toContain(without);
  });

  it("warns about a minimap file that was made without the painted sea floor", () => {
    const paint: SeaPaint = { cover: 0.3, tint: [0, 0, 9], light: [1, 1, 1] };
    const without =
      "The minimap file shows the map without its painted sea floor.";
    const look = (seaFloor: boolean) =>
      doc({ tileLook: { set: "", settings: {}, seaFloor } });
    expect(texts({ doc: look(true), paint })).toContain(without);
    expect(texts({ doc: look(false), paint })).not.toContain(without);
    expect(texts({ doc: look(true) })).not.toContain(without);
  });

  it("checks each side of the ground picture", () => {
    expect(texts({ texture: { width: 1000, height: 1024 } })).toContainEqual(
      expect.stringContaining("multiple of 1024"),
    );
  });

  it("says when the ground picture is too large to compile", () => {
    const tooLarge = (width: number, height: number) =>
      findProblems(good({ texture: { width, height } })).filter((p) =>
        p.text.includes("too large to compile"),
      );
    // A warning, so a map compiled elsewhere can still be packaged.
    expect(tooLarge(32768, 32768)).toEqual([
      {
        level: "warning",
        text: "The ground picture is 32768 × 32768px, which is too large to compile. It must have fewer than 1,073,741,824 pixels.",
        where: { section: "texture" },
        learnMore: "sizes",
      },
    ]);
    expect(tooLarge(32768, 31744)).toEqual([]);
  });

  it("checks the heightmap is an eighth of the ground picture plus one", () => {
    expect(texts({ facts: image("h.png", [128, 129]) })).toEqual([
      "The heightmap is 128 × 129px. This ground picture needs 129 × 129px.",
    ]);
  });

  it.each([
    ["m.png", "metal map"],
    ["t.png", "type map"],
    ["v.png", "grass map"],
    ["s.png", "shine map"],
  ])("checks %s has the ground picture's proportions", (path, what) => {
    expect(texts({ facts: image(path, [64, 32]) })).toEqual([
      `The ${what} is 64 × 32px, which is not the shape of the ground picture.`,
    ]);
  });

  it("checks a chosen minimap is 1024 square, and only a chosen one", () => {
    expect(texts({ facts: image("mini.png", [512, 512]) })).toEqual([
      "The minimap is 512 × 512px. It must be 1024 × 1024.",
    ]);
    expect(
      texts({
        facts: image("mini.png", [512, 512]),
        sources: sources({ minimap: "" }),
      }),
    ).toEqual([]);
  });

  it("names a mark's picture that the project does not have", () => {
    const marks = [
      { picture: "ore", x: 0, z: 0 },
      { picture: "lost", x: 0, z: 0 },
    ];
    const doc = {
      ...emptyMapDoc(),
      metalSpots: [{ x: 100, z: 100, metal: 1, marks }],
      markPictures: { ore: "marks/ore.png" },
    };
    expect(texts({ doc })).toEqual([
      "A mark on the ground uses the picture lost, which the project does not have.",
    ]);
  });

  it("checks min height is below max height", () => {
    expect(texts({ sources: sources({ minh: "300" }) })).toContainEqual(
      expect.stringContaining("Min height (300) is at or above max height"),
    );
  });

  it("checks the map has a name and a version, in the form or the file", () => {
    const form = { ...good().form, name: "", version: " " };
    expect(texts({ form })).toEqual([
      "The map has no name.",
      "The map has no version.",
    ]);
    const named = facts({
      mapinfo: {
        entries: [
          { path: "name", value: "Old" },
          { path: "version", value: "2" },
        ],
        teams: [],
      },
    });
    expect(texts({ form, facts: named })).toEqual([]);
    expect(texts({ form, facts: facts({ mapinfo: null }) })).toEqual([]);
  });

  it("names the settings the engine warns about", () => {
    const warned = facts({
      mapinfo: {
        entries: [{ path: "atmosphere" }, { path: "atmosphere.skydir" }],
        teams: [],
      },
    });
    expect(texts({ facts: warned })).toEqual([
      "mapinfo.lua sets what the engine warns about: atmosphere.skyDir",
    ]);
  });

  it("wants two start positions, counting the file's for blank rows", () => {
    const form = { ...good().form, startRows: [{ x: "1", z: "1" }] };
    expect(texts({ form })).toEqual([
      "The map has fewer than two start positions.",
    ]);
    const held = facts({
      mapinfo: {
        entries: [],
        teams: [
          { x: 100, z: 100 },
          { x: 900, z: 900 },
        ],
      },
    });
    expect(texts({ form: { ...form, startRows: null }, facts: held })).toEqual(
      [],
    );
  });

  it("reports a start outside the map and one under water", () => {
    const problems = findProblems(good({ form: rows([2000, 5], [100, 100]) }));
    expect(problems).toEqual([
      expect.objectContaining({
        text: "Team 1 starts outside the map.",
        where: { section: "starts", at: { x: 2000, z: 5 } },
      }),
    ]);
    expect(texts({ heights: flat(0) })).toEqual([
      "Team 1 starts under water.",
      "Team 2 starts under water.",
    ]);
  });

  it("reports a start cut off from the others", () => {
    expect(
      texts({ cutOff: [{ start: 1, classes: ["a", "b", "c", "d"] }] }),
    ).toEqual([
      "Team 2 is cut off from the other starts for a, b, c and 1 more.",
    ]);
  });

  it("checks every start box has a start point and stays on the map", () => {
    const box = (over: object) =>
      doc({
        startBoxes: [
          {
            nameLong: "North",
            nameShort: "N",
            startPoints: [{ x: 1, z: 1 }],
            boxes: [
              [
                { x: 0, z: 0 },
                { x: 1024, z: 0 },
                { x: 0, z: 10 },
              ],
            ],
            ...over,
          },
        ],
      });
    expect(texts({ doc: box({}) })).toEqual([]);
    expect(texts({ doc: box({ startPoints: [] }) })).toEqual([
      "The start box North has no start point.",
    ]);
    expect(texts({ doc: box({ boxes: [[{ x: -1, z: 0 }]] }) })).toEqual([
      "The start box North has a corner outside the map.",
    ]);
  });

  it("counts metal spots and features outside the map", () => {
    const spot = (x: number) => ({ x, z: 5, metal: 1 });
    const tree = (x: number) => ({ name: "tree", x, z: 5, rot: 0 });
    expect(
      texts({ doc: doc({ metalSpots: [spot(5)], features: [tree(5)] }) }),
    ).toEqual([]);
    expect(
      texts({
        doc: doc({
          metalSpots: [spot(-1), spot(2000)],
          features: [tree(2000)],
        }),
      }),
    ).toEqual([
      "2 metal spots are outside the map.",
      "1 feature is outside the map.",
    ]);
  });

  it("makes a long feature name in the map file an error, listed first", () => {
    const named = (length: number) =>
      doc({ features: [{ name: "a".repeat(length), x: 5, z: 6, rot: 0 }] });
    expect(texts({ doc: named(31) })).toEqual([]);
    const problems = findProblems(
      good({ doc: named(32), form: { ...good().form, version: "" } }),
    );
    expect(problems.map((p) => p.level)).toEqual(["error", "warning"]);
    expect(problems[0].where).toEqual({ tool: "features", at: { x: 5, z: 6 } });
    // Lua holds a name of any length.
    expect(texts({ doc: named(32), featuresInSmf: false })).toEqual([]);
  });

  it("makes a long name in the features file an error too", () => {
    const long = facts({ longFeatureNames: ["x".repeat(40)] });
    expect(findProblems(good({ facts: long }))).toEqual([
      expect.objectContaining({
        level: "error",
        where: { section: "sources" },
      }),
    ]);
  });

  it("reports an upside down metal map", () => {
    expect(texts({ facts: facts({ mirroredMetal: "Old.smf" }) })).toEqual([
      expect.stringContaining("upside down compared with Old.smf"),
    ]);
  });

  it("reports each file mapinfo.lua names that is not there", () => {
    expect(texts({ missing: ["maps/detail.dds"] })).toEqual([
      "mapinfo.lua names maps/detail.dds, which is not in the folder.",
    ]);
  });
});

describe("effectiveStarts", () => {
  it("takes the file's team where a row is blank", () => {
    expect(
      effectiveStarts(
        [
          { x: "", z: "" },
          { x: "3", z: "4" },
        ],
        [{ x: 1, z: 2 }],
      ),
    ).toEqual([
      { x: 1, z: 2 },
      { x: 3, z: 4 },
    ]);
  });
});

describe("spots that no extractor can be built on (issue #7370)", () => {
  const spots = [100, 200, 300].map((x) => ({ x, z: 50.4, metal: 2 }));
  const found = (faults: Record<string, SpotFault>) =>
    findProblems(
      good({
        doc: doc({ metalSpots: spots }),
        unbuildable: {
          game: "Alpha 1.0",
          faults: new Map(Object.entries(faults)),
        },
      }),
    );

  it.each([
    ["steep", "is on ground too steep for any metal extractor of Alpha 1.0."],
    ["deep", "is in water too deep for any metal extractor of Alpha 1.0."],
    ["shallow", "has too little water for any metal extractor of Alpha 1.0."],
    [
      "edge",
      "is too near the map's edge for any metal extractor of Alpha 1.0.",
    ],
  ] as const)("warns that one is too %s, and points at it", (why, text) => {
    expect(found({ "200,50.4": why })).toEqual([
      {
        level: "warning",
        text: `Spot 2 at X 200, Z 50 ${text}`,
        where: { tool: "metal", at: spots[1] },
      },
    ]);
  });

  it("has a line for each reason, which counts the others", () => {
    const texts = found({
      "100,50.4": "steep",
      "200,50.4": "deep",
      "300,50.4": "steep",
    }).map((p) => p.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toMatch(/^Spot 1 .* 1 more spot has the same problem\.$/);
    expect(texts[1]).toMatch(/^Spot 2 .*Alpha 1\.0\.$/);
  });

  it("says nothing of a place that no spot is at any more", () => {
    expect(found({ "100,60": "steep" })).toEqual([]);
  });
});

describe("cutOffStarts", () => {
  const tank: MoveClassSpec = {
    name: "tank",
    kind: "tank",
    footprint: 2,
    maxSlope: 30,
    depth: 20,
  };
  const ship: MoveClassSpec = { ...tank, name: "ship", kind: "ship" };
  const starts = [
    { x: 100, z: 100 },
    { x: 900, z: 900 },
    { x: 150, z: 150 },
  ];
  /** Flat, with a deep channel between the west and east halves if `split`. */
  const ground = (split: boolean) => {
    const words = new Uint16Array(129 * 129).fill(32768);
    if (split)
      for (let z = 0; z < 129; z++)
        for (let x = 60; x < 68; x++) words[z * 129 + x] = 0;
    return heightsOf({ words, width: 129, height: 129 }, -200, 200);
  };

  it("finds nothing where every start can reach the others", () => {
    expect(
      cutOffStarts({ heights: ground(false), classes: [tank], starts }),
    ).toEqual({ cutOff: [] });
  });

  it("names the start apart from most of the others, for land classes", () => {
    expect(
      cutOffStarts({ heights: ground(true), classes: [tank, ship], starts }),
    ).toEqual({ cutOff: [{ start: 1, classes: ["tank"] }] });
  });
});

describe("point overlays (issue #7246)", () => {
  const overlay = (over: Partial<PointOverlay> = {}): PointOverlay => ({
    key: "oil",
    color: "#38bdf8",
    kinds: [{ id: "a", feature: "Seep" }],
    points: [{ x: 100, z: 100, rot: 0, kind: "a" }],
    ...over,
  });
  /** A file of this project's overlay with that key, or of nobody's. */
  const file = (key: string, project: string | null = "p") =>
    overlayFile(key, null, project ? { project, overlay: key } : null);
  const found = (overlays: PointOverlay[], over: Partial<ProblemInputs> = {}) =>
    findProblems(
      good({
        doc: doc({ overlays }),
        featureNames: new Set(["seep"]),
        overlayFiles: [],
        projectId: "p",
        ...over,
      }),
    );
  const show = { tool: "points", overlay: 0, point: 0 };

  it("finds nothing wrong with sound overlays", () => {
    expect(
      found([overlay(), overlay({ key: "gas" })], {
        overlayFiles: [file("oil"), file("gas")],
      }),
    ).toEqual([]);
  });

  it("makes a key that is not allowed an error", () => {
    expect(found([overlay({ key: "Oil", name: "Crude" })])).toEqual([
      {
        level: "error",
        text: "The key of the point overlay Crude (Oil) is not allowed, so its file cannot be written.",
        where: show,
      },
    ]);
  });

  it("makes a key of two overlays an error, and says which one", () => {
    expect(found([overlay(), overlay({ points: [] })])).toEqual([
      {
        level: "error",
        text: "The point overlay oil (number 2 in the list) has the same key as one above it, so its file cannot be written.",
        where: { tool: "points", overlay: 1 },
      },
    ]);
  });

  it("counts the points off the map, and shows the first", () => {
    const at = (x: number) => ({ x, z: 100, rot: 0 });
    expect(found([overlay({ points: [at(100), at(-1), at(2000)] })])).toEqual([
      {
        level: "warning",
        text: "2 points of the point overlay oil are outside the map.",
        where: { tool: "points", overlay: 0, point: 1 },
      },
    ]);
  });

  it("warns once of a feature that is not there, unless that is not known", () => {
    const point = { x: 100, z: 100, rot: 0, kind: "a" };
    const overlays = [overlay({ points: [point, point] })];
    expect(found(overlays, { featureNames: new Set() })).toEqual([
      {
        level: "warning",
        text: "The point overlay oil uses the feature Seep, which neither the chosen game nor the map has.",
        where: show,
      },
    ]);
    expect(found(overlays, { featureNames: null })).toEqual([]);
  });

  it("names the overlay whose picture is missing, and not the Metal tool", () => {
    const kinds = [{ id: "a", picture: "pool.png" }];
    expect(found([overlay({ kinds })])).toEqual([
      {
        level: "warning",
        text: "The point overlay oil uses the picture pool.png, which the project does not have.",
        where: show,
      },
    ]);
  });

  it("says when a file of the author's is in the way", () => {
    expect(found([overlay()], { overlayFiles: [file("Oil", null)] })).toEqual([
      {
        level: "warning",
        text: "The point overlay oil is not written, because mapconfig/overlays/Oil.lua was written or changed outside coilbox.",
        where: show,
      },
    ]);
  });

  it("says when a file of another project is in the way", () => {
    expect(found([overlay()], { overlayFiles: [file("oil", "q")] })).toEqual([
      {
        level: "warning",
        text: "The point overlay oil is not written, because mapconfig/overlays/oil.lua is not from this project.",
        where: show,
      },
    ]);
  });

  it("says when the file cannot be replaced from here", () => {
    const overlayFiles = [file("Oil"), file("oil")];
    expect(found([overlay()], { overlayFiles })).toEqual([
      {
        level: "warning",
        text: "The point overlay oil is not written, because mapconfig/overlays/Oil.lua cannot be replaced from here. Move or delete it.",
        where: show,
      },
    ]);
  });

  it("says nothing of a file that waits for the overlay to have a point", () => {
    const theirs = file("oil", "q");
    const empty = overlay({ points: [], over: theirs.digest ?? "" });
    expect(found([empty], { overlayFiles: [theirs] })).toEqual([]);
  });

  it("lists a file that no overlay uses, unless the next write removes it", () => {
    const overlayFiles = [file("old")];
    expect(found([], { overlayFiles })).toEqual([
      {
        level: "warning",
        text: "No point overlay of the project uses mapconfig/overlays/old.lua, which would go out with the map.",
        where: { tool: "points" },
      },
    ]);
    const deleted = doc({ deletedOverlays: ["old"] });
    expect(found([], { overlayFiles, doc: deleted })).toEqual([]);
  });
});
