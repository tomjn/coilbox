// @vitest-environment happy-dom
/** A map that would not read says why, as the scenario editor does. */
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

const REASON = "Tumult.sd7: damaged archive";

vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({
    data: { games: [], maps: [{ name: "Tumult" }] },
    loading: false,
  }),
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: false }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/e", dataDir: "/d" },
    loading: false,
  }),
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("@/campaign/pages/components/useMissionMapAssets", () => ({
  useMissionMapAssets: () => ({
    enginePath: "/e",
    dataDir: "/d",
    loading: false,
    error: REASON,
  }),
}));
vi.mock("./useScenarioUnits", () => ({
  useScenarioUnits: () => ({
    placements: [],
    ground: null,
    groundAt: () => 0,
    settled: false,
    heightsUnread: false,
  }),
}));
vi.mock("./useLayoutPreview", () => ({
  useLayoutPreview: () => ({ count: null, dragging: false }),
}));
vi.mock("./useScenarioFootprints", () => ({ useScenarioFootprints: () => {} }));
vi.mock("./useMapEditing", () => ({ useMapEditing: () => {} }));
vi.mock("./PlacementSurface", () => ({
  PlacementSurface: ({ stand }: { stand?: ReactNode }) => <div>{stand}</div>,
  SurfaceMessage: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("./LayoutControls", () => ({
  LayoutNotes: () => null,
  UncheckedNote: () => null,
  WaterlessNote: () => null,
}));

import { BlueprintOnMap } from "./BlueprintOnMap";

afterEach(cleanup);

it("shows the engine's reason under the map that could not be read", () => {
  render(
    <MemoryRouter>
      <BlueprintOnMap
        blueprint={{ buildings: [], designedFor: "Tumult" } as never}
        gameName="Some Game"
      />
    </MemoryRouter>,
  );
  expect(screen.getByText(/could not be read/)).toBeTruthy();
  expect(screen.getByText(REASON)).toBeTruthy();
});
