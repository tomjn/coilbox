import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { drawsAsGalaxy } from "../mapStyle";
import type { HandmadeMapError, HandmadeMapErrorCode } from "./errors";
import { handmadeMapFingerprint } from "./fingerprint";
import { parseManifest } from "./manifest";
import { readHandmadeMap } from "./read";

const SAMPLE = fileURLToPath(
  new URL("../../../docs/examples/handmade-starmap/", import.meta.url),
);
const LAND_SAMPLE = fileURLToPath(
  new URL("../../../docs/examples/handmade-map/", import.meta.url),
);
const sampleText = readFileSync(`${SAMPLE}map.json`, "utf8");
const landText = readFileSync(`${LAND_SAMPLE}map.json`, "utf8");

type Json = Record<string, unknown> & {
  locations: Record<string, unknown>[];
  lanes: [string, string][];
};

/** The sample starmap after `edit`, as text. */
function starmapWith(edit: (m: Json) => void): string {
  const m = JSON.parse(sampleText) as Json;
  edit(m);
  return JSON.stringify(m);
}

/** A starmap folder holds only `map.json`, so no file name has a URL. */
const read = (manifest: string, files: string[] = []) =>
  readHandmadeMap({
    manifest,
    urlFor: (name) =>
      files.includes(name) ? `asset://map/${name}` : undefined,
  });

function readOk(manifest: string) {
  const result = read(manifest);
  if (!result.ok) {
    throw new Error(result.errors.map((e) => e.message).join("\n"));
  }
  return result.doc;
}

function errorsOf(manifest: string): HandmadeMapError[] {
  const result = read(manifest);
  if (result.ok) throw new Error("expected the read to fail");
  return result.errors;
}

function only<C extends HandmadeMapErrorCode>(
  errors: HandmadeMapError[],
  code: C,
): Extract<HandmadeMapError, { code: C }>[] {
  return errors.filter(
    (e): e is Extract<HandmadeMapError, { code: C }> => e.code === code,
  );
}

/** The `manifest-field` paths a manifest is refused with. */
function fieldPaths(manifest: string): string[] {
  const { errors } = parseManifest(manifest);
  return only(errors, "manifest-field").map((e) => e.path);
}

describe("the sample starmap", () => {
  const doc = readOk(sampleText);

  it("reads into a document with no terrain, drawn as space", () => {
    expect(doc.id).toBe("sample-six-stars");
    expect(doc.terrain).toBeUndefined();
    expect(doc.linkKinds).toBeUndefined();
    expect(doc.blockedBorders).toBeUndefined();
    expect(doc.theme).toEqual({ skin: "galaxy" });
    expect(drawsAsGalaxy(doc)).toBe(true);
  });

  it("has a node for each star and a link for each lane", () => {
    expect(doc.nodes.map((n) => n.id)).toEqual([
      "helios",
      "cinder",
      "marrow",
      "twin-anvil",
      "vesper",
      "farhold",
    ]);
    expect(doc.nodes.every((n) => n.outline === undefined)).toBe(true);
    expect(doc.links).toHaveLength(7);
    expect(doc.links).toContainEqual(["twin-anvil", "farhold"]);
  });

  it("copies each star's spectral types onto its node", () => {
    const twin = doc.nodes.find((n) => n.id === "twin-anvil");
    expect(twin?.star).toEqual({ spectral: ["A1 V", "DA2"] });
    expect(twin?.pos).toEqual([880, 480]);
  });

  it("holds the map id and a fingerprint", () => {
    expect(doc.handmade?.mapId).toBe("sample-six-stars");
    expect(doc.handmade?.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(doc.warpath).toMatchObject({
      startId: "helios",
      goalId: "farhold",
    });
  });

  it("keeps a kind of land when the key is absent", () => {
    const { manifest } = parseManifest(landText);
    expect(manifest?.kind).toBe("land");
    expect(manifest?.lanes).toEqual([]);
    const starmap = parseManifest(sampleText).manifest;
    expect(starmap?.kind).toBe("space");
    expect(starmap?.files).toEqual({});
  });

  it("keeps a lane listed twice once, in either order", () => {
    const text = starmapWith((m) => {
      m.lanes.push(["helios", "cinder"], ["cinder", "helios"]);
    });
    expect(readOk(text).links).toHaveLength(7);
  });

  it("keeps the models it lists, and checks their files", () => {
    const model = { model: { file: "tower.glb" }, pos: [100, 100] };
    const text = starmapWith((m) => {
      m.models = [model];
    });
    const ok = read(text, ["tower.glb"]);
    expect(ok.ok && ok.doc.models).toHaveLength(1);
    const missing = only(errorsOf(text), "file-missing");
    expect(missing.map((e) => e.file)).toEqual(["tower.glb"]);
  });

  it("checks the scenario file of a star", () => {
    const text = starmapWith((m) => {
      m.locations[1].scenario = "siege.json";
    });
    expect(only(errorsOf(text), "scenario-missing")).toHaveLength(1);
  });
});

describe("a starmap that breaks the rules", () => {
  it("refuses a kind it does not know", () => {
    // The rest is read as a land map, which this one has no files for.
    expect(fieldPaths(starmapWith((m) => (m.kind = "sea")))).toContain("kind");
  });

  it("refuses lanes and a star on a land map, and says they are for a starmap", () => {
    const land = JSON.parse(landText);
    land.lanes = [["westhaven", "midvale"]];
    land.locations[0].star = { spectral: ["G2 V"] };
    const { errors } = parseManifest(JSON.stringify(land));
    const fields = only(errors, "manifest-field");
    expect(fields.map((e) => e.path)).toEqual([
      "lanes",
      'locations[0] ("Stonebridge").star',
    ]);
    for (const e of fields) expect(e.message).toContain("is for a starmap");
  });

  it.each([
    ["crossings", [["helios", "cinder"]]],
    ["roads", [["helios", "cinder"]]],
    ["blockedBorders", [["helios", "cinder"]]],
    ["heightScale", 120],
    ["weather", "ice"],
    ["towns", true],
    ["background", "#ffffff"],
    ["regions", []],
  ])("refuses %s on a starmap, and says it is for a land map", (key, value) => {
    const { errors } = parseManifest(starmapWith((m) => (m[key] = value)));
    const fields = only(errors, "manifest-field");
    expect(fields.map((e) => e.path)).toEqual([key]);
    expect(fields[0].message).toContain("is for a land map");
  });

  it.each([
    ["picture", "picture.png"],
    ["provinces", "provinces.png"],
    ["heightmap", "heightmap.png"],
    ["surround", { picture: "a.png", heightmap: "b.png" }],
  ])("refuses files.%s on a starmap", (key, value) => {
    const text = starmapWith((m) => (m.files = { [key]: value }));
    expect(fieldPaths(text)).toEqual([`files.${key}`]);
  });

  it("allows an empty files object and an empty list of provinces", () => {
    const text = starmapWith((m) => {
      m.files = {};
      m.provinces = [];
    });
    expect(parseManifest(text).errors).toEqual([]);
  });

  it("refuses a starmap with provinces", () => {
    const text = starmapWith((m) => {
      m.provinces = [{ name: "Kent", color: "#ff0000" }];
    });
    expect(fieldPaths(text)).toEqual(["provinces"]);
  });

  it("refuses a starmap with no stars", () => {
    expect(
      fieldPaths(
        starmapWith((m) => {
          m.locations = [];
          m.lanes = [];
          delete m.warpath;
        }),
      ),
    ).toEqual(["locations"]);
    expect(
      fieldPaths(
        starmapWith((m) => {
          Reflect.deleteProperty(m, "locations");
          m.lanes = [];
          delete m.warpath;
        }),
      ),
    ).toEqual(["locations"]);
  });

  it("refuses a star that is outside the map", () => {
    const text = starmapWith((m) => (m.locations[0].pos = [5000, 10]));
    expect(fieldPaths(text)).toEqual(['locations[0] ("Helios").pos']);
  });

  it.each([
    ["an empty list", { spectral: [] }],
    ["no list", {}],
    ["an entry that is not text", { spectral: [5] }],
    ["an empty entry", { spectral: ["  "] }],
    ["a letter that is no class", { spectral: ["Z9"] }],
    ["a star that is not an object", "G2 V"],
  ])("refuses a bad spectral type: %s", (_name, star) => {
    const text = starmapWith((m) => (m.locations[0].star = star));
    const paths = fieldPaths(text);
    expect(paths).toHaveLength(1);
    expect(paths[0]).toContain(".star");
  });

  it("reads each spectral letter, in either case, after trimming", () => {
    const text = starmapWith((m) => {
      m.locations[0].star = {
        spectral: [..."OBAFGKMLTYD"].map((c) => ` ${c.toLowerCase()}1 V`),
      };
      m.locations[1].star = { spectral: [..."OBAFGKMLTYD"] };
    });
    expect(parseManifest(text).errors).toEqual([]);
  });

  it("refuses a lane to an unknown id", () => {
    const { errors } = parseManifest(
      starmapWith((m) => m.lanes.push(["helios", "nowhere"])),
    );
    expect(only(errors, "unknown-location")).toEqual([
      expect.objectContaining({ list: "lanes", id: "nowhere" }),
    ]);
  });

  it("refuses a lane from a star to itself", () => {
    const text = starmapWith((m) => m.lanes.push(["marrow", "marrow"]));
    expect(fieldPaths(text)).toEqual(["lanes[7]"]);
  });

  it("refuses lanes that are not a list of pairs", () => {
    expect(fieldPaths(starmapWith((m) => (m.lanes = "x" as never)))).toEqual([
      "lanes",
    ]);
    expect(
      fieldPaths(starmapWith((m) => m.lanes.push(["helios"] as never))),
    ).toEqual(["lanes[7]"]);
  });
});

describe("reaching every star", () => {
  it("names a star with no lane", () => {
    const text = starmapWith((m) => {
      m.locations.push({ name: "Lone", pos: [800, 900] });
    });
    const [error] = only(errorsOf(text), "unreachable");
    expect(error).toMatchObject({ id: "lone", name: "Lone" });
    expect(error.message).toBe(
      'The star "Lone" cannot be reached from the rest of the map. No lane joins it. Add a lane to it in map.json.',
    );
  });

  it("names the stars a cut-off star is joined to", () => {
    const text = starmapWith((m) => {
      m.locations.push(
        { name: "Pair A", pos: [800, 900] },
        { name: "Pair B", pos: [900, 900] },
      );
      m.lanes.push(["pair-a", "pair-b"]);
    });
    const unreachable = only(errorsOf(text), "unreachable");
    expect(unreachable.map((e) => e.id)).toEqual(["pair-a", "pair-b"]);
    expect(unreachable[0].message).toBe(
      'The star "Pair A" cannot be reached from the rest of the map. It is joined only to "Pair B". Add a lane in map.json.',
    );
  });
});

describe("a Warpath run on a starmap", () => {
  it("reads when a route exists", () => {
    const doc = readOk(sampleText);
    expect(doc.warpath?.startId).toBe("helios");
  });

  it("gives warpath-route, worded for lanes, when none does", () => {
    const text = starmapWith((m) => {
      m.locations.push(
        { name: "Pair A", pos: [800, 900] },
        { name: "Pair B", pos: [900, 900] },
      );
      m.lanes.push(["pair-a", "pair-b"]);
      m.warpath = { start: "helios", goal: "pair-b" };
    });
    const [error] = only(errorsOf(text), "warpath-route");
    expect(error.message).toBe(
      'A Warpath run cannot get from the start "Helios" to the goal "Pair B". Join them with lanes in map.json.',
    );
  });
});

describe("a starmap's fingerprint", () => {
  const fingerprint = (text: string) => handmadeMapFingerprint(readOk(text));
  const base = fingerprint(sampleText);

  it("changes when a lane is added", () => {
    const text = starmapWith((m) => m.lanes.push(["helios", "twin-anvil"]));
    expect(fingerprint(text)).not.toBe(base);
  });

  it("changes when a lane is removed", () => {
    const text = starmapWith((m) => m.lanes.pop());
    expect(fingerprint(text)).not.toBe(base);
  });

  it("does not change with a star's spectral types, name or position", () => {
    const text = starmapWith((m) => {
      m.locations[0].star = { spectral: ["M5 V", "K1 V"] };
      m.locations[3].name = "Anvil";
      m.locations[3].id = "twin-anvil";
      m.locations[4].pos = [1300, 300];
    });
    expect(fingerprint(text)).toBe(base);
  });
});
