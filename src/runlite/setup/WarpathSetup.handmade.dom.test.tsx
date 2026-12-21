// @vitest-environment happy-dom

/**
 * New operation, on a warpath, offers a hand-made map under Play a map when the
 * map is for the selected game and its author marked a start and a goal (issue
 * #3514), and Generate a world beside it unless the game wants its own maps.
 * Beginning on a map reads it and generates the run across it.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapSummary } from "../../conquest/handmade/library";
import { emptyMeta } from "../model";

const hoisted = vi.hoisted(() => ({
  maps: [] as unknown[],
  onlyOwnMaps: [] as string[],
  profile: {} as Record<string, unknown>,
  listError: null as string | null,
  loadMap: vi.fn(),
  generateMapRun: vi.fn(),
  generateRun: vi.fn(),
  saveRun: vi.fn(),
  onStarted: vi.fn(),
}));

const GAMES = [
  {
    name: "Test Game 1",
    info: { shortname: "TG" },
    primaryArchive: { name: "Test Game 1" },
  },
  {
    name: "Zero-K v1.14.10.1",
    info: { shortname: "ZK" },
    primaryArchive: { name: "Zero-K v1.14.10.1" },
  },
];

// The frame's settings need its provider. These tests never set a last game.
vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
}));
vi.mock("../runs", () => ({
  useRunMeta: () => ({ meta: emptyMeta, loading: false, error: null }),
  useRuns: () => ({ saveRun: hoisted.saveRun }),
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
  useSkirmishAis: () => ({ ais: [] }),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({
    data: {
      games: GAMES,
      maps: [{ name: "Comet Catcher Remake", width: 16, height: 16 }],
    },
    loading: false,
  }),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncGameInfo: () => ({ info: { sides: [] }, loading: false }),
  useUnitsyncUnitDataset: () => ({
    dataset: null,
    status: "ready",
    loading: false,
  }),
}));
vi.mock("../../content/branding", () => ({
  resolveBranding: () => null,
  useBrandingCatalog: () => [],
}));
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ eligible: (maps: unknown[]) => maps }),
}));
vi.mock("../../profile/profile", () => ({
  getGameMatcher: () => null,
  getProfile: () => hoisted.profile,
}));
vi.mock("@/factions/logos", () => ({ useFactionLogos: () => ({}) }));
// A native select stands in for the registry one, which needs a real layout.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMaps: () => ({
    maps: hoisted.maps,
    unreadable: [],
    onlyOwnMaps: hoisted.onlyOwnMaps,
    error: hoisted.listError,
  }),
  useGameMapFacts: () => ({
    loading: false,
    facts: { maps: hoisted.maps, onlyOwnMaps: hoisted.onlyOwnMaps },
    error: hoisted.listError,
  }),
}));
vi.mock("../handmadeMap", () => ({ loadHandmadeRunMap: hoisted.loadMap }));
// A generated style goes through `generateStyledRun`, which is the column run
// for Galaxy and Theatre.
vi.mock("../mapRun", async (orig) => ({
  ...(await orig<typeof import("../mapRun")>()),
  generateMapRun: hoisted.generateMapRun,
  generateStyledRun: hoisted.generateRun,
}));

vi.mock("@/play/pages/components/GamePickerButton", async () =>
  (await import("../../operations/pages/newOperationTestStubs")).gamePicker(),
);
// The backdrop reads the game's banner, which these tests are not about.
vi.mock("@/campaign/pages/components/StageBackdrop", () => ({
  StageBackdrop: () => null,
}));
vi.mock("@/operations/useOperationArt", () => ({
  useGameArt: () => undefined,
}));
// The previews need WebGL, and the forms of other sources are not under test.
vi.mock(
  "../../operations/pages/components/newOperation/ConquestPreview",
  () => ({
    ConquestPreview: () => null,
  }),
);
vi.mock(
  "../../operations/pages/components/newOperation/WarpathPreview",
  () => ({
    WarpathPreview: () => null,
  }),
);
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => null,
}));
vi.mock("@/campaign/pages/components/StartingUnits", () => ({
  StartingUnits: () => null,
}));
vi.mock("../../conquest/conquests", () => ({
  refreshGalaxies: vi.fn(),
  useConquestState: () => ({ saveFor: vi.fn(async () => {}) }),
}));
vi.mock("../../conquest/useUnlocks", () => ({
  useConquestUnlocks: () => ({ unlocks: {}, award: vi.fn() }),
  useAwardFinishedConquest: () => {},
}));

import NewOperationPage from "../../operations/pages/NewOperationPage";

const map = (change: Partial<HandmadeMapSummary>): HandmadeMapSummary => ({
  id: "two-shores",
  title: "Two Shores",
  game: { shortname: "TG" },
  source: "imported",
  kind: "land",
  warpath: true,
  conquest: true,
  ...change,
});

/** The page on a warpath, and a stand-in for the run it opens. */
const open = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/operations/new" element={<NewOperationPage />} />
        <Route
          path="/operations/warpath/:runId"
          element={<p>The run opened</p>}
        />
      </Routes>
    </MemoryRouter>,
  );
const show = () => open("/operations/new?mode=warpath");
const source = (name: RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const hasSource = (name: RegExp) =>
  screen.queryByRole("button", { name }) !== null;
const pickMap = () =>
  fireEvent.click(screen.getByRole("button", { name: "Two Shores" }));
const begin = () =>
  fireEvent.click(screen.getByRole("button", { name: /Begin warpath/ }));
const opened = () => screen.findByText("The run opened");

beforeEach(() => {
  localStorage.clear();
  hoisted.maps = [];
  hoisted.onlyOwnMaps = [];
  hoisted.profile = {};
  hoisted.listError = null;
  hoisted.saveRun.mockResolvedValue(undefined);
  hoisted.generateRun.mockReturnValue({ kind: "column run" });
  hoisted.generateMapRun.mockReturnValue({ kind: "map run" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("New operation, warpath and hand-made maps", () => {
  it("offers a map with markings for the selected game under Play a map", () => {
    hoisted.maps = [map({})];
    show();
    expect(hasSource(/Generate a world/)).toBe(true);
    source(/Play a map/);
    expect(screen.getByRole("button", { name: "Two Shores" })).toBeTruthy();
  });

  it("does not offer a map with no start and goal", () => {
    hoisted.maps = [map({ warpath: false })];
    show();
    expect(hasSource(/Play a map/)).toBe(false);
  });

  it("does not offer a map made for another game", () => {
    hoisted.maps = [map({ game: { shortname: "BA" } })];
    show();
    expect(hasSource(/Play a map/)).toBe(false);
  });

  it("follows the selected game, and drops a map picked for the last one", () => {
    hoisted.maps = [map({})];
    show();
    source(/Play a map/);
    pickMap();
    expect(screen.queryByText("Length")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Pick Zero-K v1.14.10.1" }),
    );
    expect(hasSource(/Play a map/)).toBe(false);
    expect(screen.queryByRole("button", { name: "Two Shores" })).toBeNull();
    source(/Generate a world/);
    expect(screen.getByText("Length")).toBeTruthy();
  });

  it("generates the run across the map it reads when one is picked", async () => {
    hoisted.maps = [map({})];
    const read = { map: { id: "two-shores" }, startId: "a", goalId: "b" };
    hoisted.loadMap.mockResolvedValue({ ok: true, source: read });
    show();
    source(/Play a map/);
    pickMap();
    begin();

    await opened();
    expect(hoisted.loadMap).toHaveBeenCalledWith("two-shores");
    const made = hoisted.generateMapRun.mock.calls.at(-1)?.[0];
    expect(made).toMatchObject({
      ...read,
      game: { shortname: "TG", pinnedName: "Test Game 1" },
      skin: "theatre",
    });
    expect(hoisted.saveRun.mock.calls[0][1]).toEqual({ kind: "map run" });
    expect(hoisted.generateRun).not.toHaveBeenCalled();
  });

  it("opens on the game of a map named in the address", () => {
    hoisted.maps = [map({ game: { shortname: "ZK" } })];
    open("/operations/new?map=two-shores&mode=warpath");
    expect(
      screen
        .getByRole("button", { name: "Pick Zero-K v1.14.10.1" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: "Two Shores" })).toBeTruthy();
  });

  it("starts nothing and gives the reason when the map cannot be read", async () => {
    hoisted.maps = [map({})];
    hoisted.loadMap.mockResolvedValue({
      ok: false,
      message: 'No hand-made map with the id "two-shores" is installed.',
    });
    show();
    source(/Play a map/);
    pickMap();
    begin();

    await screen.findByText(
      /The warpath was not started\. No hand-made map with the id "two-shores" is installed\./,
    );
    expect(hoisted.saveRun).not.toHaveBeenCalled();
    expect(screen.queryByText("The run opened")).toBeNull();
  });

  it("offers no world for a hand-made map, which sets its own", () => {
    hoisted.maps = [map({})];
    show();
    source(/Generate a world/);
    fireEvent.change(screen.getAllByRole("combobox")[0], {
      target: { value: "territories" },
    });
    expect(screen.queryByText("World")).toBeTruthy();
    source(/Play a map/);
    pickMap();
    expect(screen.queryByText("World")).toBeNull();
    expect(screen.queryByText("Planet")).toBeNull();
  });

  it("still generates a column run for a generated style", async () => {
    hoisted.maps = [map({})];
    show();
    source(/Generate a world/);
    begin();

    await opened();
    expect(hoisted.saveRun.mock.calls[0][1]).toEqual({ kind: "column run" });
    expect(hoisted.loadMap).not.toHaveBeenCalled();
  });

  it("offers only the game's own maps when the game asks for that", () => {
    hoisted.maps = [map({ source: "game", carriedBy: "Test Game 1" })];
    hoisted.onlyOwnMaps = ["Test Game 1"];
    show();
    expect(hasSource(/Generate a world/)).toBe(false);
    source(/Play a map/);
    pickMap();
    // A hand-made map decides the length, so it is the one picked.
    expect(screen.queryByText("Length")).toBeNull();
  });

  it("still offers Generate a world to every other game", () => {
    hoisted.maps = [map({ source: "game", carriedBy: "Test Game 1" })];
    hoisted.onlyOwnMaps = ["Test Game 1"];
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Pick Zero-K v1.14.10.1" }),
    );
    expect(hasSource(/Generate a world/)).toBe(true);
  });

  it("offers Generate a world when the game has no map with Warpath markings", () => {
    hoisted.maps = [map({ source: "game", warpath: false })];
    hoisted.onlyOwnMaps = ["Test Game 1"];
    show();
    expect(hasSource(/Generate a world/)).toBe(true);
  });

  it("offers only hand-made maps when the profile asks for that", () => {
    hoisted.maps = [map({ source: "bundled" })];
    hoisted.profile = { onlyOwnMaps: true };
    show();
    expect(hasSource(/Generate a world/)).toBe(false);
    expect(hasSource(/Play a map/)).toBe(true);
  });

  it("keeps Generate a world for a game with no map with markings, whatever the profile says", () => {
    hoisted.maps = [map({ source: "bundled", warpath: false })];
    hoisted.profile = { onlyOwnMaps: true };
    show();
    expect(hasSource(/Generate a world/)).toBe(true);
  });

  it("keeps Generate a world for a game the maps were not made for", () => {
    hoisted.maps = [map({ source: "bundled" })];
    hoisted.profile = { onlyOwnMaps: true };
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Pick Zero-K v1.14.10.1" }),
    );
    expect(hasSource(/Generate a world/)).toBe(true);
  });

  it("changes nothing when the profile key is absent, false or not a boolean", () => {
    hoisted.maps = [map({ source: "bundled" })];
    for (const profile of [
      {},
      { onlyOwnMaps: false },
      { onlyOwnMaps: "yes" },
    ]) {
      hoisted.profile = profile;
      show();
      expect(hasSource(/Generate a world/)).toBe(true);
      cleanup();
    }
  });

  it("begins a run on the game's own map once it is picked", async () => {
    hoisted.maps = [map({ source: "game", carriedBy: "Test Game 1" })];
    hoisted.onlyOwnMaps = ["Test Game 1"];
    hoisted.loadMap.mockResolvedValue({
      ok: true,
      source: { map: { id: "two-shores" }, startId: "a", goalId: "b" },
    });
    show();
    source(/Play a map/);
    pickMap();
    begin();
    await opened();
    expect(hoisted.loadMap).toHaveBeenCalledWith("two-shores");
    expect(hoisted.generateRun).not.toHaveBeenCalled();
  });

  it("says when the hand-made maps could not be listed", () => {
    hoisted.listError = "disk unplugged";
    show();
    expect(
      screen.getByText(/hand-made maps could not be listed.*disk unplugged/),
    ).toBeTruthy();
  });
});
