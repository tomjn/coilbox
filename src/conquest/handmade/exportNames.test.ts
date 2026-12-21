import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { mapExportNames } from "./exportNames";
import { parseManifest, type ResolvedManifest } from "./manifest";

const folder = (name: string) =>
  fileURLToPath(new URL(`../../../docs/examples/${name}/`, import.meta.url));

function parsed(text: string): ResolvedManifest {
  const { manifest, errors } = parseManifest(text);
  if (!manifest) throw new Error(JSON.stringify(errors));
  return manifest;
}

/** A reader over a fixed set of file texts. */
const readFrom =
  (texts: Record<string, string>) =>
  async (file: string): Promise<string | undefined> =>
    texts[file];

describe("mapExportNames", () => {
  it("names every file the sample map uses", async () => {
    const dir = folder("handmade-map");
    const files = readdirSync(dir);
    const manifest = parsed(readFileSync(`${dir}map.json`, "utf8"));
    const names = await mapExportNames(manifest, files, async (file) =>
      readFileSync(`${dir}${file}`, "utf8"),
    );
    // The README is in the folder but the map does not use it, and the cairn
    // holds its buffer inline, so it names nothing beside itself.
    expect(names.sort()).toEqual([
      "cairn.gltf",
      "heightmap.png",
      "ironcoast-siege.json",
      "picture.png",
      "provinces.png",
    ]);
  });

  it("names a starmap's scenarios and models, and no pictures", async () => {
    const dir = folder("handmade-starmap");
    const manifest = parsed(readFileSync(`${dir}map.json`, "utf8"));
    expect(manifest.kind).toBe("space");
    const star = manifest.locations[0]?.id;
    const withFiles: ResolvedManifest = {
      ...manifest,
      locations: manifest.locations.map((l) =>
        l.id === star ? { ...l, scenario: "fight.json" } : l,
      ),
      models: [{ model: { file: "station.glb" }, pos: [1, 1] }],
    };
    const names = await mapExportNames(
      withFiles,
      ["map.json", "fight.json", "station.glb", "picture.png"],
      readFrom({}),
    );
    expect(names.sort()).toEqual(["fight.json", "station.glb"]);
  });

  it("names a surround, and the files a gltf names beside itself", async () => {
    const manifest = parsed(
      JSON.stringify({
        formatVersion: 1,
        id: "shores",
        title: "Shores",
        game: { shortname: "SF" },
        size: { width: 100, height: 100 },
        files: {
          picture: "picture.png",
          provinces: "provinces.png",
          heightmap: "height.png",
          surround: { picture: "wide.png", heightmap: "wide-height.png" },
        },
        factions: [{ id: "a", name: "A", color: "#cc3333" }],
        provinces: [
          { id: "p", name: "P", color: "#ff0000", scenario: "p.json" },
        ],
        locations: [{ id: "town", name: "Town", pos: [5, 5] }],
        models: [
          { model: { file: "models/tower.gltf" }, pos: [5, 5] },
          { model: { file: "models/tower.gltf" }, pos: [9, 9] },
        ],
      }),
    );
    const gltf = JSON.stringify({
      buffers: [{ uri: "tower.bin" }, { uri: "data:application/x,AA==" }],
      images: [{ uri: "textures/skin.png" }, { uri: "../../outside.png" }],
    });
    const files = [
      "map.json",
      "picture.png",
      "provinces.png",
      "height.png",
      "wide.png",
      "wide-height.png",
      "p.json",
      "models/tower.gltf",
      "models/tower.bin",
      "models/textures/skin.png",
      "unused.png",
    ];
    const names = await mapExportNames(
      manifest,
      files,
      readFrom({ "models/tower.gltf": gltf }),
    );
    expect(names.sort()).toEqual(
      [
        "height.png",
        "models/textures/skin.png",
        "models/tower.bin",
        "models/tower.gltf",
        "p.json",
        "picture.png",
        "provinces.png",
        "wide-height.png",
        "wide.png",
      ].sort(),
    );
  });

  it("leaves out a name the folder does not hold", async () => {
    const dir = folder("handmade-map");
    const manifest = parsed(readFileSync(`${dir}map.json`, "utf8"));
    const names = await mapExportNames(
      manifest,
      ["map.json", "picture.png", "provinces.png"],
      readFrom({}),
    );
    expect(names.sort()).toEqual(["picture.png", "provinces.png"]);
  });
});
