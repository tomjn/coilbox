// @vitest-environment happy-dom

/**
 * The resolve drawer's failure message has to survive the download queue
 * pruning the row it came from, the same guarantee `useQueuedDownload` already
 * gives `MissingMapBox` (issue #1860). `errorFor` read the queue item's `error`
 * directly instead of going through `failureFor`, so a few seconds after a
 * failed download the row was gone and the drawer stopped saying why (issue
 * #2504).
 *
 * A DOM environment is opened for this file alone, by the docblock at the top.
 */

import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dlDownloadEngineHub,
  dlDownloadEngineRecoil,
  dlRecoilEngines,
} from "../downloads/bindings";
import {
  DownloadQueueProvider,
  useDownloadQueue,
} from "../downloads/DownloadQueueProvider";
import {
  invalidateEngineLists,
  loadRecoilEngines,
  loadSpringfilesEngines,
} from "../downloads/engineLists";
import { fetchHubEngines } from "../downloads/hubEngines";
import {
  engineVersionRequirement,
  exactGameRequirement,
  exactMapRequirement,
} from "./resolveContent";
import { useResolveContent } from "./useResolveContent";

const downloadGameAnySource = vi.hoisted(() => vi.fn());
const downloadMapAnySource = vi.hoisted(() => vi.fn());
const scanRun = vi.hoisted(() => vi.fn());
const { installEngine } = vi.hoisted(() => ({
  installEngine: vi.fn(async (download: () => Promise<unknown>) => {
    await download();
  }),
}));

vi.mock("../downloads/bindings", () => ({
  dlCancel: vi.fn(async () => ({})),
  dlDownload: vi.fn(),
  dlDownloadEngineHub: vi.fn(),
  dlDownloadEngineRecoil: vi.fn(),
  dlDownloadEngineSpring: vi.fn(),
  dlHubEnginePlatform: vi.fn(async () => ({ platform: "arm64-macos" })),
  dlDownloadFile: vi.fn(),
  dlDownloadMap: vi.fn(),
  dlRecoilEngines: vi.fn(async () => ({ releases: [] })),
  dlSpringfilesEngines: vi.fn(async () => ({ engines: [] })),
}));
vi.mock("../downloads/hubEngines", async (original) => ({
  ...(await original<typeof import("../downloads/hubEngines")>()),
  fetchHubEngines: vi.fn(async () => []),
}));
const hub = vi.hoisted(() => ({ on: true }));
vi.mock("../hub/config", () => ({
  useHubUrl: () => "https://hub.example",
  useTrustedHubUrl: () => (hub.on ? "https://hub.example" : null),
}));
vi.mock("../downloads/downloadGame", () => ({ downloadGameAnySource }));
vi.mock("../downloads/downloadMap", () => ({ downloadMapAnySource }));
vi.mock("../downloads/warmEngineCache", () => ({ installEngine }));
vi.mock("../downloads/config", () => ({
  // Games and maps each have a folder of their own here, so a download sent to
  // the wrong one shows up as the wrong path.
  useWriteRoot: (kind?: "games" | "maps") => ({
    path: kind ? `/content-${kind}` : "/content",
    loading: false,
  }),
}));

vi.mock("./config", () => ({
  useContentTargets: () => ({
    targets: [],
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useUnitsyncScan: () => ({
    data: null,
    loading: false,
    error: null,
    cancelled: false,
    run: scanRun,
  }),
  forgetScans: vi.fn(),
  invalidateScans: vi.fn(),
  rescanMounted: vi.fn(),
}));
vi.mock("./rapidPoolWarm", () => ({ warmAllRoots: vi.fn(async () => {}) }));

const wrapper = ({ children }: { children: ReactNode }) => (
  <DownloadQueueProvider>{children}</DownloadQueueProvider>
);

beforeEach(() => {
  (
    globalThis as unknown as { window: Record<string, unknown> }
  ).window.__TAURI_INTERNALS__ = { transformCallback: (cb: unknown) => cb };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("useResolveContent's errorFor", () => {
  const requirement = exactGameRequirement("Beyond All Reason");

  it("says why the download failed", async () => {
    downloadGameAnySource.mockRejectedValueOnce(new Error("no mirror had it"));
    const { result } = renderHook(
      () => useResolveContent([requirement], undefined, false),
      { wrapper },
    );

    act(() => {
      result.current.download(requirement);
    });

    await waitFor(() =>
      expect(result.current.errorFor(requirement)).toBe("no mirror had it"),
    );
  });

  it("keeps saying why once the queue has pruned the row", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      downloadGameAnySource.mockRejectedValueOnce(
        new Error("no mirror had it"),
      );
      const { result } = renderHook(
        () => ({
          resolve: useResolveContent([requirement], undefined, false),
          queue: useDownloadQueue(),
        }),
        { wrapper },
      );

      act(() => {
        result.current.resolve.download(requirement);
      });

      await waitFor(() =>
        expect(result.current.resolve.errorFor(requirement)).toBe(
          "no mirror had it",
        ),
      );

      // Comfortably past the queue's four second prune.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(result.current.queue.items).toHaveLength(0);
      expect(result.current.resolve.errorFor(requirement)).toBe(
        "no mirror had it",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useResolveContent's download folder", () => {
  it("sends a game and a map each to the folder chosen for its kind", async () => {
    const game = exactGameRequirement("Beyond All Reason");
    const map = exactMapRequirement("Red Comet");
    const { result } = renderHook(
      () => useResolveContent([game, map], undefined, false),
      { wrapper },
    );

    act(() => {
      result.current.download(game);
      result.current.download(map);
    });

    await waitFor(() => expect(downloadMapAnySource).toHaveBeenCalled());
    expect(downloadGameAnySource).toHaveBeenCalledWith(
      expect.objectContaining({ writePath: "/content-games" }),
    );
    expect(downloadMapAnySource).toHaveBeenCalledWith(
      expect.objectContaining({ writePath: "/content-maps" }),
    );
  });
});

describe("useResolveContent after a download", () => {
  const requirement = exactGameRequirement("Beyond All Reason");

  it("asks for the shared rescan and forces no scan of its own", async () => {
    const { forgetScans, rescanMounted } = await import("./config");
    downloadGameAnySource.mockResolvedValueOnce(undefined);
    const { result } = renderHook(
      () => ({
        first: useResolveContent([requirement], undefined, false),
        second: useResolveContent([requirement], undefined, false),
      }),
      { wrapper },
    );

    act(() => {
      result.current.first.download(requirement);
    });

    // Once from each consumer and once from the queue. They are one scan,
    // which `scanRefresh.dom.test.tsx` counts against the real scan cache.
    await waitFor(() => expect(rescanMounted).toHaveBeenCalledTimes(3));
    expect(forgetScans).toHaveBeenCalledTimes(1);
    expect(scanRun).not.toHaveBeenCalled();
  });
});

describe("useResolveContent's engine lookup", () => {
  const engine = engineVersionRequirement("2026.1");

  it("refetches once for a missing version and not on re-render", async () => {
    invalidateEngineLists();
    vi.mocked(dlRecoilEngines).mockResolvedValue({
      releases: [],
      platform: "linux",
    } as never);
    // Held before the hook asks, as when the app has been open a while.
    await loadRecoilEngines();
    await loadSpringfilesEngines();
    vi.mocked(dlRecoilEngines).mockClear();
    const { result, rerender } = renderHook(
      () => useResolveContent([engine], undefined, false),
      { wrapper },
    );
    // One refetch for the miss.
    await waitFor(() => expect(dlRecoilEngines).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.canDownload(engine)).toBe(false));
    rerender();
    rerender();
    await act(async () => {});
    expect(dlRecoilEngines).toHaveBeenCalledTimes(1);
  });
});

describe("useResolveContent's hub engine fallback", () => {
  const engine = engineVersionRequirement("2026.07.04");
  const hubBuild = {
    version: "2026.07.04",
    platform: "arm64-macos",
    filename: "recoil_2026.07.04_arm64-macos.7z",
    size: 1234,
    sha256: "a".repeat(64),
    note: "",
    listedAt: "2026-12-01T10:00:00Z",
    pageUrl: "",
    sources: ["https://m1.example/engines/recoil_2026.07.04_arm64-macos.7z"],
  };

  beforeEach(() => {
    invalidateEngineLists();
    hub.on = true;
    vi.mocked(dlRecoilEngines).mockResolvedValue({
      releases: [],
      platform: "arm64-macos",
    } as never);
    vi.mocked(fetchHubEngines).mockResolvedValue([
      hubBuild,
      { ...hubBuild, version: "2026.07.05", sources: [] },
    ]);
  });

  it("installs the hub's build when neither list has the version", async () => {
    const { result } = renderHook(
      () => useResolveContent([engine], undefined, false),
      { wrapper },
    );
    await waitFor(() => expect(result.current.canDownload(engine)).toBe(true));

    act(() => {
      result.current.download(engine);
    });

    await waitFor(() =>
      expect(dlDownloadEngineHub).toHaveBeenCalledWith(
        expect.objectContaining({
          version: "2026.07.04",
          sources: hubBuild.sources,
          sha256: hubBuild.sha256,
          listedAt: hubBuild.listedAt,
          writePath: "/content",
        }),
      ),
    );
  });

  it("prefers an official release and does not ask the hub", async () => {
    vi.mocked(dlRecoilEngines).mockResolvedValue({
      releases: [
        { version: "2026.07.04", assetUrl: "https://gh.example/e.7z" },
      ],
      platform: "arm64-macos",
    } as never);
    const { result } = renderHook(
      () => useResolveContent([engine], undefined, false),
      { wrapper },
    );
    await waitFor(() => expect(result.current.canDownload(engine)).toBe(true));

    act(() => {
      result.current.download(engine);
    });

    await waitFor(() => expect(dlDownloadEngineRecoil).toHaveBeenCalled());
    expect(dlDownloadEngineHub).not.toHaveBeenCalled();
    expect(fetchHubEngines).not.toHaveBeenCalled();
  });

  it("offers nothing for a build no mirror holds", async () => {
    const other = engineVersionRequirement("2026.07.05");
    const { result } = renderHook(
      () => useResolveContent([other], undefined, false),
      { wrapper },
    );
    await waitFor(() => expect(fetchHubEngines).toHaveBeenCalled());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.canDownload(other)).toBe(false);
  });

  it("does not ask the hub when the distribution turned it off", async () => {
    hub.on = false;
    const { result } = renderHook(
      () => useResolveContent([engine], undefined, false),
      { wrapper },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.canDownload(engine)).toBe(false);
    expect(fetchHubEngines).not.toHaveBeenCalled();
  });
});
