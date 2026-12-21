// @vitest-environment happy-dom
/**
 * Warpath runs on the Operations page, which replaced the Warpath list: what a
 * failed scan, an unreadable run file, a missing engine and unreadable runs in
 * the file each show, and the Abandon confirm on a run.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  runs: {} as Record<string, unknown>,
  runsError: null as string | null,
  unreadableCount: 0,
  deleteRun: vi.fn(async (_id: string) => {}),
  readiness: {} as Record<string, unknown>,
  drawers: [] as { title: string; content: ReactNode }[],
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
    error: null,
    saveFor: vi.fn(async () => {}),
  }),
  refreshGalaxies: async () => {},
}));
vi.mock("../../runlite/runs", () => ({
  useRuns: () => ({
    runs: h.runs,
    loading: false,
    error: h.runsError,
    unreadableCount: h.unreadableCount,
    deleteRun: h.deleteRun,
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
  usePlayReadiness: () => h.readiness,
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
  useDrawer: () => ({
    open: (o: { title: string; content: ReactNode }) => {
      h.drawers.push(o);
    },
    close: () => {},
  }),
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
  RunChallengeShare: () => <div data-testid="share-run" />,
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

const READY = {
  target: { enginePath: "/e", dataDir: "/d" },
  hasGames: true,
  state: "ready",
  scanErrors: [],
  scanFailure: null,
  refresh: async () => {},
};

const RUN = {
  name: "Cinder Reach",
  settings: { game: { shortname: "BA" }, side: "Armada" },
  nodes: [{ col: 0 }, { col: 3 }, { col: 6 }],
  progress: {
    status: "active",
    hull: 12,
    maxHull: 20,
    salvage: 5,
    visited: ["n0"],
  },
  updatedAt: "2026-01-01T00:00:00Z",
};

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function show(at = "/operations") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Address />
      <Routes>
        <Route path="/operations" element={<OperationsPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  );
}

const stage = () =>
  within(screen.getByRole("heading", { level: 2 }).closest("section") as never);
const stageTitle = () => screen.getByRole("heading", { level: 2 }).textContent;
const card = (name: string | RegExp) =>
  within(screen.getByRole("list", { name: "Operations" })).getByRole("button", {
    name,
  });

beforeEach(() => {
  h.runs = {};
  h.runsError = null;
  h.unreadableCount = 0;
  h.deleteRun.mockReset();
  h.deleteRun.mockImplementation(async () => {});
  h.readiness = { ...READY };
  h.drawers = [];
});
afterEach(cleanup);

describe("Operations with a failed scan", () => {
  it("shows the reason and no scanning spinner", () => {
    h.readiness = {
      ...READY,
      hasGames: false,
      state: "unreadable",
      scanFailure: "no space left on device",
    };
    show();
    expect(screen.getByText(/no space left on device/)).toBeTruthy();
    expect(screen.queryByText(/Scanning installed games/)).toBeNull();
  });
});

describe("Operations with a run file that could not be read", () => {
  it("says so, that nothing was changed, and gives the reason", () => {
    h.runsError = "run.json is not valid JSON";
    show();
    expect(
      screen.getByText(
        "Your warpath runs could not be read. Nothing has been changed. run.json is not valid JSON",
      ),
    ).toBeTruthy();
  });
});

describe("Operations with runs kept in the file that could not be read", () => {
  it("says how many, and that they are kept and unchanged", () => {
    h.unreadableCount = 2;
    show();
    expect(
      screen.getByText(
        "2 warpath runs could not be read. They are kept in the file and have not been changed.",
      ),
    ).toBeTruthy();
  });

  it("uses the singular for one", () => {
    h.unreadableCount = 1;
    show();
    expect(
      screen.getByText(
        "1 warpath run could not be read. It is kept in the file and has not been changed.",
      ),
    ).toBeTruthy();
  });

  it("shows nothing when there are none", () => {
    show();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });
});

describe("Operations while the engine is still being found", () => {
  it("shows no stage and never the install message", () => {
    h.readiness = {
      ...READY,
      target: null,
      hasGames: false,
      state: "finding-engine",
    };
    show();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.queryByText(/Install an engine/)).toBeNull();
  });

  it("shows the install message once none was found", () => {
    h.readiness = {
      ...READY,
      target: null,
      hasGames: false,
      state: "no-engine",
    };
    show();
    expect(
      screen.getByText("Operations need an engine and a game"),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Install an engine" }),
    ).toBeTruthy();
  });
});

describe("a warpath run on the page", () => {
  it("is selected by clicking its card, or by the address", () => {
    h.runs = {
      "run-1": RUN,
      "run-2": {
        ...RUN,
        name: "Ember Gate",
        updatedAt: "2025-01-01T00:00:00Z",
      },
    };
    show();
    expect(stageTitle()).toBe("Cinder Reach");
    fireEvent.click(card(/^Ember Gate/));
    expect(stageTitle()).toBe("Ember Gate");
    expect(screen.getByTestId("address").textContent).toContain(
      "op=warpath%3Arun-2",
    );
    cleanup();
    show("/operations?op=warpath%3Arun-2");
    expect(stageTitle()).toBe("Ember Gate");
  });

  it("Continue and View open the run", () => {
    h.runs = { "run-1": RUN };
    show();
    expect(
      stage().getByRole("link", { name: "Continue" }).getAttribute("href"),
    ).toBe("/operations/warpath/run-1");
    cleanup();
    h.runs = {
      "run-1": { ...RUN, progress: { ...RUN.progress, status: "won" } },
    };
    show();
    expect(
      stage().getByRole("link", { name: "View" }).getAttribute("href"),
    ).toBe("/operations/warpath/run-1");
  });

  it("Share opens the challenge drawer for the run", () => {
    h.runs = { "run-1": RUN };
    show();
    fireEvent.click(stage().getByRole("button", { name: "Share" }));
    expect(h.drawers.at(-1)?.title).toBe("Share challenge");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(screen.getByTestId("share-run")).toBeTruthy();
  });
});

describe("Abandon on a warpath run", () => {
  beforeEach(() => {
    h.runs = { "run-1": RUN };
  });
  const abandon = () =>
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));

  it("does not abandon on one click, and says what is lost", () => {
    show();
    abandon();
    expect(h.deleteRun).not.toHaveBeenCalled();
    expect(screen.getByText("Abandon Cinder Reach?")).toBeTruthy();
    expect(
      screen.getByText(/deletes the warpath for good.*health 12\/20/),
    ).toBeTruthy();
  });

  it("does not abandon when cancelled", () => {
    show();
    abandon();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(h.deleteRun).not.toHaveBeenCalled();
  });

  it("abandons when confirmed", async () => {
    show();
    abandon();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Abandon warpath" }));
    });
    await waitFor(() => expect(h.deleteRun).toHaveBeenCalledWith("run-1"));
  });
});
