// @vitest-environment happy-dom
/**
 * A map's page shows the map's picture while the full minimap renders, before
 * the batch of every installed map's thumbnails has finished (issue #6259). The
 * batch never lands in this test, so the picture the page shows was rendered for
 * this one map.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const MAP = "Some Map 1.0";
const archive = {
  name: MAP,
  path: `/data/${MAP}`,
  kind: "other",
  primary: false,
};

vi.mock("../../profile/profile", async (orig) => ({
  ...(await orig<typeof import("../../profile/profile")>()),
  getProfile: () => ({ version: 1, hide: [] }),
}));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
}));
vi.mock("../config", () => ({
  classifyArchive: () => ({ kind: "other", primary: false }),
  useContentState: () => ({ state: { roots: [{ path: "/data" }] } }),
  useReplayStats: () => ({ records: [], ingesting: false }),
  useScanTargetSelection: () => ({
    selected: { enginePath: "/engine", rootPath: "/data" },
  }),
  useUnitsyncScan: () => ({
    data: {
      games: [],
      maps: [{ name: MAP, archives: [archive], info: {} }],
      errors: [],
    },
    loading: false,
    error: null,
    run: () => {},
  }),
  useUnitsyncArchiveTree: () => ({ tree: null, loading: false }),
  // The batch is still being drawn.
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: true }),
  primeThumbnails: () => new Promise(() => {}),
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => ({
    maps: [{ name: MAP }],
    games: [],
    errors: [],
  }),
  loadUnitsyncMinimap: async () => ({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  }),
  useUnitsyncMapMeta: () => ({ meta: new Map() }),
  // The full minimap is still rendering.
  useUnitsyncMinimap: () => ({ startPositions: [], loading: true }),
  useUnitsyncHeightmap: () => ({}),
  useUnitsyncHeightField: () => ({}),
  useUnitsyncMetalField: () => ({}),
  useUnitsyncMapInfo: () => ({}),
  useUnitsyncMapSkybox: () => ({}),
}));
vi.mock("../../mapconv/pages/components/PlayabilityPanel", () => ({
  PlayabilityPanel: () => null,
}));
vi.mock("../../mapconv/pages/components/MapPreview3D", () => ({
  MapPreview3D: () => null,
}));
vi.mock("../../play/pages/components/MapOverlay", () => ({
  useMapOverlayLayer: () => ({}),
  MapLayerToggle: () => null,
  MapOverlayImage: () => null,
}));
vi.mock("../mapEligibility", () => ({
  useMapEligibility: () => ({
    verdictFor: () => null,
    setPlayerExcluded: () => {},
  }),
}));
vi.mock("../usePlayMap", () => ({ usePlayMap: () => () => {} }));
vi.mock("@/general/features", () => ({ useFeature: () => false }));
vi.mock("../replayUserState", () => ({
  useReplayUserState: () => ({ state: null }),
  refightFilenames: () => new Set(),
}));
vi.mock("./components/MapAggregate", () => ({ MapAggregate: () => null }));

const { default: MapDetailPage } = await import("./MapDetailPage");

afterEach(cleanup);

describe("a map's page before every map's thumbnail has been drawn", () => {
  it("shows the map's own picture while its full minimap renders", async () => {
    render(
      <MemoryRouter
        initialEntries={[`/library/maps/${encodeURIComponent(MAP)}`]}
      >
        <Routes>
          <Route path="/library/maps/:name" element={<MapDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {});
    await act(async () => {});

    const picture = screen.getByAltText(`Minimap of ${MAP}`);
    expect(picture.getAttribute("src")).toBe("data:image/png;base64,own");
  });
});
