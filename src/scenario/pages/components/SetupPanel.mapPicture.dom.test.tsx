// @vitest-environment happy-dom
/**
 * The scenario builder's setup panel hands its map card the chosen map's
 * picture before the batch of every installed map's thumbnails has finished
 * (issue #6259). The batch never lands in this test, so the picture was
 * rendered for the one map.
 *
 * And the roster is told no start position count while that map is still being
 * read (issue #6313).
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const MAP = { name: "Comet Catcher Redux", archives: [], info: {} };

const unitsync = vi.hoisted(() => ({ minimap: {} as object }));

vi.mock("@picoframe/frame", async (original) => ({
  ...(await original<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
}));

vi.mock("@/content/config", () => ({
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => ({ games: [], maps: [MAP], errors: [] }),
  loadUnitsyncMinimap: async () => ({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  }),
  primeThumbnails: () => new Promise(() => {}),
  useUnitsyncGameHeaders: () => ({ headers: [] }),
  useUnitsyncGameInfo: () => ({ info: null }),
  useUnitsyncMapInfo: () => ({ info: null }),
  useUnitsyncMapMeta: () => ({ meta: new Map() }),
  useUnitsyncMinimap: () => unitsync.minimap,
  useUnitsyncScan: () => ({
    data: { games: [], maps: [MAP], errors: [] },
    loading: false,
    error: null,
  }),
  // The batch is still being drawn.
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: true }),
}));
vi.mock("@/content/branding", () => ({ useBrandingEntry: () => undefined }));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogos: () => ({}) }));
vi.mock("@/play/presets", () => ({
  useSkirmishPresets: () => ({ presets: [] }),
}));
vi.mock("@/play/config", async (original) => ({
  ...(await original<typeof import("@/play/config")>()),
  usePreferredTarget: () => ({
    target: { enginePath: "/e", dataDir: "/d" },
    loading: false,
  }),
  useSkirmishAis: () => ({ ais: [] }),
  useLastAi: () => [undefined],
}));
vi.mock("@/play/pages/components/GameSelectCard", () => ({
  GameSelectCard: () => null,
}));
vi.mock("@/play/pages/components/MapCard", () => ({
  MapCard: ({
    map,
    thumbs,
  }: {
    map: { name: string } | null;
    thumbs: Map<string, { url: string }>;
  }) => (
    <div data-testid="map-card">
      {map ? (thumbs.get(map.name)?.url ?? "no picture") : "no map"}
    </div>
  ),
}));
vi.mock("@/play/pages/components/ParticipantsTable", () => ({
  ParticipantsTable: ({ startPosCount }: { startPosCount?: number }) => (
    <div data-testid="start-count">{startPosCount ?? "unknown"}</div>
  ),
}));
vi.mock("@/play/pages/components/GameOptionsPanel", () => ({
  GameOptionsPanel: () => null,
}));
vi.mock("@/startbox/StartPosCard", () => ({ StartPosCard: () => null }));
vi.mock("./MissionHomeActions", () => ({ MissionHomeActions: () => null }));

import { newScenario } from "../../create";
import { SetupPanel } from "./SetupPanel";

afterEach(cleanup);

describe("the scenario builder's setup panel before every map's thumbnail has been drawn", () => {
  it("hands the map card the chosen map's own picture", async () => {
    const scenario = newScenario("Beachhead");
    scenario.setup.mapName = MAP.name;
    render(<SetupPanel scenario={scenario} issues={[]} onChange={() => {}} />);
    await act(async () => {});
    await act(async () => {});

    expect(screen.getByTestId("map-card").textContent).toBe(
      "data:image/png;base64,own",
    );
  });
});

describe("the scenario builder's setup panel counting a map's start positions", () => {
  it.each([
    [
      "while the map is being read",
      { loading: true, startPositions: [] },
      "unknown",
    ],
    [
      "once the map is read",
      {
        loading: false,
        startPositions: [
          { x: 1, z: 2 },
          { x: 3, z: 4 },
        ],
      },
      "2",
    ],
  ])("tells the roster the count %s", async (_when, minimap, expected) => {
    unitsync.minimap = minimap;
    const scenario = newScenario("Beachhead");
    scenario.setup.mapName = MAP.name;
    render(<SetupPanel scenario={scenario} issues={[]} onChange={() => {}} />);
    await act(async () => {});

    expect(screen.getByTestId("start-count").textContent).toBe(expected);
  });
});
