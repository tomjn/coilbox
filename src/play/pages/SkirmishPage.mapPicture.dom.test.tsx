// @vitest-environment happy-dom

/**
 * Singleplayer's map card has its picture before the batch of every installed
 * map's thumbnails has finished (issue #6259). The batch never lands in this
 * test, so any picture the card is handed was rendered for the one map.
 *
 * The page is rendered for real with the stand-ins of `SkirmishPage.dom.test.tsx`.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const MAP = {
  name: "Comet Catcher Redux",
  archives: [{ name: "ccr.sd7", path: "/data/maps/ccr.sd7" }],
  info: {},
};

vi.mock("@picoframe/frame", async (importOriginal) => {
  const react = await import("react");
  return {
    ...(await importOriginal<object>()),
    usePersistentValue: <T,>(_key: string, initial: T) =>
      react.useState<T>(initial),
    useSetting: <T,>(_key: string, initial: T) => react.useState<T>(initial),
  };
});

vi.mock("@/content/config", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUnitsyncScan: () => ({
    data: { games: [], maps: [MAP], errors: [] },
    unvouched: null,
    error: null,
    loading: false,
    cancelled: false,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
  // The batch is still being drawn.
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: true }),
  primeThumbnails: () => new Promise(() => {}),
  currentScan: async () => ({ games: [], maps: [MAP], errors: [] }),
  loadUnitsyncMinimap: async () => ({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  }),
  useUnitsyncMapMeta: () => ({ meta: new Map() }),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncGameInfo: () => ({ info: null, loading: false }),
  useUnitsyncMinimap: () => ({
    url: null,
    startPositions: [],
    loading: false,
    env: undefined,
  }),
  useReplays: () => ({ replays: [], refresh: vi.fn() }),
}));

vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePreferredTarget: () => ({
    targets: [],
    target: {
      enginePath: "/engine",
      dataDir: "/data",
      executable: "/engine/spring",
    },
    loading: false,
    refresh: vi.fn(),
  }),
  useSkirmishAis: () => ({ ais: [], loaded: true }),
}));

vi.mock("@/multiplayer/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMultiplayer: () => ({ connections: new Map(), activeKey: null }),
  useProtocolServers: () => [],
}));

vi.mock("../PlayProvider", () => ({
  usePlay: () => ({ running: false, launch: vi.fn() }),
}));

vi.mock("./components/GameSelectCard", () => ({ GameSelectCard: () => null }));
vi.mock("./components/MapCard", () => ({
  MapCard: ({
    map,
    thumbs,
  }: {
    map: { name: string } | null;
    thumbs: Map<string, { url: string; width?: number }>;
  }) => (
    <div data-testid="map-card">
      {map ? (thumbs.get(map.name)?.url ?? "no picture") : "no map"}
    </div>
  ),
}));
vi.mock("./components/ParticipantsTable", () => ({
  ParticipantsTable: () => null,
}));
vi.mock("../useAiBonusSuggestions", () => ({
  useAiBonusSuggestions: () => ({ rows: {}, all: null }),
}));
vi.mock("./components/GameOptionsPanel", () => ({
  GameOptionsPanel: () => null,
}));
vi.mock("./components/PresetsDrawer", () => ({ PresetsDrawer: () => null }));
vi.mock("./components/DebriefDrawer", () => ({ DebriefDrawer: () => null }));

import SkirmishPage from "./SkirmishPage";

afterEach(cleanup);

describe("SkirmishPage before every map's thumbnail has been drawn", () => {
  it("hands the map card the selected map's own picture", async () => {
    render(
      <MemoryRouter>
        <SkirmishPage />
      </MemoryRouter>,
    );
    await act(async () => {});
    await act(async () => {});

    expect(screen.getByTestId("map-card").textContent).toBe(
      "data:image/png;base64,own",
    );
  });
});
