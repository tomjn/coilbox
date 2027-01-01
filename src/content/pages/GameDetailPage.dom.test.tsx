// @vitest-environment happy-dom
/**
 * The Sides section on a game's detail page, covering the state Zero-K hit:
 * a unit dataset that reads fine (614 units, no errors) whose one side reports
 * a start unit (`update_your_damn_engine`) the dataset never defines, so every
 * per-faction Build tree/Browse units button is correctly disabled while All
 * units, which never depended on a side resolving, still worked. Before this
 * fix All units stayed a live link even when the dataset read failed outright,
 * and nothing explained why the per-faction buttons were dead when the read
 * had actually succeeded.
 *
 * Everything not under test (GameHeader, StartModeActions,
 * MissionRuntimeSection, GameEquivalents) is stubbed out, following
 * `GameUnitsPage.dom.test.tsx`'s mocking shape for the unitsync hooks.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigOption, UnitDatasetEntry } from "../bindings";
import type { Finding } from "../compatReport";

const drawerOpen = vi.fn();
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: () => ["", () => {}],
  useDrawer: () => ({ open: drawerOpen, close: () => {}, isOpen: false }),
}));

let mockFindings: Finding[] = [];
let mockChecking = false;
let mockRead = true;
vi.mock("../useCompatReport", () => ({
  useCompatReport: () => ({
    findings: mockFindings,
    archivePath: undefined,
    checking: mockChecking,
    read: mockRead,
  }),
}));
let mockArchives = false;
vi.mock("@/general/features", () => ({
  useFeature: (feature: string) => feature === "archives" && mockArchives,
}));
vi.mock("./components/Convert3doDrawer", () => ({
  Convert3doDrawer: () => null,
}));

// The drawer never opens in this test (no button is clicked), so its own
// React Flow dependency tree never has to load (matches
// `FactionBuildList.test.ts`).
vi.mock("./components/BuildTreeDrawer", () => ({
  BuildTreeDrawer: () => null,
}));

// Stubbed: none of these bear on the Sides section, and several reach for
// hooks (scenarios, equivalents tables) that need a real Tauri context.
vi.mock("./components/GameHeader", () => ({ GameHeader: () => null }));
vi.mock("./components/StartModeActions", () => ({
  StartModeActions: () => null,
}));
vi.mock("./components/MissionRuntimeSection", () => ({
  MissionRuntimeSection: () => null,
}));
vi.mock("@/blueprint/pages/components/GameEquivalents", () => ({
  GameEquivalents: () => null,
}));

vi.mock("../branding", () => ({ useBrandingEntry: () => null }));
// The hub send control has tests of its own, and reaches the hub sweeps.
vi.mock("@/hub/manualSend/HubSendControl", () => ({
  HubSendControl: () => null,
  HubPageButton: () => null,
}));
vi.mock("@/hub/manualSend/status", () => ({
  useSendableGame: () => null,
  useGameHubState: () => ({
    presence: { state: "unknown" },
    hashes: undefined,
  }),
  useMapHubState: () => ({ presence: { state: "unknown" }, hashes: undefined }),
}));
// The upload button has tests of its own, and reads the archive's facts.
vi.mock("@/hub/upload/UploadToHubButton", () => ({
  UploadToHubButton: () => null,
}));
// The library facts and the Versions and Sources tabs (#4580) have tests of
// their own. Here they only need to stay out of the way.
vi.mock("../useGameLibrary", () => ({
  useGameLibrary: () => ({
    record: undefined,
    library: { games: [] },
    versions: { rows: [], snapshots: [] },
    indexAge: null,
    versionsLoading: false,
    versionErrors: [],
    sources: [],
    installedFrom: null,
    prefKey: "game:test",
    updatesOn: true,
    writePath: "/data",
    statusOf: () => null,
    install: () => {},
    update: async () => {},
    updating: false,
    updateFailure: null,
  }),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogos: () => ({}) }));
vi.mock("@/profile/hidden", () => ({ isProfileHidden: () => true }));
vi.mock("../usePlayGame", () => ({ usePlayGame: () => () => {} }));
vi.mock("../replayUserState", () => ({
  useReplayUserState: () => ({ state: null }),
  refightFilenames: () => [],
}));

const SELECTED = {
  enginePath: "/engines/105",
  rootPath: "/data",
  engineId: "105",
  engineVersion: "105",
};

const GAME_NAME = "Test Game";

let mockGameInfo: {
  sides: { name: string; startUnit?: string }[];
  unitCount: number;
  units: never[];
  options: ConfigOption[];
  errors: never[];
  checksum?: string;
} = { sides: [], unitCount: 0, units: [], options: [], errors: [] };
let mockDataset: { units: UnitDatasetEntry[]; errors: string[] } = {
  units: [],
  errors: [],
};
let mockDatasetStatus: "ready" | "unsyncable" | "error" | "loading" = "ready";

vi.mock("../config", () => ({
  classifyArchive: () => ({ kind: "other", primary: false }),
  useContentState: () => ({ state: { roots: [] } }),
  useReplayStats: () => ({ records: [], ingesting: false }),
  useScanTargetSelection: () => ({ selected: SELECTED }),
  useUnitsyncGameInfo: () => ({ info: mockGameInfo, loading: false }),
  useUnitsyncScan: () => ({
    data: {
      games: [
        {
          name: GAME_NAME,
          primaryArchive: { name: "test.sdz" },
          dependencyArchives: [],
          info: {},
        },
      ],
      maps: [],
      errors: [],
    },
    loading: false,
    error: null,
    run: () => {},
  }),
  useUnitsyncUnitBuildpics: () => null,
  useUnitsyncUnitDataset: () => ({
    dataset: mockDataset,
    status: mockDatasetStatus,
  }),
}));

const { default: GameDetailPage } = await import("./GameDetailPage");

afterEach(() => {
  cleanup();
  mockFindings = [];
  mockChecking = false;
  mockRead = true;
  mockArchives = false;
  drawerOpen.mockClear();
});

function unit(name: string, buildOptions: string[] = []): UnitDatasetEntry {
  return { name, buildOptions } as UnitDatasetEntry;
}

function renderPage({
  sides,
  units,
  datasetStatus,
  errors = [],
  options = [],
  search = "",
}: {
  sides: { name: string; startUnit?: string }[];
  units: UnitDatasetEntry[];
  datasetStatus: "ready" | "unsyncable" | "error" | "loading";
  errors?: string[];
  options?: ConfigOption[];
  search?: string;
}) {
  mockGameInfo = {
    sides,
    unitCount: units.length,
    units: [],
    options,
    errors: [],
    checksum: "abc123",
  };
  mockDataset = { units, errors };
  mockDatasetStatus = datasetStatus;
  return render(
    <MemoryRouter
      initialEntries={[
        `/library/games/${encodeURIComponent(GAME_NAME)}${search}`,
      ]}
    >
      <Routes>
        <Route path="/library/games/:name" element={<GameDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("GameDetailPage's Sides section", () => {
  it("disables All units and lists the read errors when the dataset failed outright", async () => {
    renderPage({
      sides: [{ name: "Robots", startUnit: "armcom" }],
      units: [],
      datasetStatus: "error",
      errors: ["could not parse unitdef armcom.lua"],
    });
    const allUnits = await screen.findByText("All units");
    // Disabled means a <button>, not a live <a href>.
    expect(allUnits.closest("a")).toBeNull();
    expect(allUnits.closest("button")?.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Could not read this game's units")).toBeTruthy();
    expect(screen.getByText("could not parse unitdef armcom.lua")).toBeTruthy();
    expect(screen.queryByText(/sides resolve to a start unit/)).toBeNull();
  });

  it("keeps All units live and explains the dead sides when the read succeeded but no side resolves (Zero-K)", async () => {
    // Mirrors Zero-K v1.14.8.0's real worker output: 614 real units, zero
    // errors, one side whose reported start unit isn't among them.
    renderPage({
      sides: [{ name: "Robots", startUnit: "update_your_damn_engine" }],
      units: [unit("armcom", ["armsolar"]), unit("armsolar")],
      datasetStatus: "ready",
    });
    const allUnits = await screen.findByText("All units");
    expect(allUnits.closest("a")).not.toBeNull();
    expect(allUnits.closest("button")).toBeNull();
    expect(
      screen.getByText(/sides resolve to a start unit in its roster/),
    ).toBeTruthy();
    // The per-faction buttons stay disabled: this side's start unit still
    // resolves to nothing, same as before the fix.
    expect(screen.getByText("Build tree").closest("button")).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("shows neither error nor dead-sides message for a game whose sides resolve fine", async () => {
    renderPage({
      sides: [{ name: "Arm", startUnit: "armcom" }],
      units: [unit("armcom", ["armsolar"]), unit("armsolar")],
      datasetStatus: "ready",
    });
    const allUnits = await screen.findByText("All units");
    expect(allUnits.closest("a")).not.toBeNull();
    expect(screen.queryByText("Could not read this game's units")).toBeNull();
    expect(screen.queryByText(/sides resolve to a start unit/)).toBeNull();
    expect(screen.getByText("Build tree").closest("button")).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("keeps the unit count and All units for a game that declares no sides (flove)", async () => {
    // flove's GameData/SideData.lua returns an empty table, so unitsync reports
    // its units and no side at all. The section used to be gated on sides, so
    // the whole thing went, taking the only link to the units page with it.
    renderPage({
      sides: [],
      units: [unit("spire"), unit("treelevel1")],
      datasetStatus: "ready",
    });
    const allUnits = await screen.findByText("All units");
    expect(allUnits.closest("a")).not.toBeNull();
    expect(screen.getByText("Units · 2")).toBeTruthy();
    // No sides means no per-faction list to render.
    expect(screen.queryByText("Build tree")).toBeNull();
    expect(screen.queryByText(/sides resolve to a start unit/)).toBeNull();
  });
});

describe("GameDetailPage's Options tab", () => {
  it("shows an option's description only once the tab is opened", async () => {
    renderPage({
      sides: [],
      units: [],
      datasetStatus: "ready",
      options: [
        {
          key: "fixedallies",
          name: "Fixed Allies",
          description: "Allies are set before the game starts.",
        },
      ],
    });
    const trigger = await screen.findByRole("tab", { name: "Options" });
    expect(
      screen.queryByText("Allies are set before the game starts."),
    ).toBeNull();

    fireEvent.mouseDown(trigger);

    expect(
      await screen.findByText("Allies are set before the game starts."),
    ).toBeTruthy();
  });

  it("says so when the game has no options", async () => {
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Options" }));
    expect(screen.getByText("This game has no options.")).toBeTruthy();
  });
});

describe("GameDetailPage's Compatibility tab", () => {
  const FINDINGS: Finding[] = [
    {
      kind: "models-3do",
      label: ".3do models",
      severity: "problem",
      count: 765,
    },
    {
      kind: "lua-api",
      label: "Lua calls to removed or changed APIs",
      severity: "problem",
      count: 1,
      details: [
        {
          heading: "LuaUI/modfonts.lua",
          lines: ["3:9 Spring.MakeFont, removed in 95.0"],
        },
      ],
    },
  ];

  const openTab = async (name: string) =>
    fireEvent.mouseDown(await screen.findByRole("tab", { name }));

  it("says so when the report finds nothing", async () => {
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    await openTab("Compatibility");
    expect(
      screen.getByText(
        "Nothing found that would stop this game running on this engine.",
      ),
    ).toBeTruthy();
  });

  it("shows a spinner while the reads are out", async () => {
    mockChecking = true;
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    await openTab("Compatibility");
    expect(screen.getByRole("status").textContent).toBe("Checking this game…");
  });

  it("says when the game's files could not be read", async () => {
    mockRead = false;
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    await openTab("Compatibility");
    expect(screen.getByText("Could not read this game's files.")).toBeTruthy();
  });

  it("lists each finding with its count and expands the Lua hits", async () => {
    mockFindings = FINDINGS;
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    expect(screen.queryByText(".3do models")).toBeNull();
    fireEvent.mouseDown(
      await screen.findByRole("tab", { name: "Compatibility" }),
    );
    expect(screen.getByText(".3do models")).toBeTruthy();
    expect(screen.getByText("765")).toBeTruthy();
    expect(screen.queryByText("LuaUI/modfonts.lua")).toBeNull();
    fireEvent.click(screen.getByText("Lua calls to removed or changed APIs"));
    expect(await screen.findByText("LuaUI/modfonts.lua")).toBeTruthy();
    expect(
      screen.getByText("3:9 Spring.MakeFont, removed in 95.0"),
    ).toBeTruthy();
  });

  it("opens the model converter from the .3do row", async () => {
    mockFindings = FINDINGS;
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    fireEvent.mouseDown(
      await screen.findByRole("tab", { name: "Compatibility" }),
    );
    fireEvent.click(screen.getByText("Convert models"));
    expect(drawerOpen).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Convert .3do models" }),
    );
  });

  it("opens the tab when a link asks for it", async () => {
    mockFindings = FINDINGS;
    renderPage({
      sides: [],
      units: [],
      datasetStatus: "ready",
      search: "?section=compat",
    });
    expect(await screen.findByText(".3do models")).toBeTruthy();
    expect(
      screen
        .getByRole("tab", { name: "Compatibility" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });
});

describe("GameDetailPage's Archives tab", () => {
  it("is absent with the archives toggle off, and so is the archive", async () => {
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    await screen.findByRole("tab", { name: "Overview" });
    expect(screen.queryByRole("tab", { name: "Archives" })).toBeNull();
    expect(screen.queryByText("Primary archive")).toBeNull();
  });

  it("holds the archive and its dependencies with the archives toggle on", async () => {
    mockArchives = true;
    renderPage({ sides: [], units: [], datasetStatus: "ready" });
    expect(screen.queryByText("Primary archive")).toBeNull();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Archives" }));
    expect(screen.getByText("Primary archive")).toBeTruthy();
    expect(screen.getByText("Dependencies (0)")).toBeTruthy();
  });
});
