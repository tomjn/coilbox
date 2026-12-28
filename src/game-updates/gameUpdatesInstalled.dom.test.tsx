// @vitest-environment happy-dom
/**
 * The update check reads the library's disk listing. A listing that has not
 * landed looks like no games at all, so it must not report an update.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const library = vi.hoisted(() => ({
  filesRead: false,
  games: new Set<string>(),
}));
const notify = vi.hoisted(() => vi.fn(async () => {}));
/** The latest release is `v<number>`, with the archive `Game-<number>.sdz`. */
const latest = vi.hoisted(() => ({ number: 2, downloadFails: false }));

vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("../content/config", () => ({
  primeScan: vi.fn(),
  useScanTargetSelection: () => ({ selected: null }),
}));
vi.mock("../content/useUpdates", () => ({
  useUpdates: () => ({
    library: {
      installedFiles: { games: library.games, maps: new Set() },
      filesRead: library.filesRead,
      // The archive an install fetched is on disk by now.
      refresh: async () => {
        library.games = new Set([`game-${latest.number}.sdz`]);
      },
    },
    games: [],
    engine: undefined,
    count: 0,
  }),
}));
vi.mock("../downloads/config", () => ({ useWriteRootPath: () => "/w" }));
vi.mock("../downloads/DownloadQueueProvider", () => ({
  useDownloadQueue: () => ({
    enqueue: () => "1",
    waitFor: async () => ({ status: latest.downloadFails ? "error" : "done" }),
    items: [],
  }),
}));
vi.mock("../notify/notify", () => ({ notify }));
vi.mock("../profile/profile", () => ({
  getProfile: () => ({ release: { repo: "owner/game" } }),
  getProfileRoot: () => "",
}));
vi.mock("./bindings", () => ({
  dlGithubLatestRelease: async () => ({
    tag: `v${latest.number}`,
    name: `v${latest.number}`,
    body: "",
    assets: [
      { name: `Game-${latest.number}.sdz`, url: "https://example.test/g" },
    ],
  }),
}));

const { GameUpdatesProvider, useGameUpdates } = await import(
  "./GameUpdatesProvider"
);

const wrapper = ({ children }: { children: ReactNode }) => (
  <GameUpdatesProvider>{children}</GameUpdatesProvider>
);

beforeEach(() => {
  latest.number = 2;
  latest.downloadFails = false;
});

afterEach(() => {
  cleanup();
  notify.mockClear();
});

describe("the game update check", () => {
  it("reports nothing before the disk listing lands", async () => {
    library.filesRead = false;
    library.games = new Set();
    const { result } = renderHook(() => useGameUpdates(), { wrapper });
    await waitFor(() => expect(result.current.release).not.toBeNull());
    expect(result.current.updateAvailable).toBe(false);
    // Nor that the game is current, which the listing cannot yet say either.
    expect(result.current.upToDate).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("reports an update the listing does not have", async () => {
    library.filesRead = true;
    library.games = new Set(["game-1.sdz"]);
    const { result } = renderHook(() => useGameUpdates(), { wrapper });
    await waitFor(() => expect(result.current.updateAvailable).toBe(true));
  });

  it("reports nothing once the listing has the release", async () => {
    library.filesRead = true;
    library.games = new Set(["game-2.sdz"]);
    const { result } = renderHook(() => useGameUpdates(), { wrapper });
    await waitFor(() => expect(result.current.release).not.toBeNull());
    expect(result.current.updateAvailable).toBe(false);
    expect(result.current.upToDate).toBe(true);
  });
});

describe("installing a game update", () => {
  /** The hook with v2 on offer, after pressing install. */
  async function installV2() {
    library.filesRead = true;
    library.games = new Set(["game-1.sdz"]);
    const { result } = renderHook(() => useGameUpdates(), { wrapper });
    await waitFor(() => expect(result.current.updateAvailable).toBe(true));
    await act(() => result.current.install());
    return result;
  }

  it("stays installed when a check finds the same release", async () => {
    const result = await installV2();
    expect(result.current.installed).toBe(true);
    expect(result.current.updateAvailable).toBe(false);

    await act(() => result.current.runCheck());
    expect(result.current.installed).toBe(true);
  });

  it("offers a newer release published since, and installs it", async () => {
    const result = await installV2();

    latest.number = 3;
    await act(() => result.current.runCheck());
    expect(result.current.release?.tag).toBe("v3");
    expect(result.current.installed).toBe(false);
    expect(result.current.updateAvailable).toBe(true);

    await act(() => result.current.install());
    expect(result.current.installed).toBe(true);
    expect(result.current.updateAvailable).toBe(false);
  });

  it("is not installed when the download failed", async () => {
    latest.downloadFails = true;
    const result = await installV2();
    expect(result.current.installed).toBe(false);
    expect(result.current.installError).not.toBeNull();
    expect(result.current.updateAvailable).toBe(true);
  });
});
