// @vitest-environment happy-dom
/**
 * The battle room's map card has its picture before the batch of every
 * installed map's thumbnails has finished (issue #6259). The batch never lands
 * in this test, so the picture the card is handed was rendered for the one map.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapItem } from "@/content/bindings";
import type { Battle } from "../bindings";
import { BattleMapCard } from "./BattleMapCard";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }),
}));
vi.mock("@/content/config", () => ({
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => ({
    maps: [{ name: "Jade Empress 1.41" }],
    games: [],
    errors: [],
  }),
  loadUnitsyncMinimap: async () => ({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  }),
  primeThumbnails: () => new Promise(() => {}),
  useUnitsyncMapMeta: () => ({ meta: new Map() }),
  useUnitsyncMinimap: () => ({
    url: null,
    startPositions: [],
    loading: true,
    env: {},
  }),
  // The batch is still being drawn.
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: true }),
}));
vi.mock("@/hub/assets/useMapPicture", () => ({
  useMapPictureLadder: () => null,
}));
vi.mock("@/hub/maps/useMapFacts", () => ({ useMapFacts: () => null }));
vi.mock("@/startbox/useZerokStartBoxes", () => ({
  useZerokStartBoxes: () => ({ config: null, loading: false }),
}));
vi.mock("./useMapChangeQueue", () => ({
  useMapChangeQueue: () => ({ pendingMap: null, requestMapChange: vi.fn() }),
}));
vi.mock("@/play/pages/components/MapOverlay", () => ({
  MapLayerToggle: () => null,
  MapOverlayImage: () => null,
  useMapOverlayLayer: () => ({
    layer: "none",
    setLayer: vi.fn(),
    overlayUrl: null,
  }),
}));
vi.mock("@/play/pages/components/MapCard", () => ({
  MapCard: ({
    map,
    thumbs,
  }: {
    map: { name: string };
    thumbs: Map<string, { url: string }>;
  }) => (
    <div data-testid="map">{thumbs.get(map.name)?.url ?? "no picture"}</div>
  ),
}));

afterEach(cleanup);

const MAP: MapItem = {
  name: "Jade Empress 1.41",
  archives: [],
  info: {},
};

describe("the battle room's map card before every map's thumbnail has been drawn", () => {
  it("hands the map card the room's map's own picture", async () => {
    render(
      <BattleMapCard
        serverKey={null}
        battle={
          {
            id: 1,
            map: MAP.name,
            scriptTags: {},
            startRects: {},
          } as unknown as Battle
        }
        rows={[]}
        enginePath="/engine"
        dataDir="/data"
        game={undefined}
        maps={[MAP]}
        mapsLoading={false}
        localMap={MAP}
        mapMissing={false}
        startPosType={2}
        canChangeMap={false}
        canEditBoxes={false}
        activeAlly={0}
        onSetBox={vi.fn()}
        onClearBox={vi.fn()}
        onSuggestMap={vi.fn()}
        onChangeMap={vi.fn()}
        onRescan={vi.fn()}
      />,
    );
    await act(async () => {});
    await act(async () => {});

    expect(screen.getByTestId("map").textContent).toBe(
      "data:image/png;base64,own",
    );
  });
});
