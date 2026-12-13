// @vitest-environment happy-dom
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodePng } from "../../conquest/handmade/png.testhelper";

/**
 * A campaign that names a hand-made map, loaded from the two places that can
 * carry both (issue #5933): a game's archive and a distribution's `.coilbox`
 * folder. Each is a real folder on disk, built from the sample map. Only the
 * plugin commands that would read it, and the webview's image decoding, are
 * stood in for.
 */

const h = vi.hoisted(() => ({ root: "" }));

const SAMPLE = resolve(
  import.meta.dirname,
  "../../../docs/examples/handmade-map",
);
const MAP_ID = "sample-two-shores";
const GAME = "Campaign Fixture 1.0";

const gameDir = () => join(h.root, "games", "fixture.sdd");
const portableDir = () => join(h.root, ".coilbox");

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) =>
    statSync(join(dir, p)).isFile(),
  );
}

/** The folders directly under `dir`. */
function foldersIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

const base64Of = (path: string) => readFileSync(path).toString("base64");

vi.mock("../../scenario/bindings", () => ({
  scenarioGameCampaigns: async ({ root }: { root: string }) => ({
    campaigns: foldersIn(join(root, "campaigns")),
    stamp: null,
  }),
  scenarioGameCampaignFile: async (a: {
    root: string;
    folder: string;
    file: string;
  }) => ({
    base64: base64Of(join(a.root, "campaigns", a.folder, a.file)),
  }),
}));

vi.mock("../bindings", () => ({
  campaignList: async () => ({
    items: filesUnder(join(portableDir(), "campaigns")).map((file) => ({
      json: readFileSync(join(portableDir(), "campaigns", file), "utf8"),
      source: "bundled",
    })),
  }),
}));

vi.mock("../scenarioMedia", () => ({
  sweepOrphanedScenarioMedia: async () => {},
}));

vi.mock("../../conquest/bindings", () => ({
  conquestMapList: async () => {
    const galaxies = join(portableDir(), "galaxies");
    return {
      items: foldersIn(galaxies).map((folder) => ({
        folder,
        source: "bundled",
        manifest: readFileSync(join(galaxies, folder, "map.json"), "utf8"),
        files: readdirSync(join(galaxies, folder)),
      })),
    };
  },
}));

vi.mock("../../content/bindings", () => ({
  unitsyncArchiveTree: async () => ({
    files: filesUnder(gameDir()).map((path) => ({ path })),
  }),
  unitsyncArchiveFile: async ({ file, raw }: Record<string, string>) => {
    const path = join(gameDir(), file);
    if (!raw && file.endsWith(".json")) {
      return {
        kind: "text",
        text: readFileSync(path, "utf8"),
        errors: [],
        truncated: false,
      };
    }
    const kind = file.endsWith(".png") ? "image" : "binary";
    return {
      kind,
      dataUrl: `data:application/octet-stream;base64,${base64Of(path)}`,
      errors: [],
      truncated: false,
    };
  },
}));

const scan = () => ({
  games: foldersIn(join(h.root, "games")).map((folder) => ({
    name: GAME,
    primaryArchive: { name: folder, path: join(h.root, "games", folder) },
    dependencyArchives: [],
    info: { shortname: "SF", version: "1.0" },
  })),
});

vi.mock("../../content/config", () => {
  // The same object for each render of one test, as the real hook gives.
  let held: { root: string; data: ReturnType<typeof scan> } | undefined;
  return {
    currentScan: async () => scan(),
    useScanEpoch: () => 0,
    useUnitsyncScan: () => {
      if (held?.root !== h.root) held = { root: h.root, data: scan() };
      return { data: held.data, error: undefined, cancelled: false };
    },
  };
});

vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
    loading: false,
  }),
}));

/** The bytes behind a URL the app made: from an archive or from `.coilbox`. */
function bytesOf(url: string): Buffer {
  if (url.startsWith("data:")) {
    return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  }
  const rel = url.replace("coilbox://localhost/portable/", "");
  return readFileSync(join(portableDir(), decodeURIComponent(rel)));
}

vi.mock("../../conquest/handmade/decode", () => ({
  decodeRgba: async (url: string) => decodePng(bytesOf(url)),
  imageSize: async (url: string) => {
    const { width, height } = decodePng(bytesOf(url));
    return { width, height };
  },
}));

const webFetch = globalThis.fetch;
vi.stubGlobal("fetch", async (url: string) => {
  if (url.startsWith("data:application/json")) {
    const text = decodeURIComponent(url.slice(url.indexOf(",") + 1));
    return { ok: true, text: async () => text };
  }
  if (url.startsWith("coilbox://")) {
    const text = bytesOf(url).toString("utf8");
    return { ok: true, text: async () => text };
  }
  return webFetch(url);
});

const campaign = {
  schemaVersion: 1,
  id: "two-shores-campaign",
  type: "ta",
  title: "Two Shores",
  map: { source: { source: "handmade", id: MAP_ID, title: "Two Shores" } },
  missions: ["westhaven", "stonebridge", "farwatch"].map((location, i) => ({
    id: `m${i + 1}`,
    title: location,
    briefing: "",
    location,
    snapshot: { gameName: GAME, mapName: "AcidicQuarry 5.17" },
  })),
  updatedAt: "2026-12-13T00:00:00.000Z",
};

/** A game carrying the campaign and the map in its own archive. */
function writeGame(): string {
  const dir = gameDir();
  mkdirSync(join(dir, "campaigns", "two-shores"), { recursive: true });
  writeFileSync(
    join(dir, "campaigns", "two-shores", "campaign.json"),
    JSON.stringify(campaign),
  );
  const maps = join(dir, "coilbox", "maps");
  cpSync(SAMPLE, join(maps, MAP_ID), { recursive: true });
  writeFileSync(join(maps, "index.json"), "{}");
  return join(maps, MAP_ID);
}

/** A distribution bundling the campaign and the map. */
function writeDistribution(): string {
  const dir = portableDir();
  mkdirSync(join(dir, "campaigns"), { recursive: true });
  writeFileSync(
    join(dir, "campaigns", "two-shores.json"),
    JSON.stringify(campaign),
  );
  const map = join(dir, "galaxies", MAP_ID);
  cpSync(SAMPLE, map, { recursive: true });
  return map;
}

/** Load the campaign and its map the way the campaign page does. */
async function open() {
  vi.resetModules();
  const { useCampaigns } = await import("../campaigns");
  const { useCampaignMap } = await import("./useCampaignMap");
  const view = renderHook(() => {
    const { campaigns } = useCampaigns();
    const loaded = campaigns.find((l) => l.campaign.id === campaign.id);
    return { loaded, map: useCampaignMap(loaded?.campaign ?? null) };
  });
  await waitFor(() => {
    expect(view.result.current.loaded).toBeDefined();
    expect(view.result.current.map.state).not.toBe("loading");
  });
  return view.result.current;
}

beforeEach(() => {
  h.root = mkdtempSync(join(tmpdir(), "coilbox-campaign-map-"));
});

afterEach(() => {
  cleanup();
  rmSync(h.root, { recursive: true });
});

describe.each([
  { place: "a game archive", source: "game", write: writeGame },
  { place: "a distribution", source: "bundled", write: writeDistribution },
])("a campaign with a hand-made map from $place", ({ source, write }) => {
  it("opens on the map, with its missions on their locations", async () => {
    write();

    const { loaded, map } = await open();

    expect(loaded?.source).toBe(source);
    if (map.state !== "ready") throw new Error(`the map is ${map.state}`);
    expect(map.doc.id).toBe(MAP_ID);
    expect(map.doc.handmade?.carriedBy).toBe(
      source === "game" ? GAME : undefined,
    );
    const ids = map.doc.nodes.map((n) => n.id);
    for (const mission of loaded?.campaign.missions ?? []) {
      expect(ids).toContain(mission.location);
    }
  });

  it("says the map is missing when it is not there", async () => {
    rmSync(write(), { recursive: true });

    const { map } = await open();

    expect(map).toEqual({ state: "missing", title: "Two Shores" });
  });
});
