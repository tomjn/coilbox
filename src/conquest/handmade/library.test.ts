import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapItem } from "../bindings";
import { startingManifest } from "../mapEditor/newMap";
import { manifestToJson } from "./manifest";
import { decodePng } from "./png.testhelper";

const hoisted = vi.hoisted(() => ({
  list: vi.fn(),
  stage: vi.fn(),
  commit: vi.fn(),
  discard: vi.fn(),
  remove: vi.fn(),
  exportMap: vi.fn(),
  stageFiles: vi.fn(),
  filesRead: vi.fn(),
  discardPictures: vi.fn(),
}));

vi.mock("../../operations/pictures", () => ({
  discardOperationPictures: hoisted.discardPictures,
}));

vi.mock("../bindings", () => ({
  conquestMapList: hoisted.list,
  conquestMapStage: hoisted.stage,
  conquestMapCommit: hoisted.commit,
  conquestMapDiscard: hoisted.discard,
  conquestMapRemove: hoisted.remove,
  conquestMapExport: hoisted.exportMap,
  conquestMapStageFiles: hoisted.stageFiles,
  conquestMapFilesRead: hoisted.filesRead,
}));

// A game's archive carries the maps in `carried`. Each file is read from the
// sample folder, as the archive reader would hand it back.
const carried = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("./archive", async (orig) => {
  const listing = async () => ({
    items: carried.items,
    unreadable: [],
    onlyOwnMaps: [],
  });
  return {
    ...(await orig<typeof import("./archive")>()),
    createArchiveReader: () => ({
      list: listing,
      listGame: listing,
      read: async (_game: unknown, _folder: string, file: string) => ({
        ok: true,
        url: `coilbox://game/${file}`,
        ...(/\.(json|gltf)$/.test(file)
          ? { text: readFileSync(`${SAMPLE}${file}`, "utf8") }
          : {}),
      }),
      dispose: () => {},
    }),
  };
});

const SAMPLE = fileURLToPath(
  new URL("../../../docs/examples/handmade-map/", import.meta.url),
);
const manifest = readFileSync(`${SAMPLE}map.json`, "utf8");
const FILES = [
  "cairn.gltf",
  "heightmap.png",
  "ironcoast-siege.json",
  "map.json",
  "picture.png",
  "provinces.png",
];

// The webview decodes through a canvas. Here the file named last in the URL is
// decoded from the sample folder, and "broken.png" stands for a damaged image.
const pixelsOf = (url: string) => {
  const file = decodeURIComponent(url.split("/").at(-1) ?? "");
  if (file === "broken.png") throw new Error("not an image");
  return decodePng(readFileSync(`${SAMPLE}${file}`));
};
vi.mock("./decode", () => ({
  decodeRgba: async (url: string) => pixelsOf(url),
  imageSize: async (url: string) => {
    const { width, height } = pixelsOf(url);
    return { width, height };
  },
}));

// The webview reads a scenario or model file over the same protocol. Here the
// file named last in the URL is read from the sample folder, unless a test has
// put other text in `modelText`.
let modelText: Record<string, string> = {};
const fetchFile = vi.fn(async (url: string) => {
  const file = decodeURIComponent(url.split("/").at(-1) ?? "");
  try {
    const text = modelText[file] ?? readFileSync(`${SAMPLE}${file}`, "utf8");
    return { ok: true, text: async () => text };
  } catch {
    return { ok: false, text: async () => "" };
  }
});
vi.stubGlobal("fetch", fetchFile);

const {
  carriedMapFiles,
  exportHandmadeMap,
  handmadeMapFileUrls,
  handmadeMapFileUrlsById,
  importHandmadeMap,
  importHandmadeMapFiles,
  listHandmadeMaps,
  loadHandmadeMap,
  loadHandmadeMapForEditing,
  removeHandmadeMap,
  loadImportedHandmadeMap,
  setArchiveTarget,
} = await import("./library");

function item(change: Partial<HandmadeMapItem> = {}): HandmadeMapItem {
  return {
    folder: "sample-two-shores",
    source: "imported",
    manifest,
    files: FILES,
    ...change,
  };
}

const staged = (change: object = {}) => ({
  token: "tok-1",
  id: "sample-two-shores",
  manifest,
  files: FILES,
  skipped: 0,
  ...change,
});

beforeEach(() => {
  modelText = {};
  fetchFile.mockClear();
  for (const mock of Object.values(hoisted)) mock.mockReset();
  hoisted.list.mockResolvedValue({ items: [item()] });
  hoisted.discard.mockResolvedValue({});
  hoisted.remove.mockResolvedValue({});
});

describe("listing hand-made maps", () => {
  it("lists a map from its manifest with a picture to show", async () => {
    const { maps, unreadable } = await listHandmadeMaps();
    expect(unreadable).toEqual([]);
    expect(maps).toHaveLength(1);
    expect(maps[0]).toMatchObject({
      id: "sample-two-shores",
      game: { shortname: "SF" },
      source: "imported",
      pictureUrl:
        "coilbox://localhost/conquestmap/sample-two-shores/picture.png",
      // The sample marks a Warpath start and goal.
      warpath: true,
    });
    expect(maps[0].title).not.toBe("");
  });

  it("points a bundled map at its folder beside the app", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ source: "bundled", folder: "Two Shores" })],
    });
    const { maps } = await listHandmadeMaps();
    expect(maps[0].source).toBe("bundled");
    expect(maps[0].pictureUrl).toBe(
      "coilbox://localhost/portable/galaxies/Two%20Shores/picture.png",
    );
  });

  it("has no picture when the folder has no such file", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ files: ["map.json", "provinces.png"] })],
    });
    const { maps } = await listHandmadeMaps();
    expect(maps[0].pictureUrl).toBeUndefined();
  });

  it("lists a map with no Warpath start and goal as one for Conquest only", async () => {
    const edited = JSON.parse(manifest);
    delete edited.warpath;
    hoisted.list.mockResolvedValue({
      items: [item({ manifest: JSON.stringify(edited) })],
    });
    const { maps } = await listHandmadeMaps();
    expect(maps.map((m) => m.warpath)).toEqual([false]);
  });

  it("lists a map with an enemy capital as one Conquest can play", async () => {
    const { maps } = await listHandmadeMaps();
    expect(maps.map((m) => m.conquest)).toEqual([true]);
  });

  it("lists a new map, which has one faction, as one Conquest cannot play", async () => {
    const starting = startingManifest({
      id: "fresh",
      name: "Fresh",
      game: "SF",
      kind: "space",
      size: { width: 1000, height: 1000 },
    });
    hoisted.list.mockResolvedValue({
      items: [
        item({
          folder: "fresh",
          manifest: manifestToJson(starting),
          files: [],
        }),
      ],
    });
    const { maps } = await listHandmadeMaps();
    expect(maps.map((m) => [m.id, m.conquest, m.warpath])).toEqual([
      ["fresh", false, false],
    ]);
  });

  it("reports a folder whose manifest does not parse", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ folder: "bad", manifest: "{ not json" }), item()],
    });
    const { maps, unreadable } = await listHandmadeMaps();
    expect(maps.map((m) => m.id)).toEqual(["sample-two-shores"]);
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0].folder).toBe("bad");
    expect(unreadable[0].errors[0].code).toBe("manifest-json");
  });

  it("lists an id once, and the bundled map wins", async () => {
    hoisted.list.mockResolvedValue({
      items: [item(), item({ source: "bundled", folder: "shipped" })],
    });
    const { maps } = await listHandmadeMaps();
    expect(maps.map((m) => m.source)).toEqual(["bundled"]);
  });

  it("does not list an imported folder stored under another name", async () => {
    hoisted.list.mockResolvedValue({ items: [item({ folder: "renamed" })] });
    const { maps, unreadable } = await listHandmadeMaps();
    expect(maps).toEqual([]);
    expect(unreadable[0].errors[0].code).toBe("manifest-field");
  });
});

describe("loading a hand-made map", () => {
  it("reads the sample into a galaxy with URLs for its images", async () => {
    const result = await loadHandmadeMap("sample-two-shores");
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.doc.id).toBe("sample-two-shores");
    expect(result.doc.terrain?.image).toBe(
      "coilbox://localhost/conquestmap/sample-two-shores/picture.png",
    );
    expect(result.doc.terrain?.heightmap).toBe(
      "coilbox://localhost/conquestmap/sample-two-shores/heightmap.png",
    );
  });

  it("returns the reader's errors when the map is wrong", async () => {
    // The heightmap is a real file here, so only the reader can object.
    const edited = JSON.parse(manifest);
    edited.files.heightmap = "missing.png";
    hoisted.list.mockResolvedValue({
      items: [item({ manifest: JSON.stringify(edited) })],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      expect.objectContaining({ code: "file-missing", file: "missing.png" }),
    ]);
  });

  it("names a province image the folder does not hold", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ files: ["map.json", "picture.png"] })],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({
          code: "file-missing",
          file: "provinces.png",
        }),
      ],
    });
  });

  /** The sample with automatic regions on, and an anchor on every province. */
  const withRegions = (
    change: (m: {
      files: Record<string, unknown>;
      provinces: { anchor?: number[] }[];
    }) => void,
  ) => {
    const edited = JSON.parse(manifest);
    edited.regions = { mode: "auto" };
    edited.provinces.forEach((p: { anchor?: number[] }, i: number) => {
      p.anchor = [100 + i, 100];
    });
    change(edited);
    return JSON.stringify(edited);
  };

  it("says regions are not painted when they are asked for and no province image is named", async () => {
    hoisted.list.mockResolvedValue({
      items: [
        item({
          manifest: withRegions((m) => {
            delete m.files.provinces;
          }),
          files: ["map.json", "picture.png"],
        }),
      ],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          code: "file-missing",
          file: "map.json",
          message:
            "map.json asks for automatic regions, but they have not been painted. Coilbox paints them when it saves the map.",
        },
      ],
    });
  });

  it("still names a province image that regions leave in the manifest and the folder lacks", async () => {
    hoisted.list.mockResolvedValue({
      items: [
        item({
          manifest: withRegions(() => {}),
          files: ["map.json", "picture.png"],
        }),
      ],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({
          code: "file-missing",
          file: "provinces.png",
        }),
      ],
    });
  });

  it("names an image that cannot be decoded", async () => {
    const edited = JSON.parse(manifest);
    edited.files.provinces = "broken.png";
    hoisted.list.mockResolvedValue({
      items: [
        item({
          manifest: JSON.stringify(edited),
          files: [...FILES, "broken.png"],
        }),
      ],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({
          code: "image-unreadable",
          file: "broken.png",
        }),
      ],
    });
  });

  it("loads a map whose surround is a damaged image, and says why", async () => {
    const edited = JSON.parse(manifest);
    edited.files.surround = {
      picture: "broken.png",
      heightmap: "heightmap.png",
    };
    hoisted.list.mockResolvedValue({
      items: [
        item({
          manifest: JSON.stringify(edited),
          files: [...FILES, "broken.png"],
        }),
      ],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    if (!result.ok) throw new Error("expected the map to load");
    expect(result.doc.terrain?.surround).toBeUndefined();
    expect(result.warnings?.map((w) => w.code)).toEqual(["surround-unusable"]);
    expect(result.warnings?.[0].message).toContain("broken.png");
  });

  it("reads the sizes of a surround from its files", async () => {
    const edited = JSON.parse(manifest);
    // Each is 160 by 96, so it is no wider than the map, which is a warning
    // about its size rather than about the file.
    edited.files.surround = {
      picture: "picture.png",
      heightmap: "heightmap.png",
    };
    hoisted.list.mockResolvedValue({
      items: [item({ manifest: JSON.stringify(edited) })],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    if (!result.ok) throw new Error("expected the map to load");
    expect(result.warnings?.[0].message).toContain(
      'surround heightmap "heightmap.png" is 160 by 96',
    );
  });

  describe("a .gltf model that names other files", () => {
    // Put the sample's cairn.gltf in the folder with these uris added.
    const withModel = (
      gltf: object,
      files: string[] = FILES,
      file = "cairn.gltf",
    ) => {
      modelText[file] = JSON.stringify(gltf);
      hoisted.list.mockResolvedValue({ items: [item({ files })] });
    };

    it("names the .bin the folder does not hold", async () => {
      withModel({ buffers: [{ uri: "cairn.bin", byteLength: 4 }] });
      const result = await loadHandmadeMap("sample-two-shores");
      expect(result).toEqual({
        ok: false,
        errors: [
          expect.objectContaining({
            code: "file-missing",
            file: "cairn.bin",
            message: expect.stringContaining("models[0]"),
          }),
        ],
      });
      if (result.ok) return;
      expect(result.errors[0].message).toContain("cairn.gltf");
      expect(result.errors[0].message).toContain("cairn.bin");
    });

    it("names a texture the folder does not hold, in a percent-encoded folder path", async () => {
      withModel({ images: [{ uri: "my%20textures/stone.png" }] });
      const result = await loadHandmadeMap("sample-two-shores");
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors[0].message).toContain("my textures/stone.png");
    });

    it("accepts files the folder holds and data uris", async () => {
      withModel(
        {
          buffers: [
            { uri: "cairn.bin" },
            { uri: "data:application/octet-stream;base64,AAAA" },
          ],
          images: [{ uri: "picture.png" }, { bufferView: 0 }],
        },
        [...FILES, "cairn.bin"],
      );
      const result = await loadHandmadeMap("sample-two-shores");
      expect(result.ok).toBe(true);
    });

    it("refuses a uri that leaves the map folder", async () => {
      withModel({ buffers: [{ uri: "../outside.bin" }] });
      const result = await loadHandmadeMap("sample-two-shores");
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors[0].message).toContain("../outside.bin");
    });
  });

  it("names a heightmap that cannot be decoded", async () => {
    const edited = JSON.parse(manifest);
    edited.files.heightmap = "broken.png";
    hoisted.list.mockResolvedValue({
      items: [
        item({
          manifest: JSON.stringify(edited),
          files: [...FILES, "broken.png"],
        }),
      ],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({
          code: "image-unreadable",
          file: "broken.png",
        }),
      ],
    });
  });

  it("reports an id no map has", async () => {
    const result = await loadHandmadeMap("nowhere");
    expect(result.ok).toBe(false);
  });
});

describe("the files of a map folder", () => {
  it("resolves a file the folder holds and no other", async () => {
    const result = await loadHandmadeMap("sample-two-shores");
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const fileUrl = await handmadeMapFileUrls(result.doc.terrain?.image ?? "");
    expect(fileUrl?.("cairn.gltf")).toBe(
      "coilbox://localhost/conquestmap/sample-two-shores/cairn.gltf",
    );
    expect(fileUrl?.("tower.glb")).toBeUndefined();
  });

  it("resolves inside a bundled map's folder beside the app", async () => {
    hoisted.list.mockResolvedValue({
      items: [
        item({ folder: "other", files: ["map.json", "picture.png"] }),
        item({ source: "bundled", folder: "Two Shores" }),
      ],
    });
    const fileUrl = await handmadeMapFileUrls(
      "coilbox://localhost/portable/galaxies/Two%20Shores/picture.png",
    );
    expect(fileUrl?.("cairn.gltf")).toBe(
      "coilbox://localhost/portable/galaxies/Two%20Shores/cairn.gltf",
    );
  });

  it("has no resolver for a picture no installed map holds", async () => {
    expect(
      await handmadeMapFileUrls("coilbox://localhost/conquestmap/gone/a.png"),
    ).toBeUndefined();
  });

  describe("found by the map id", () => {
    it("resolves inside an imported map's folder", async () => {
      const fileUrl = await handmadeMapFileUrlsById("sample-two-shores");
      expect(fileUrl?.("cairn.gltf")).toBe(
        "coilbox://localhost/conquestmap/sample-two-shores/cairn.gltf",
      );
      expect(fileUrl?.("tower.glb")).toBeUndefined();
    });

    it("resolves inside a bundled map's folder", async () => {
      hoisted.list.mockResolvedValue({
        items: [item({ source: "bundled", folder: "Two Shores" })],
      });
      const fileUrl = await handmadeMapFileUrlsById("sample-two-shores");
      expect(fileUrl?.("cairn.gltf")).toBe(
        "coilbox://localhost/portable/galaxies/Two%20Shores/cairn.gltf",
      );
    });

    it("answers for the source the list shows when two have the id", async () => {
      hoisted.list.mockResolvedValue({
        items: [
          item({ source: "imported", files: ["map.json", "own.gltf"] }),
          item({
            source: "bundled",
            folder: "Two Shores",
            files: ["map.json", "bundled.gltf"],
          }),
        ],
      });
      const fileUrl = await handmadeMapFileUrlsById("sample-two-shores");
      expect(fileUrl?.("bundled.gltf")).toBeDefined();
      expect(fileUrl?.("own.gltf")).toBeUndefined();
    });

    it("answers nothing for an id no map has", async () => {
      expect(await handmadeMapFileUrlsById("no-such-map")).toBeUndefined();
    });
  });
});

describe("importing a hand-made map", () => {
  it("installs a map the reader accepts", async () => {
    hoisted.stage.mockResolvedValue(staged({ skipped: 2 }));
    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(hoisted.stage).toHaveBeenCalledWith({ path: "/tmp/map.zip" });
    expect(hoisted.commit).toHaveBeenCalledWith({
      token: "tok-1",
      replace: false,
    });
    expect(hoisted.discard).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "imported",
      id: "sample-two-shores",
      skipped: 2,
    });
    if (result.status !== "imported") return;
    // The document points at the installed folder, not at staging.
    expect(result.doc.terrain?.image).toBe(
      "coilbox://localhost/conquestmap/sample-two-shores/picture.png",
    );
  });

  it("shows the reader's errors and leaves nothing behind", async () => {
    hoisted.stage.mockResolvedValue(
      staged({ files: ["map.json", "picture.png"] }),
    );
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toEqual({
      status: "invalid",
      errors: [expect.objectContaining({ code: "file-missing" })],
    });
    expect(hoisted.commit).not.toHaveBeenCalled();
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });
  });

  it("reports a manifest that is not JSON through the reader", async () => {
    hoisted.stage.mockResolvedValue(staged({ id: "", manifest: "{ nope" }));
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toEqual({
      status: "invalid",
      errors: [expect.objectContaining({ code: "manifest-json" })],
    });
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });
  });

  it("asks before replacing a map that is installed", async () => {
    hoisted.stage.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "exists",
      id: "sample-two-shores",
    });
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toMatchObject({ status: "exists", id: "sample-two-shores" });
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });

    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    const again = await importHandmadeMap("/tmp/map.zip", { replace: true });
    expect(hoisted.commit).toHaveBeenLastCalledWith({
      token: "tok-1",
      replace: true,
    });
    expect(again.status).toBe("imported");
  });

  // Issue #6363. A picture shows the map it was taken of, not the one that
  // replaced it.
  it("deletes the map's picture once it is installed", async () => {
    hoisted.stage.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    await importHandmadeMap("/tmp/map.zip", { replace: true });
    expect(hoisted.discardPictures).toHaveBeenCalledWith(
      "map:sample-two-shores",
    );
  });

  it("keeps the map's picture when nothing was installed", async () => {
    hoisted.stage.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "exists",
      id: "sample-two-shores",
    });
    await importHandmadeMap("/tmp/map.zip");
    expect(hoisted.discardPictures).not.toHaveBeenCalled();

    hoisted.stage.mockResolvedValue(
      staged({ files: ["map.json", "picture.png"] }),
    );
    await importHandmadeMap("/tmp/map.zip");
    expect(hoisted.discardPictures).not.toHaveBeenCalled();
  });

  it("passes on the plugin's reason when the zip is refused", async () => {
    hoisted.stage.mockRejectedValue(
      new Error('The zip holds "../x", which points outside the map folder.'),
    );
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toEqual({
      status: "refused",
      message: 'The zip holds "../x", which points outside the map folder.',
    });
    expect(hoisted.discard).not.toHaveBeenCalled();
  });

  it("discards the staged map when the install fails", async () => {
    hoisted.stage.mockResolvedValue(staged());
    hoisted.commit.mockRejectedValue(new Error("Could not install the map."));
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toEqual({
      status: "refused",
      message: "Could not install the map.",
    });
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });
  });

  it("takes the map out again when the installed copy cannot be read", async () => {
    hoisted.stage.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    // The installed folder lost a file between the install and the read.
    hoisted.list.mockResolvedValue({
      items: [item({ files: ["map.json", "picture.png"] })],
    });
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toEqual({
      status: "invalid",
      errors: [expect.objectContaining({ code: "file-missing" })],
    });
    expect(hoisted.remove).toHaveBeenCalledWith({ id: "sample-two-shores" });
  });

  it("says the map is still installed when it cannot be taken out", async () => {
    hoisted.stage.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    hoisted.list.mockResolvedValue({
      items: [item({ files: ["map.json", "picture.png"] })],
    });
    hoisted.remove.mockRejectedValue(new Error("folder is in use"));
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result.status).toBe("refused");
    if (result.status !== "refused") return;
    expect(result.message).toContain(
      'The map was installed as "sample-two-shores"',
    );
    expect(result.message).toContain("folder is in use");
  });
});

describe("importing a map a campaign carries", () => {
  const FILES_IN = { "map.json": "data:application/json;base64,e30=" };

  it("stages the files, then installs as a zip import does", async () => {
    hoisted.stageFiles.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    const result = await importHandmadeMapFiles(FILES_IN);
    expect(hoisted.stageFiles).toHaveBeenCalledWith({ files: FILES_IN });
    expect(hoisted.commit).toHaveBeenCalledWith({
      token: "tok-1",
      replace: false,
    });
    expect(result).toMatchObject({
      status: "imported",
      id: "sample-two-shores",
    });
  });

  it("answers exists with the carried map's fingerprint", async () => {
    hoisted.stageFiles.mockResolvedValue(staged());
    hoisted.commit.mockResolvedValue({
      status: "exists",
      id: "sample-two-shores",
    });
    const result = await importHandmadeMapFiles(FILES_IN);
    expect(result.status).toBe("exists");
    if (result.status !== "exists") return;
    const installed = await loadHandmadeMap("sample-two-shores");
    expect(result.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(installed.ok && installed.doc.handmade?.fingerprint).toBe(
      result.fingerprint,
    );
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });

    hoisted.commit.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
    });
    await importHandmadeMapFiles(FILES_IN, { replace: true });
    expect(hoisted.commit).toHaveBeenLastCalledWith({
      token: "tok-1",
      replace: true,
    });
  });

  it("answers invalid for a map the reader refuses", async () => {
    hoisted.stageFiles.mockResolvedValue(
      staged({ files: ["map.json", "picture.png"] }),
    );
    const result = await importHandmadeMapFiles(FILES_IN);
    expect(result.status).toBe("invalid");
    expect(hoisted.commit).not.toHaveBeenCalled();
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });
  });

  it("answers refused with the plugin's reason", async () => {
    hoisted.stageFiles.mockRejectedValue(
      new Error('The map\'s "picture.png" is damaged.'),
    );
    expect(await importHandmadeMapFiles(FILES_IN)).toEqual({
      status: "refused",
      message: 'The map\'s "picture.png" is damaged.',
    });
  });
});

describe("the files a campaign export carries", () => {
  it("reads the files the zip export would hold", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ files: [...FILES, "README.md"] })],
    });
    hoisted.filesRead.mockResolvedValue({
      files: { "map.json": "data:application/json;base64,e30=" },
    });
    const carried = await carriedMapFiles("sample-two-shores");
    expect(carried).toEqual({
      ok: true,
      map: {
        id: "sample-two-shores",
        files: { "map.json": "data:application/json;base64,e30=" },
      },
    });
    const sent = hoisted.filesRead.mock.calls[0][0];
    expect(sent.id).toBe("sample-two-shores");
    expect([...sent.names].sort()).toEqual(
      FILES.filter((f) => f !== "map.json"),
    );
  });

  it("carries nothing for a bundled map or one not installed", async () => {
    hoisted.list.mockResolvedValue({ items: [item({ source: "bundled" })] });
    expect(await carriedMapFiles("sample-two-shores")).toEqual({
      ok: false,
      reason: "not-imported",
    });
    hoisted.list.mockResolvedValue({ items: [] });
    expect(await carriedMapFiles("sample-two-shores")).toEqual({
      ok: false,
      reason: "not-imported",
    });
    // A bundled map with the id is the one the player sees.
    hoisted.list.mockResolvedValue({
      items: [item(), item({ source: "bundled", folder: "Two Shores" })],
    });
    expect(await carriedMapFiles("sample-two-shores")).toEqual({
      ok: false,
      reason: "not-imported",
    });
    expect(hoisted.filesRead).not.toHaveBeenCalled();
  });

  it("carries nothing for a map the reader refuses", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ files: ["map.json", "picture.png"] })],
    });
    expect(await carriedMapFiles("sample-two-shores")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(hoisted.filesRead).not.toHaveBeenCalled();
  });

  it("tells a map over the limits from one that cannot be read", async () => {
    hoisted.filesRead.mockRejectedValue(
      new Error(
        "This map has too many files or is too large for Import map to take.",
      ),
    );
    expect(await carriedMapFiles("sample-two-shores")).toEqual({
      ok: false,
      reason: "too-large",
    });
    hoisted.filesRead.mockRejectedValue(
      new Error("Could not read picture.png"),
    );
    expect(await carriedMapFiles("sample-two-shores")).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });
});

describe("removing a hand-made map", () => {
  it("removes by id and lets a refusal through", async () => {
    await removeHandmadeMap("sample-two-shores");
    expect(hoisted.remove).toHaveBeenCalledWith({ id: "sample-two-shores" });

    hoisted.remove.mockRejectedValue(new Error("cannot be removed"));
    await expect(removeHandmadeMap("shipped")).rejects.toThrow(
      "cannot be removed",
    );
  });

  it("deletes the map's picture, and only when the map is gone", async () => {
    await removeHandmadeMap("sample-two-shores");
    expect(hoisted.discardPictures).toHaveBeenCalledWith(
      "map:sample-two-shores",
    );

    hoisted.discardPictures.mockClear();
    hoisted.remove.mockRejectedValue(new Error("cannot be removed"));
    await expect(removeHandmadeMap("shipped")).rejects.toThrow();
    expect(hoisted.discardPictures).not.toHaveBeenCalled();
  });
});

describe("exporting a hand-made map", () => {
  it("sends the files the map uses, read from its folder", async () => {
    hoisted.exportMap.mockResolvedValue({});
    hoisted.list.mockResolvedValue({
      items: [item({ files: [...FILES, "README.md"] })],
    });
    await exportHandmadeMap("sample-two-shores", "/out/map.zip");
    const sent = hoisted.exportMap.mock.calls[0][0];
    expect(sent.id).toBe("sample-two-shores");
    expect(sent.dest).toBe("/out/map.zip");
    expect([...sent.names].sort()).toEqual(
      FILES.filter((f) => f !== "map.json"),
    );
  });

  it("refuses a map that is not imported", async () => {
    hoisted.list.mockResolvedValue({ items: [item({ source: "bundled" })] });
    await expect(
      exportHandmadeMap("sample-two-shores", "/out/map.zip"),
    ).rejects.toThrow(/No imported map/);
    expect(hoisted.exportMap).not.toHaveBeenCalled();
  });
});

describe("reading the imported copy of a map for export", () => {
  const GAME = {
    name: "Splinter Faction 1.0",
    archive: "sf.sdz",
    shortname: "SF",
  };
  const BROKEN_FILES = FILES.filter((f) => f !== "provinces.png");
  const carry = (files: string[]) => {
    carried.items = [
      { game: GAME, folder: "sample-two-shores", files, manifest },
    ];
    setArchiveTarget({ enginePath: "/engine", dataDir: "/data" });
  };
  afterEach(() => {
    carried.items = [];
    setArchiveTarget(null);
  });

  it("reports the imported copy's errors when a good game copy has the id", async () => {
    carry(FILES);
    hoisted.list.mockResolvedValue({
      items: [item({ files: BROKEN_FILES })],
    });
    // The listing shows the game's copy, which reads.
    expect((await loadHandmadeMap("sample-two-shores")).ok).toBe(true);
    const read = await loadImportedHandmadeMap("sample-two-shores");
    expect(read.ok).toBe(false);
    expect(
      read.ok ? "" : read.errors.map((e) => e.message).join(" "),
    ).toContain("provinces.png");
  });

  it("reads a good imported copy when a broken game copy has the id", async () => {
    carry(BROKEN_FILES);
    expect((await loadHandmadeMap("sample-two-shores")).ok).toBe(false);
    expect((await loadImportedHandmadeMap("sample-two-shores")).ok).toBe(true);
  });

  it("refuses an id no imported map has", async () => {
    hoisted.list.mockResolvedValue({ items: [] });
    const read = await loadImportedHandmadeMap("sample-two-shores");
    expect(read.ok).toBe(false);
    expect(read.ok ? "" : read.errors[0]?.message).toMatch(/No imported map/);
  });
});

describe("a map with a scenario location", () => {
  it("reads the scenario file from the folder", async () => {
    const result = await loadHandmadeMap("sample-two-shores");
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(fetchFile).toHaveBeenCalledWith(
      "coilbox://localhost/conquestmap/sample-two-shores/ironcoast-siege.json",
    );
    const ironcoast = result.doc.nodes.find((n) => n.id === "ironcoast");
    expect(ironcoast?.scenario?.doc.name).toBe("Hold Ironcoast");
  });

  it("names the location when the folder has no such file", async () => {
    hoisted.list.mockResolvedValue({
      items: [
        item({ files: FILES.filter((f) => f !== "ironcoast-siege.json") }),
      ],
    });
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({
          code: "scenario-missing",
          name: "Ironcoast",
        }),
      ],
    });
    expect(fetchFile).not.toHaveBeenCalledWith(
      expect.stringContaining("ironcoast-siege.json"),
    );
  });

  it("names the location when the file cannot be fetched", async () => {
    fetchFile.mockRejectedValueOnce(new Error("no such host"));
    const result = await loadHandmadeMap("sample-two-shores");
    expect(result).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({
          code: "scenario-invalid",
          name: "Ironcoast",
        }),
      ],
    });
  });

  it("does not install a zip whose scenario file is damaged", async () => {
    hoisted.stage.mockResolvedValue(staged());
    fetchFile.mockResolvedValueOnce({ ok: true, text: async () => "{ nope" });
    const result = await importHandmadeMap("/tmp/map.zip");
    expect(result).toEqual({
      status: "invalid",
      errors: [expect.objectContaining({ code: "scenario-invalid" })],
    });
    expect(hoisted.commit).not.toHaveBeenCalled();
    expect(hoisted.discard).toHaveBeenCalledWith({ token: "tok-1" });
  });
});

describe("a starmap", () => {
  const starmap = readFileSync(
    fileURLToPath(
      new URL(
        "../../../docs/examples/handmade-starmap/map.json",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const starItem = () =>
    item({
      folder: "sample-six-stars",
      manifest: starmap,
      files: ["map.json"],
    });

  it("is listed as space, with no picture", async () => {
    hoisted.list.mockResolvedValue({ items: [starItem(), item()] });
    const { maps, unreadable } = await listHandmadeMaps();
    expect(unreadable).toEqual([]);
    expect(maps.map((m) => [m.id, m.kind])).toEqual([
      ["sample-six-stars", "space"],
      ["sample-two-shores", "land"],
    ]);
    expect(maps[0].pictureUrl).toBeUndefined();
    expect(maps[1].pictureUrl).toBeDefined();
  });

  it("loads with no images decoded", async () => {
    hoisted.list.mockResolvedValue({ items: [starItem()] });
    const result = await loadHandmadeMap("sample-six-stars");
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.doc.terrain).toBeUndefined();
    expect(result.doc.nodes).toHaveLength(6);
    expect(result.doc.links).toHaveLength(7);
  });

  it("imports from a zip that holds only its map.json", async () => {
    hoisted.stage.mockResolvedValue(
      staged({
        id: "sample-six-stars",
        manifest: starmap,
        files: ["map.json"],
      }),
    );
    hoisted.commit.mockResolvedValue({
      status: "installed",
      id: "sample-six-stars",
    });
    hoisted.list.mockResolvedValue({ items: [starItem()] });
    const result = await importHandmadeMap("/tmp/stars.zip");
    expect(result).toMatchObject({
      status: "imported",
      id: "sample-six-stars",
    });
  });

  it("is not found by a picture when a model file is looked up", async () => {
    hoisted.list.mockResolvedValue({ items: [starItem()] });
    expect(await handmadeMapFileUrls("coilbox://localhost/none.png")).toBe(
      undefined,
    );
  });
});

describe("loadHandmadeMapForEditing", () => {
  it("reads an imported map as far as its parts", async () => {
    const answer = await loadHandmadeMapForEditing("sample-two-shores");
    if (!("parts" in answer)) throw new Error("expected the map's parts");
    expect(answer.parts.errors).toEqual([]);
    expect(answer.parts.manifest?.id).toBe("sample-two-shores");
    expect(answer.parts.nodes.some((n) => n.outline)).toBe(true);
    expect(answer.parts.links.length).toBeGreaterThan(0);
  });

  it("keeps the regions of a map with a problem", async () => {
    const cutOff = JSON.parse(manifest);
    cutOff.crossings = [];
    hoisted.list.mockResolvedValue({
      items: [item({ manifest: JSON.stringify(cutOff) })],
    });
    const answer = await loadHandmadeMapForEditing("sample-two-shores");
    if (!("parts" in answer)) throw new Error("expected the map's parts");
    expect(answer.parts.errors.some((e) => e.code === "unreachable")).toBe(
      true,
    );
    expect(answer.parts.nodes.some((n) => n.outline)).toBe(true);
  });

  it("refuses an id that only a bundled map has", async () => {
    hoisted.list.mockResolvedValue({ items: [item({ source: "bundled" })] });
    const answer = await loadHandmadeMapForEditing("sample-two-shores");
    expect("errors" in answer && answer.errors[0].code).toBe("file-missing");
  });

  it("answers only the errors when an image is missing", async () => {
    hoisted.list.mockResolvedValue({
      items: [item({ files: FILES.filter((f) => f !== "provinces.png") })],
    });
    const answer = await loadHandmadeMapForEditing("sample-two-shores");
    if (!("errors" in answer)) throw new Error("expected errors");
    expect(answer.errors.map((e) => e.code)).toEqual(["file-missing"]);
  });
});
