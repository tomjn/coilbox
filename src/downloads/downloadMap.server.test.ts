import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  dlDownloadFileRaw,
  dlDownloadMapRaw,
  dlEvolutionRtsMaps,
  dlHakoraMaps,
  dlSpringfilesList,
  knownMap,
  notify,
} = vi.hoisted(() => ({
  dlDownloadFileRaw: vi.fn(),
  dlDownloadMapRaw: vi.fn(),
  dlEvolutionRtsMaps: vi.fn(),
  dlHakoraMaps: vi.fn(),
  dlSpringfilesList: vi.fn(),
  knownMap: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("./bindings", () => ({
  dlDownloadFileRaw,
  dlDownloadMapRaw,
  dlEvolutionRtsMaps,
  dlHakoraMaps,
  dlSpringfilesList,
}));
vi.mock("../hub/maps/knownMaps", () => ({ knownMap }));
vi.mock("../notify/notify", () => ({ notify }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (sample: unknown) => void = () => {};
  },
}));

import { downloadMapAnySource } from "./downloadMap";
import { setHubMapBase } from "./hubMapBase";
import { invalidateMirrorIndexes } from "./mirrorIndex";
import { SourceWalkError } from "./sourceWalk";

const MAP = "Eclipse_G3_0bc8f02daf0e22b4fdcae8af";
const SERVICE = "http://eclipse.example:8090/find";

const run = (extra: object = {}) => {
  const onAttempt = vi.fn();
  const onSource = vi.fn();
  const result = downloadMapAnySource({
    mapName: MAP,
    writePath: "/data",
    onProgress: () => {},
    onAttempt,
    onSource,
    ...extra,
  });
  return { result, onAttempt, onSource };
};

/**
 * The sources the walk began, in order. A step that names its own history
 * source, as rapid does, reports twice, so a repeat is collapsed.
 */
const began = (onSource: ReturnType<typeof vi.fn>) =>
  onSource.mock.calls
    .map((c) => c[0].source as string)
    .filter((source, i, all) => source !== all[i - 1]);

beforeEach(() => {
  invalidateMirrorIndexes();
  vi.clearAllMocks();
  setHubMapBase(null);
  knownMap.mockResolvedValue(null);
  dlSpringfilesList.mockResolvedValue({ results: [] });
  dlHakoraMaps.mockResolvedValue({ maps: [] });
  dlEvolutionRtsMaps.mockResolvedValue({ maps: [] });
  dlDownloadMapRaw.mockResolvedValue({ message: "ok", springName: MAP });
});

describe("downloadMapAnySource, the server's map service (issue #6339)", () => {
  it("gives the service to pr-downloader as its search, after every mirror and before rapid", async () => {
    dlDownloadMapRaw.mockRejectedValueOnce(new Error("not found"));
    dlDownloadMapRaw.mockResolvedValueOnce({ message: "ok" });

    const { result, onSource } = run({ mapServiceUrl: SERVICE });

    await expect(result).resolves.toBe("springfiles (pr-downloader)");
    expect(began(onSource)).toEqual([
      "evolutionrts",
      "springfiles",
      "hakora",
      "server",
      "rapid",
      "springfiles",
    ]);
    expect(dlDownloadMapRaw).toHaveBeenCalledTimes(2);
    expect(dlDownloadMapRaw.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        springName: MAP,
        searchUrl: SERVICE,
        writePath: "/data",
      }),
    );
    expect(dlDownloadMapRaw.mock.calls[1][0].searchUrl).toBeUndefined();
  });

  it("stops at the service when it has the map, and records it as the server", async () => {
    const { result, onAttempt } = run({ mapServiceUrl: SERVICE });

    await expect(result).resolves.toBe("map service: eclipse.example:8090");
    expect(dlDownloadMapRaw).toHaveBeenCalledTimes(1);
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(onAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "server",
        outcome: "ok",
        mirror: "eclipse.example:8090",
        reference: MAP,
      }),
    );
  });

  it("does not ask the service when a mirror had the map", async () => {
    dlSpringfilesList.mockResolvedValue({
      results: [
        {
          springname: MAP,
          name: MAP,
          filename: "m.sdz",
          category: "map",
          size: 1,
          mirrors: ["https://springfiles.example/m.sdz"],
          mapimages: [],
          metadata: { author: "", width: 0, height: 0 },
        },
      ],
    });
    dlDownloadFileRaw.mockResolvedValue({ message: "ok", path: "" });

    await expect(run({ mapServiceUrl: SERVICE }).result).resolves.toBe(
      "springfiles mirror",
    );
    expect(dlDownloadMapRaw).not.toHaveBeenCalled();
  });

  it("asks the service with no write root, as rapid is", async () => {
    const { result, onSource } = run({
      mapServiceUrl: SERVICE,
      writePath: undefined,
    });

    await result;

    expect(began(onSource)).toEqual(["server"]);
    expect(dlDownloadMapRaw.mock.calls[0][0].searchUrl).toBe(SERVICE);
  });

  it("goes straight to rapid, with no search override, when the download names no service", async () => {
    const { result, onSource } = run();

    await expect(result).resolves.toBe("springfiles (pr-downloader)");
    expect(began(onSource)).toEqual([
      "evolutionrts",
      "springfiles",
      "hakora",
      "rapid",
      "springfiles",
    ]);
    expect(dlDownloadMapRaw).toHaveBeenCalledTimes(1);
    expect(dlDownloadMapRaw.mock.calls[0][0].searchUrl).toBeUndefined();
  });

  it("ignores a service address that is not an http or https URL", async () => {
    const { result } = run({ mapServiceUrl: "ftp://eclipse.example/find" });

    await result;

    expect(dlDownloadMapRaw.mock.calls[0][0].searchUrl).toBeUndefined();
  });

  it("names the service in the error when it and every other source fail", async () => {
    dlDownloadMapRaw.mockRejectedValue(new Error("no such map"));

    const error = await run({ mapServiceUrl: SERVICE }).result.catch((e) => e);

    expect(error).toBeInstanceOf(SourceWalkError);
    expect(error.message).toContain("map service (eclipse.example:8090)");
  });

  it("offers rapid after a cancel on the service", async () => {
    dlDownloadMapRaw.mockRejectedValueOnce(new Error("download cancelled"));

    const error = await run({ mapServiceUrl: SERVICE }).result.catch((e) => e);

    expect(error.next).toEqual({ source: "rapid", mirror: null });
  });

  it("starts a retry at the service, skipping the mirrors", async () => {
    const { result, onSource } = run({
      mapServiceUrl: SERVICE,
      startAt: { source: "server", mirror: "eclipse.example:8090" },
    });

    await result;

    expect(began(onSource)).toEqual(["server"]);
  });
});
