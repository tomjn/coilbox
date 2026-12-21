import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Campaign } from "./model";
import type { CampaignExportContents } from "./transfer";

const lib = vi.hoisted(() => ({
  importHandmadeMapFiles: vi.fn(),
  listHandmadeMaps: vi.fn(),
  loadHandmadeMap: vi.fn(),
  refreshHandmadeMaps: vi.fn(),
}));
vi.mock("../conquest/handmade/library", () => lib);
vi.mock("../conquest/handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: lib.refreshHandmadeMaps,
}));

const { installCarriedMap } = await import("./carriedMap");

const FILES = { "map.json": "data:application/json;base64,e30=" };

function file(
  change: { mapId?: string; carriedId?: string; noMap?: boolean } = {},
): CampaignExportContents {
  const campaign: Campaign = {
    schemaVersion: 1,
    id: "c1",
    type: "ta",
    title: "Beachhead",
    description: "",
    missions: [],
    createdAt: "t0",
    updatedAt: "t1",
    map: {
      source: {
        source: "handmade",
        id: change.mapId ?? "two-shores",
        title: "Two Shores",
      },
    },
  };
  return {
    campaign,
    media: null,
    mapFiles: change.noMap
      ? null
      : { id: change.carriedId ?? "two-shores", files: FILES },
  };
}

const installedWith = (fingerprint: string) => ({
  ok: true,
  doc: { handmade: { fingerprint } },
});

const ask = vi.fn();

beforeEach(() => {
  for (const mock of Object.values(lib)) mock.mockReset();
  ask.mockReset();
  lib.listHandmadeMaps.mockResolvedValue({ maps: [] });
  lib.refreshHandmadeMaps.mockResolvedValue(undefined);
});

describe("installing the map a campaign file carries", () => {
  it("does nothing for a file that carries no map", async () => {
    expect(await installCarriedMap(file({ noMap: true }), ask)).toBeNull();
    expect(lib.importHandmadeMapFiles).not.toHaveBeenCalled();
  });

  it("does nothing when the carried map is not the campaign's", async () => {
    expect(
      await installCarriedMap(file({ carriedId: "elsewhere" }), ask),
    ).toBeNull();
    const generated = file();
    generated.campaign.map = {
      source: { source: "generated", style: "theatre", seed: 1, nodeCount: 4 },
    };
    expect(await installCarriedMap(generated, ask)).toBeNull();
    expect(lib.importHandmadeMapFiles).not.toHaveBeenCalled();
  });

  it("keeps a bundled map or a game's map with the id", async () => {
    for (const source of ["bundled", "game"]) {
      lib.listHandmadeMaps.mockResolvedValue({
        maps: [{ id: "two-shores", source }],
      });
      expect(await installCarriedMap(file(), ask)).toBeNull();
    }
    expect(lib.importHandmadeMapFiles).not.toHaveBeenCalled();
  });

  it("installs a map the player does not have", async () => {
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "imported",
      id: "two-shores",
    });
    expect(await installCarriedMap(file(), ask)).toBeNull();
    expect(lib.importHandmadeMapFiles).toHaveBeenCalledWith(FILES);
    expect(lib.refreshHandmadeMaps).toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks nothing when the installed map is the same map", async () => {
    lib.listHandmadeMaps.mockResolvedValue({
      maps: [{ id: "two-shores", source: "imported" }],
    });
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "exists",
      id: "two-shores",
      title: "Two Shores",
      fingerprint: "aaaa",
    });
    lib.loadHandmadeMap.mockResolvedValue(installedWith("aaaa"));
    expect(await installCarriedMap(file(), ask)).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    expect(lib.importHandmadeMapFiles).toHaveBeenCalledTimes(1);
  });

  it("asks when the installed map differs, and replaces it on yes", async () => {
    lib.importHandmadeMapFiles
      .mockResolvedValueOnce({
        status: "exists",
        id: "two-shores",
        title: "Two Shores",
        fingerprint: "bbbb",
      })
      .mockResolvedValueOnce({ status: "imported", id: "two-shores" });
    lib.loadHandmadeMap.mockResolvedValue(installedWith("aaaa"));
    ask.mockResolvedValue(true);
    expect(await installCarriedMap(file(), ask)).toBeNull();
    expect(ask).toHaveBeenCalledWith("Two Shores");
    expect(lib.importHandmadeMapFiles).toHaveBeenLastCalledWith(FILES, {
      replace: true,
    });
  });

  it("keeps the installed map on no", async () => {
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "exists",
      id: "two-shores",
      title: "Two Shores",
      fingerprint: "bbbb",
    });
    lib.loadHandmadeMap.mockResolvedValue(installedWith("aaaa"));
    ask.mockResolvedValue(false);
    expect(await installCarriedMap(file(), ask)).toBeNull();
    expect(lib.importHandmadeMapFiles).toHaveBeenCalledTimes(1);
  });

  it("asks when the installed map cannot be read", async () => {
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "exists",
      id: "two-shores",
      title: "Two Shores",
      fingerprint: "bbbb",
    });
    lib.loadHandmadeMap.mockResolvedValue({ ok: false, errors: [] });
    ask.mockResolvedValue(false);
    await installCarriedMap(file(), ask);
    expect(ask).toHaveBeenCalled();
  });

  it("says why a map the reader refuses was not installed", async () => {
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "invalid",
      errors: [{ code: "file-missing", message: "picture.png is missing." }],
    });
    const note = await installCarriedMap(file(), ask);
    expect(note).toContain('"Two Shores" was not installed');
    expect(note).toContain("picture.png is missing.");
  });

  it("says why a refused map was not installed", async () => {
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "refused",
      message: 'The map holds "../x.png", which points outside the map folder.',
    });
    const note = await installCarriedMap(file(), ask);
    expect(note).toContain('"Two Shores" was not installed');
    expect(note).toContain("points outside the map folder");
  });

  it("still imports the campaign when the library fails", async () => {
    lib.listHandmadeMaps.mockRejectedValue(new Error("no maps folder"));
    const note = await installCarriedMap(file(), ask);
    expect(note).toContain('"Two Shores" was not installed');
    expect(note).toContain("no maps folder");
  });

  it("reports a map it installed where none was, and not a replaced one", async () => {
    const installed = vi.fn();
    lib.importHandmadeMapFiles.mockResolvedValue({
      status: "imported",
      id: "two-shores",
    });
    await installCarriedMap(file(), ask, installed);
    expect(installed).toHaveBeenCalledWith("two-shores");

    installed.mockClear();
    lib.importHandmadeMapFiles
      .mockResolvedValueOnce({
        status: "exists",
        id: "two-shores",
        title: "Two Shores",
        fingerprint: "bbbb",
      })
      .mockResolvedValueOnce({ status: "imported", id: "two-shores" });
    lib.loadHandmadeMap.mockResolvedValue(installedWith("aaaa"));
    ask.mockResolvedValue(true);
    await installCarriedMap(file(), ask, installed);
    expect(installed).not.toHaveBeenCalled();
  });
});
