import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { manifestToJson, parseManifest } from "./manifest";

const example = (folder: string) =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../docs/examples/${folder}/map.json`, import.meta.url),
    ),
    "utf8",
  );

/** Parse text that must be a clean manifest. */
function parseClean(text: string) {
  const { manifest, errors, warnings } = parseManifest(text);
  expect(errors).toEqual([]);
  expect(warnings ?? []).toEqual([]);
  if (!manifest) throw new Error("expected a manifest");
  return manifest;
}

/** The round trip rule: the written text reads back as an equal manifest. */
function expectRoundTrip(text: string) {
  const manifest = parseClean(text);
  expect(parseClean(manifestToJson(manifest))).toEqual(manifest);
  return manifest;
}

/** A land manifest that uses every optional key the parser keeps. */
const everyKey = {
  formatVersion: 1,
  id: "everything",
  kind: "land",
  title: "Everything",
  description: "A map that uses every optional key.",
  game: { shortname: "SF", pinnedName: "Splinter Faction 0.2.08" },
  size: { width: 1600, height: 960 },
  files: {
    picture: "picture.png",
    provinces: "provinces.png",
    heightmap: "heightmap.png",
    surround: { picture: "wide.png", heightmap: "wide-height.png" },
  },
  heightScale: 120,
  projection: "globe",
  weather: "ice",
  background: "#000000",
  towns: true,
  regions: { mode: "auto", reach: 250 },
  factions: [
    {
      id: "west",
      name: "Western League",
      color: "#D9A441",
      aggression: 0.4,
      aiKey: "SkirmishAI:Circuit",
      side: "Core",
      playable: true,
    },
    { id: "east", name: "Eastern Crown", color: "#3fa374", playable: false },
  ],
  playerFaction: "west",
  provinces: [
    {
      id: "kent-province",
      name: "Kent",
      color: "#FF0000",
      anchor: [300, 300],
      owner: "west",
      capital: true,
      difficulty: 2,
      battle: {
        mapName: "Comet Catcher Redux",
        mapDownload: {
          springName: "Comet Catcher Redux",
          searchUrl: "https://example.org/maps",
        },
        enemyAiCount: 3,
        enemyAiKey: "SkirmishAI:Circuit",
        startPosType: 2,
        modOptionValues: { startmetal: "1000", startenergy: "2000" },
        disabledUnits: ["armcom", "corcom"],
        handicap: 120,
      },
      blurb: "Where the war starts.",
    },
    {
      name: "Calais",
      color: "#00ff00",
      anchor: [900, 300],
      owner: "east",
      capital: true,
      difficulty: 5,
    },
    {
      name: "Dover",
      color: "#0000ff",
      anchor: [600, 500],
      owner: "neutral",
      warpath: { kind: "shop" },
    },
    {
      name: "Ironcoast",
      color: "#ffff00",
      anchor: [1200, 700],
      difficulty: 3,
      scenario: "ironcoast-siege.json",
      warpath: { kind: "elite" },
    },
  ],
  locations: [
    {
      name: "Stonebridge",
      pos: [400, 640],
      owner: "west",
      blurb: "A walled town on the road south.",
    },
    { id: "far_tower", name: "Far Tower", pos: [1500, 100] },
  ],
  crossings: [["kent-province", "calais"]],
  blockedBorders: [["dover", "ironcoast"]],
  roads: [["stonebridge", "dover"]],
  warpath: { start: "kent-province", goal: "calais" },
  models: [
    {
      model: { file: "cairn.gltf" },
      pos: [440, 600],
      height: 12,
      rotation: 30,
      scale: 1.5,
    },
    { model: { game: "ammobox" }, pos: [260, 520] },
  ],
};

describe("manifestToJson", () => {
  it.each(["handmade-map", "handmade-map-surround", "handmade-starmap"])(
    "round trips the %s sample",
    (folder) => {
      expectRoundTrip(example(folder));
    },
  );

  it("round trips a manifest that uses every optional key", () => {
    const manifest = expectRoundTrip(JSON.stringify(everyKey));
    // The test is only worth something if the parser kept the keys.
    expect(manifest.regions).toEqual({ mode: "auto", reach: 250 });
    expect(manifest.provinces[0].battle).toEqual(everyKey.provinces[0].battle);
    expect(manifest.provinces[3].scenario).toBe("ironcoast-siege.json");
    expect(manifest.provinces[2].warpath).toEqual({ kind: "shop" });
    expect(manifest.warpath).toEqual({
      start: "kent-province",
      goal: "calais",
    });
    expect(manifest.factions[0]).toMatchObject({
      aiKey: "SkirmishAI:Circuit",
      side: "Core",
    });
    expect(manifest.files.surround).toEqual(everyKey.files.surround);
    expect(manifest.models).toHaveLength(2);
    expect(manifest.crossings).toHaveLength(1);
    expect(manifest.roads).toHaveLength(1);
    expect(manifest.blockedBorders).toHaveLength(1);
  });

  it("writes the id the parser made for a location with none", () => {
    const manifest = parseClean(example("handmade-map"));
    const stonebridge = manifest.locations[0];
    expect(stonebridge.id).toBe("stonebridge");
    const written = JSON.parse(manifestToJson(manifest));
    expect(written.locations[0].id).toBe("stonebridge");
    expect(parseClean(manifestToJson(manifest)).locations[0].id).toBe(
      "stonebridge",
    );
  });

  it("is JSON indented by two spaces", () => {
    const text = manifestToJson(parseClean(example("handmade-map")));
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`);
  });

  it("writes keys in the order MapManifest lists them", () => {
    const text = manifestToJson(parseClean(JSON.stringify(everyKey)));
    expect(Object.keys(JSON.parse(text))).toEqual([
      "formatVersion",
      "id",
      "kind",
      "title",
      "description",
      "game",
      "size",
      "files",
      "heightScale",
      "projection",
      "weather",
      "background",
      "towns",
      "regions",
      "factions",
      "playerFaction",
      "provinces",
      "locations",
      "crossings",
      "blockedBorders",
      "roads",
      "warpath",
      "models",
    ]);
  });

  it("writes colours in lower case", () => {
    const written = JSON.parse(
      manifestToJson(parseClean(JSON.stringify(everyKey))),
    );
    expect(written.factions[0].color).toBe("#d9a441");
    expect(written.provinces[0].color).toBe("#ff0000");
  });

  it("writes owner as held, neutral included", () => {
    const written = JSON.parse(
      manifestToJson(parseClean(JSON.stringify(everyKey))),
    );
    expect(written.provinces[2].owner).toBe("neutral");
    expect(written.provinces[3].owner).toBe("neutral");
  });

  it("writes capital only when true", () => {
    const written = JSON.parse(
      manifestToJson(parseClean(JSON.stringify(everyKey))),
    );
    expect(written.provinces[0].capital).toBe(true);
    expect("capital" in written.provinces[2]).toBe(false);
  });

  it("leaves out the lists and the warpath that have nothing in them", () => {
    const bare = {
      ...everyKey,
      regions: undefined,
      locations: [],
      crossings: [],
      blockedBorders: [],
      roads: [],
      models: [],
      warpath: undefined,
    };
    const written = JSON.parse(
      manifestToJson(parseClean(JSON.stringify(bare))),
    );
    for (const key of [
      "regions",
      "locations",
      "lanes",
      "crossings",
      "blockedBorders",
      "roads",
      "models",
      "warpath",
    ]) {
      expect(key in written).toBe(false);
    }
  });

  it("writes a starmap's lanes and stars, with no provinces or files", () => {
    const manifest = parseClean(example("handmade-starmap"));
    const written = JSON.parse(manifestToJson(manifest));
    expect(written.kind).toBe("space");
    expect(written.lanes).toEqual(manifest.lanes);
    expect(written.lanes.length).toBeGreaterThan(0);
    expect(written.locations.some((l: { star?: unknown }) => l.star)).toBe(
      true,
    );
    expect("provinces" in written).toBe(false);
    expect("files" in written).toBe(false);
  });

  it("does not keep what the parser dropped", () => {
    const withExtra = {
      ...everyKey,
      somethingNew: true,
      files: { ...everyKey.files, surround: { picture: "wide.png" } },
    };
    const { manifest, warnings } = parseManifest(JSON.stringify(withExtra));
    expect(warnings?.map((w) => w.code)).toEqual(["surround-unusable"]);
    if (!manifest) throw new Error("expected a manifest");
    const written = JSON.parse(manifestToJson(manifest));
    expect("somethingNew" in written).toBe(false);
    expect("surround" in written.files).toBe(false);
  });
});

describe("the regions setting", () => {
  /** The manifest paths a manifest is refused with. */
  const fieldPaths = (m: object) =>
    parseManifest(JSON.stringify(m)).errors.flatMap((e) =>
      e.code === "manifest-field" ? [e.path] : [],
    );

  it("reads with and without a reach", () => {
    const auto = parseClean(
      JSON.stringify({ ...everyKey, regions: { mode: "auto" } }),
    );
    expect(auto.regions).toEqual({ mode: "auto" });
    expect(parseClean(JSON.stringify(everyKey)).regions).toEqual({
      mode: "auto",
      reach: 250,
    });
  });

  it("is refused when it is not an object", () => {
    expect(fieldPaths({ ...everyKey, regions: "auto" })).toEqual(["regions"]);
  });

  it("is refused with a mode that is not auto", () => {
    expect(fieldPaths({ ...everyKey, regions: { mode: "manual" } })).toEqual([
      "regions.mode",
    ]);
    expect(fieldPaths({ ...everyKey, regions: {} })).toEqual(["regions.mode"]);
  });

  it("is refused with a reach of 0", () => {
    expect(
      fieldPaths({ ...everyKey, regions: { mode: "auto", reach: 0 } }),
    ).toEqual(["regions.reach"]);
  });

  it("names a province that has no anchor", () => {
    const [kent, ...rest] = everyKey.provinces;
    const { anchor: _anchor, ...noAnchor } = kent;
    expect(fieldPaths({ ...everyKey, provinces: [noAnchor, ...rest] })).toEqual(
      ['provinces[0] ("Kent").anchor'],
    );
  });

  it("lets files.provinces be left out", () => {
    const { provinces: _provinces, ...files } = everyKey.files;
    const manifest = parseClean(JSON.stringify({ ...everyKey, files }));
    expect(manifest.files.provinces).toBeUndefined();
    expect(parseClean(manifestToJson(manifest))).toEqual(manifest);
  });

  it("needs files.provinces without it", () => {
    const { provinces: _provinces, ...files } = everyKey.files;
    expect(fieldPaths({ ...everyKey, regions: undefined, files })).toEqual([
      "files.provinces",
    ]);
  });

  it("is refused on a starmap", () => {
    const starmap = JSON.parse(example("handmade-starmap"));
    expect(fieldPaths({ ...starmap, regions: { mode: "auto" } })).toEqual([
      "regions",
    ]);
  });
});
