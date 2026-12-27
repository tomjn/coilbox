// @vitest-environment happy-dom

/**
 * The "Host on LAN" form's Map button shows the chosen map's picture before the
 * batch of every installed map's thumbnails has finished (issue #6259). The
 * batch never lands in this test, so the picture was rendered for the one map.
 * `useHostContent` is stood in as in `hostRoomMapPicker.dom.test.tsx`.
 */

import { DrawerProvider, PersistentStoreProvider } from "@picoframe/frame";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostRoomForm, type StartRoomArgs } from "./HostRoomForm";

vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({ value }: { value: string }) => <span>{value}</span>,
}));
vi.mock("./ReachablePorts", () => ({ OpenPortsToggle: () => null }));

const MAP = "Comet Catcher Redux";

vi.mock("@/content/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/content/config")>()),
  // The batch is still being drawn.
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: true }),
  primeThumbnails: () => new Promise(() => {}),
  currentScan: async () => ({ maps: [{ name: MAP }], games: [], errors: [] }),
  loadUnitsyncMinimap: async () => ({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  }),
}));
vi.mock("../multiplayer/battles/useHostContent", () => ({
  useHostContent: () => ({
    target: {
      engineVersion: "105.1.1",
      syncVersion: "105.1.1",
      enginePath: "/e",
      dataDir: "/d",
    },
    games: [{ name: "Balanced Annihilation" }],
    maps: [{ name: MAP, archives: [], info: {} }],
    scanning: false,
    noEngine: false,
    gameName: "Balanced Annihilation",
    setGameName: vi.fn(),
    mapName: MAP,
    setMapName: vi.fn(),
    gameInfo: { status: "ready", info: undefined },
    mapInfo: { status: "ready", info: undefined },
    modhash: 1,
    maphash: 2,
    checksumsReady: true,
    gameFailed: false,
    mapFailed: false,
    ready: true,
  }),
  hashFailureMessage: () => "",
}));

afterEach(cleanup);

describe("the LAN room form before every map's thumbnail has been drawn", () => {
  it("shows the chosen map's own picture on the Map button", async () => {
    render(
      <PersistentStoreProvider>
        <DrawerProvider>
          <HostRoomForm
            blocked={null}
            defaultName="alice"
            onStart={vi.fn<
              (args: StartRoomArgs) => Promise<string | undefined>
            >(async () => undefined)}
          />
        </DrawerProvider>
      </PersistentStoreProvider>,
    );
    await act(async () => {});
    await act(async () => {});

    const button = screen.getByRole("button", { name: MAP });
    expect(button.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,own",
    );
  });
});
