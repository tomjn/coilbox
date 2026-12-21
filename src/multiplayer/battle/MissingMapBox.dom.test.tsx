// @vitest-environment happy-dom

/**
 * The missing-map box has to tell a download that worked from one that has not
 * happened. A player whose map landed in a folder the engine was not reading
 * was offered the same download again, with a "Download complete" toast still
 * on screen. It also looks again before fetching on join, so a map already on
 * disk is not downloaded a second time.
 *
 * A DOM environment is opened for this file alone, by the docblock at the top.
 */

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadQueueProvider } from "@/downloads/DownloadQueueProvider";
import { MissingMapBox } from "./MissingMapBox";

const downloadMapAnySource = vi.hoisted(() => vi.fn());
const autoDownload = vi.hoisted(() => ({ enabled: false }));
const mapService = vi.hoisted(() => ({
  urls: {} as Record<string, string | null>,
}));

vi.mock("@/downloads/bindings", () => ({
  dlCancel: vi.fn(async () => ({})),
  dlDownload: vi.fn(),
  dlDownloadEngineRecoil: vi.fn(),
  dlDownloadEngineSpring: vi.fn(),
  dlDownloadFile: vi.fn(),
  dlDownloadMap: vi.fn(),
}));
vi.mock("@/downloads/downloadGame", () => ({ downloadGameAnySource: vi.fn() }));
vi.mock("@/downloads/downloadMap", () => ({ downloadMapAnySource }));
vi.mock("@/content/bindings", () => ({
  contentRescan: vi.fn(async () => {}),
}));
vi.mock("@/content/config", () => ({
  forgetScans: vi.fn(),
  invalidateScans: vi.fn(),
  rescanMounted: vi.fn(),
}));
vi.mock("@/content/rapidPoolWarm", () => ({
  warmAllRoots: vi.fn(async () => {}),
}));
vi.mock("@/lobby-servers/mapService", () => ({
  useMapServiceUrl: (key: string | null) =>
    key == null ? null : (mapService.urls[key] ?? null),
}));
vi.mock("@/downloads/config", () => ({ useWriteRootPath: () => "/content" }));
vi.mock("@/hub/assets/useMapPicture", () => ({
  useMapPictureRung: () => ({
    picture: { from: "placeholder" },
    onError: vi.fn(),
  }),
}));

vi.mock("@picoframe/frame", () => ({
  Button: ({
    children,
    ...props
  }: { children?: ReactNode } & Record<string, unknown>) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
  useSetting: () => [autoDownload.enabled, vi.fn()],
}));

beforeEach(() => {
  (
    globalThis as unknown as { window: Record<string, unknown> }
  ).window.__TAURI_INTERNALS__ = { transformCallback: (cb: unknown) => cb };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  autoDownload.enabled = false;
  mapService.urls = {};
});

const stillMissing = async () => ({ game: false, map: false });

describe("the missing-map box", () => {
  it("says so when the download worked and the map is still missing", async () => {
    downloadMapAnySource.mockResolvedValueOnce("mirror");
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          serverKey={null}
          battleId={1}
          mapName="Altair_Crossing_V4.1"
          onRescan={stillMissing}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });

    await waitFor(() =>
      expect(screen.getByText(/Downloaded to \/content/)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    expect(screen.getByRole("button", { name: "Download again" })).toBeTruthy();
  });

  it("shows a bar before the first progress event", async () => {
    downloadMapAnySource.mockReturnValueOnce(new Promise(() => {}));
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          serverKey={null}
          battleId={2}
          mapName="Altair_Crossing_V4.1"
          onRescan={stillMissing}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });

    await waitFor(() => expect(screen.getByText("Starting…")).toBeTruthy());
  });

  it("rescans before downloading on join, and skips a map already on disk", async () => {
    autoDownload.enabled = true;
    const onRescan = vi.fn(async () => ({ game: false, map: true }));
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          serverKey={null}
          battleId={3}
          mapName="Altair_Crossing_V4.1"
          onRescan={onRescan}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    await waitFor(() => expect(onRescan).toHaveBeenCalledTimes(1));
    expect(downloadMapAnySource).not.toHaveBeenCalled();
  });

  it("does not download on join when the rescan did not answer, and says why", async () => {
    autoDownload.enabled = true;
    const onRescan = vi.fn(async () => ({
      game: false,
      map: false,
      failure: "The rescan could not read what is installed.",
    }));
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          serverKey={null}
          battleId={4}
          mapName="Altair_Crossing_V4.1"
          onRescan={onRescan}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    await waitFor(() => expect(onRescan).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText(/could not read what is installed/)).toBeTruthy(),
    );
    expect(downloadMapAnySource).not.toHaveBeenCalled();
  });

  it("hands the signed in server's map service to the download", async () => {
    mapService.urls = { "tom@eclipse.test:8200": "http://eclipse.test/find" };
    downloadMapAnySource.mockResolvedValueOnce("map service");
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          battleId={5}
          serverKey="tom@eclipse.test:8200"
          mapName="Eclipse_G3_0bc8"
          onRescan={stillMissing}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });

    await waitFor(() => expect(downloadMapAnySource).toHaveBeenCalled());
    expect(downloadMapAnySource).toHaveBeenCalledWith(
      expect.objectContaining({
        mapName: "Eclipse_G3_0bc8",
        mapServiceUrl: "http://eclipse.test/find",
      }),
    );
  });

  it("says the server is making the map while the download waits for it, and stops saying so after", async () => {
    mapService.urls = { "tom@eclipse.test:8200": "http://eclipse.test/find" };
    let finish: (value: string) => void = () => {};
    downloadMapAnySource.mockImplementationOnce(
      (opts: { onWait?: (waiting: boolean) => void }) =>
        new Promise<string>((resolve) => {
          opts.onWait?.(true);
          finish = (value) => {
            opts.onWait?.(false);
            resolve(value);
          };
        }),
    );
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          battleId={7}
          serverKey="tom@eclipse.test:8200"
          mapName="Eclipse_G3_0bc8"
          onRescan={stillMissing}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });

    await waitFor(() =>
      expect(screen.getByText("The server is making this map.")).toBeTruthy(),
    );
    expect(screen.queryByText(/Download failed|No source/)).toBeNull();

    act(() => finish("map service"));

    await waitFor(() =>
      expect(screen.queryByText("The server is making this map.")).toBeNull(),
    );
  });

  it("does not say the server is making a map it is not waiting for", async () => {
    downloadMapAnySource.mockReturnValueOnce(new Promise(() => {}));
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          battleId={8}
          serverKey={null}
          mapName="Altair_Crossing_V4.1"
          onRescan={stillMissing}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });

    await waitFor(() => expect(screen.getByText("Starting…")).toBeTruthy());
    expect(screen.queryByText("The server is making this map.")).toBeNull();
  });

  it("names no map service for a room on a server that has none", async () => {
    mapService.urls = { "tom@other.test:8200": null };
    downloadMapAnySource.mockResolvedValueOnce("mirror");
    render(
      <DownloadQueueProvider>
        <MissingMapBox
          battleId={6}
          serverKey="tom@other.test:8200"
          mapName="Altair_Crossing_V4.1"
          onRescan={stillMissing}
          picture={[]}
        />
      </DownloadQueueProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Download" }).click();
    });

    await waitFor(() => expect(downloadMapAnySource).toHaveBeenCalled());
    expect(downloadMapAnySource.mock.calls[0][0]).not.toHaveProperty(
      "mapServiceUrl",
    );
  });
});
