// @vitest-environment happy-dom
/**
 * The Operations page before it has anything to show. While the installed
 * engines are still being read nobody knows whether there is one, so the page
 * must not tell the player to install an engine (issue #3684). It says so once
 * the lookup found none. A failed scan shows its reason (issue #3423), and a
 * conquest state file that could not be read is said, not hidden.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  state: "ready" as string,
  hasTarget: true,
  scanFailure: null as string | null,
  stateError: null as string | null,
}));

vi.mock("../../conquest/conquests", () => ({
  useGalaxies: () => ({
    galaxies: [],
    loading: false,
    error: null,
    refresh: () => {},
  }),
  useConquestState: () => ({
    file: { schemaVersion: 1, conquests: {} },
    loading: false,
    error: h.stateError,
    saveFor: vi.fn(async () => {}),
  }),
  refreshGalaxies: async () => {},
}));
vi.mock("../../runlite/runs", () => ({
  useRuns: () => ({
    runs: {},
    loading: false,
    error: null,
    unreadableCount: 0,
    deleteRun: vi.fn(async () => {}),
  }),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMaps: () => ({
    maps: [],
    unreadable: [],
    loading: false,
    savedLoading: false,
    error: null,
    archiveError: null,
  }),
  refreshHandmadeMaps: async () => {},
}));
vi.mock("../../conquest/handmade/library", () => ({
  removeHandmadeMap: async () => {},
}));
vi.mock("../../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: [], loading: false, error: null }),
}));
vi.mock("../../conquest/bindings", () => ({ conquestDelete: async () => {} }));
vi.mock("../../conquest/challenge", () => ({
  encodeConquestChallenge: () => null,
}));
vi.mock("../../challenge/challengeMode", () => ({ challengeMode: () => null }));
vi.mock("../../notify/notify", () => ({ notify: async () => {} }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("../../play/config", () => ({
  usePlayReadiness: () => ({
    target: h.hasTarget ? { enginePath: "/e", dataDir: "/d" } : null,
    state: h.state,
    scanErrors: [],
    scanFailure: h.scanFailure,
    hasGames: h.state === "ready",
    refresh: async () => {},
  }),
  usePreferredTarget: () => ({ target: null, loading: false }),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [] }, error: null }),
}));
vi.mock("../../play/useGameCatalog", () => ({ useGameCatalog: () => [] }));
vi.mock("../../play/gameOffer", () => ({ offerableGames: () => [] }));
vi.mock("../../play/pages/components/DownloadGameButton", () => ({
  DownloadGameButton: () => null,
}));
vi.mock("../../runlite/useAwardFinishedRuns", () => ({
  useAwardFinishedRuns: () => {},
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => () => {} }));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("../useOperationArt", () => ({
  useOperationArt: () => ({
    from: "cover",
    url: "a.png",
    video: false,
    onError: () => {},
  }),
}));
vi.mock("../../campaign/pages/components/StageBackdrop", () => ({
  StageBackdrop: () => null,
}));
vi.mock("@/components/GameIcon", () => ({ GameIcon: () => null }));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useDrawer: () => ({ open: () => {}, close: () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));
vi.mock("../../conquest/pages/components/MapExport", () => ({
  useMapExport: () => ({ run: () => {}, busy: false, failure: null }),
  MapExportFailureBanner: () => null,
}));
vi.mock("../../conquest/pages/components/ConquestShare", () => ({
  GalaxyChallengeShare: () => null,
  HandmadeChallengeShare: () => null,
}));
vi.mock("../../runlite/pages/components/RunShare", () => ({
  RunChallengeShare: () => null,
}));
vi.mock("../../conquest/pages/components/GenerateGalaxyForm", () => ({
  GenerateGalaxyForm: () => null,
}));
vi.mock("../../conquest/pages/components/ConquestImportChallengeForm", () => ({
  ConquestImportChallengeForm: () => null,
}));
vi.mock("../../runlite/pages/components/ImportChallengeForm", () => ({
  ImportChallengeForm: () => null,
}));
vi.mock("../../runlite/pages/components/RunSetupForm", () => ({
  RunSetupForm: () => null,
}));
vi.mock("../../conquest/pages/components/ImportMapForm", () => ({
  ImportMapForm: () => null,
}));
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => null,
}));

import OperationsPage from "./OperationsPage";

function show() {
  return render(
    <MemoryRouter initialEntries={["/operations"]}>
      <Routes>
        <Route path="/operations" element={<OperationsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.state = "ready";
  h.hasTarget = true;
  h.scanFailure = null;
  h.stateError = null;
});
afterEach(cleanup);

describe("Operations while the engine is still being found", () => {
  beforeEach(() => {
    h.state = "finding-engine";
    h.hasTarget = false;
  });

  it("does not say to install an engine", () => {
    show();
    expect(screen.queryByText(/Install an engine/)).toBeNull();
    expect(screen.queryByText(/need an engine and a game/)).toBeNull();
  });
});

describe("Operations once the engine lookup found none", () => {
  it("tells the player to install an engine, and links to where", () => {
    h.state = "no-engine";
    h.hasTarget = false;
    show();
    expect(
      screen.getByText("Operations need an engine and a game"),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: "Install an engine" });
    expect(link.getAttribute("href")).toBe("/settings/engines");
  });
});

describe("Operations with a failed scan", () => {
  it("shows the reason and claims no game is missing", () => {
    h.state = "unreadable";
    h.scanFailure = "no space left on device";
    show();
    expect(screen.getByText(/no space left on device/)).toBeTruthy();
    expect(
      screen.getByText("This engine could not read your games"),
    ).toBeTruthy();
    expect(screen.queryByText(/Operations need a game installed/)).toBeNull();
  });
});

describe("Operations with a conquest state file that could not be read", () => {
  it("says so, that nothing was changed, and gives the reason", () => {
    h.stateError = "state.json is not valid JSON";
    show();
    expect(
      screen.getByText(
        "Your conquest progress could not be read. Nothing has been changed. state.json is not valid JSON",
      ),
    ).toBeTruthy();
  });

  it("shows no such message when the file read", () => {
    show();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });
});
