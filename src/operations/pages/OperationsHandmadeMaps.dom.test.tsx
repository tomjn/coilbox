// @vitest-environment happy-dom
/**
 * Hand-made maps on the Operations page (issues #3509 and #6364): a map is
 * listed with its title, description and game, an imported one can be removed, a
 * folder that cannot be listed is shown with the reason, a conquest whose map is
 * gone is still shown, and "Import" then a map zip runs the import and says how
 * it went.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HandmadeMapSummary,
  UnreadableHandmadeMap,
} from "../../conquest/handmade/library";
import type { ConquestState } from "../../conquest/model";

const h = vi.hoisted(() => ({
  /** The last drawer the page opened. */
  drawer: null as { title: string; content: unknown } | null,
  drawerClose: vi.fn(),
  open: vi.fn(),
  saveDialog: vi.fn(),
  load: vi.fn(),
  exportMap: vi.fn(),
  importMap: vi.fn(),
  remove: vi.fn(),
  refreshMaps: vi.fn(),
  saveFor: vi.fn(),
  maps: [] as unknown[],
  unreadable: [] as unknown[],
  archiveError: undefined as string | undefined,
  /** The saved maps are known and the game archives are still being read. */
  searching: false,
  conquests: {} as Record<string, unknown>,
  /** The ids the profile hides. */
  hidden: [] as string[],
}));

vi.mock("../../profile/hidden", async (orig) => ({
  ...(await orig<typeof import("../../profile/hidden")>()),
  isProfileHidden: (id: string) => h.hidden.includes(id),
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({
    open: (o: { title: string; content: unknown }) => {
      h.drawer = o;
    },
    close: h.drawerClose,
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: h.saveDialog,
  open: h.open,
}));
vi.mock("../../content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncScan: () => ({
    data: { maps: [], games: [], errors: [] },
    error: null,
    loading: false,
    cancelled: false,
    unvouched: null,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
}));
vi.mock("../../content/branding", () => ({
  resolveBranding: () => null,
  useBrandingCatalog: () => [],
}));
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ eligible: (m: unknown[]) => m }),
}));
vi.mock("../../content/useGamePresetParam", () => ({
  useGamePresetParam: () => null,
}));
vi.mock("../../deeplink/useImportParam", () => ({
  useImportParam: () => ({ code: null, hubItemId: null }),
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => vi.fn() }));
vi.mock("../../play/useGameCatalog", () => ({ useGameCatalog: () => [] }));
vi.mock("../../play/config", () => {
  const target = {
    enginePath: "/engine",
    executable: "/engine/spring",
    dataDir: "/data",
    engineVersion: "1",
  };
  return {
    usePlayReadiness: () => ({
      target,
      state: "ready",
      scanErrors: [],
      scanFailure: null,
      refresh: vi.fn(),
    }),
    usePreferredTarget: () => ({ target }),
    useSkirmishAis: () => ({ ais: [], loading: false, loaded: true }),
  };
});
vi.mock("../../conquest/conquests", () => ({
  refreshGalaxies: vi.fn(),
  useGalaxies: () => ({
    galaxies: [],
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useConquestState: () => ({
    file: { schemaVersion: 1, conquests: h.conquests },
    loading: false,
    error: null,
    saveFor: h.saveFor,
  }),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: h.refreshMaps,
  useHandmadeMaps: () => ({
    maps: h.maps,
    unreadable: h.unreadable,
    onlyOwnMaps: [],
    archiveError: h.archiveError,
    loading: h.searching,
    savedLoading: false,
    error: null,
  }),
  useGameMapFacts: () => ({
    loading: h.searching,
    facts: { maps: h.maps, onlyOwnMaps: [] },
    error: undefined,
  }),
}));
vi.mock("../../conquest/handmade/library", () => ({
  importHandmadeMap: h.importMap,
  removeHandmadeMap: h.remove,
  loadImportedHandmadeMap: h.load,
  exportHandmadeMap: h.exportMap,
}));
vi.mock("../../runlite/runs", () => ({
  useRuns: () => ({
    runs: {},
    loading: false,
    error: null,
    unreadableCount: 0,
    deleteRun: vi.fn(),
  }),
}));
vi.mock("../../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: [], loading: false, error: null }),
}));
vi.mock("../../runlite/useAwardFinishedRuns", () => ({
  useAwardFinishedRuns: () => {},
}));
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
vi.mock("@/components/GameIcon", () => ({
  GameIcon: ({ name }: { name: string }) => (
    <span data-testid="game-icon" data-name={name} />
  ),
}));
// The forms behind New operation are not under test here.
vi.mock("../../conquest/pages/components/GenerateGalaxyForm", () => ({
  GenerateGalaxyForm: () => null,
}));
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => null,
}));
vi.mock("../../runlite/pages/components/RunSetupForm", () => ({
  RunSetupForm: () => null,
}));
vi.mock("../../runlite/pages/components/ImportChallengeForm", () => ({
  ImportChallengeForm: () => null,
}));

import OperationsPage from "./OperationsPage";

const TWO_SHORES: HandmadeMapSummary = {
  id: "sample-two-shores",
  title: "Two Shores",
  description: "Two land masses and a strait.",
  game: { shortname: "TG" },
  source: "imported",
  pictureUrl: "coilbox://localhost/conquestmap/sample-two-shores/picture.png",
  kind: "land",
  warpath: false,
  conquest: true,
};

function conquest(change: Partial<ConquestState> = {}): ConquestState {
  return {
    seed: 7,
    turn: 3,
    playerFactionId: "west",
    owners: { a: "west", b: "east", c: "neutral", d: "west" },
    incursions: [],
    status: "active",
    history: [],
    updatedAt: "2026-10-01T00:00:00.000Z",
    handmade: { mapId: "sample-two-shores", title: "Two Shores", battles: {} },
    ...change,
  };
}

function renderIn(node: ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

function show(at = "/operations") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <OperationsPage />
    </MemoryRouter>,
  );
}

const stageEl = () =>
  screen.getByRole("heading", { level: 2 }).closest("section") as HTMLElement;
const stage = () => within(stageEl());
const stageTitle = () => screen.getByRole("heading", { level: 2 }).textContent;
const shelf = () => within(screen.getByRole("list", { name: "Operations" }));
const card = (name: string | RegExp) => shelf().getByRole("button", { name });

function openMenu(name: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
}

/** Replace the page with the drawer it last opened, as the app shows it. */
function showDrawer() {
  cleanup();
  renderIn(h.drawer?.content as ReactNode);
}

/** Open Import, then ask for a map zip with `zip` chosen in the dialog. */
async function importZip(zip: string | null) {
  h.open.mockResolvedValue(zip);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  showDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Import a map zip…" }));
  await waitFor(() => expect(h.open).toHaveBeenCalled());
}

beforeEach(() => {
  h.drawer = null;
  h.maps = [TWO_SHORES];
  h.unreadable = [];
  h.archiveError = undefined;
  h.searching = false;
  h.conquests = {};
  h.hidden = [];
  for (const mock of [
    h.drawerClose,
    h.open,
    h.saveDialog,
    h.load,
    h.exportMap,
    h.importMap,
    h.remove,
    h.refreshMaps,
    h.saveFor,
  ]) {
    mock.mockReset();
  }
  h.refreshMaps.mockResolvedValue({ maps: [], unreadable: [] });
  h.remove.mockResolvedValue(undefined);
  h.load.mockResolvedValue({ ok: true });
  h.exportMap.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("a hand-made map on the Operations page", () => {
  it("is shown with its title, description, game and a way to start", () => {
    show();
    expect(stageTitle()).toBe("Two Shores");
    expect(stage().getByText("Two land masses and a strait.")).toBeTruthy();
    expect(stage().getByText("Your map")).toBeTruthy();
    expect(stage().getByTestId("game-icon").getAttribute("data-name")).toBe(
      "TG",
    );
    expect(card("Two Shores, Not started")).toBeTruthy();
    expect(
      stage()
        .getByRole("link", { name: "Start conquest" })
        .getAttribute("href"),
    ).toBe("/operations/conquest/sample-two-shores");
  });

  it("is not removed by one click, only by confirming", async () => {
    show();
    fireEvent.click(stage().getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove Two Shores?")).toBeTruthy();
    expect(h.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(h.remove).not.toHaveBeenCalled();
    fireEvent.click(stage().getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove map" }));
    await waitFor(() => expect(h.refreshMaps).toHaveBeenCalled());
    expect(h.remove).toHaveBeenCalledWith("sample-two-shores");
  });

  it("says why when the remove fails", async () => {
    h.remove.mockRejectedValue(new Error("the folder is in use"));
    show();
    fireEvent.click(stage().getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove map" }));
    expect(
      await screen.findByText(
        '"Two Shores" was not removed. the folder is in use',
      ),
    ).toBeTruthy();
  });

  it("exports the map to the zip the player picks", async () => {
    h.saveDialog.mockResolvedValue("/out/sample-two-shores.zip");
    show();
    fireEvent.click(stage().getByRole("button", { name: "Export" }));
    await waitFor(() => expect(h.exportMap).toHaveBeenCalled());
    expect(h.load).toHaveBeenCalledWith("sample-two-shores");
    expect(h.saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultPath: "sample-two-shores.zip",
        filters: [{ name: "Hand-made map", extensions: ["zip"] }],
      }),
    );
    expect(h.exportMap).toHaveBeenCalledWith(
      "sample-two-shores",
      "/out/sample-two-shores.zip",
    );
  });

  it("shows the reader's errors instead of exporting a map it refuses", async () => {
    h.load.mockResolvedValue({
      ok: false,
      errors: [{ code: "file-missing", message: "provinces.png is missing." }],
    });
    show();
    fireEvent.click(stage().getByRole("button", { name: "Export" }));
    expect(await screen.findByText("provinces.png is missing.")).toBeTruthy();
    expect(
      screen.getByText(
        '"Two Shores" cannot be exported until these problems are fixed.',
      ),
    ).toBeTruthy();
    expect(h.saveDialog).not.toHaveBeenCalled();
    expect(h.exportMap).not.toHaveBeenCalled();
  });

  it("offers Export with a conquest in progress", () => {
    h.conquests = { "sample-two-shores": conquest() };
    show();
    expect(stage().getByRole("button", { name: "Export" })).toBeTruthy();
  });

  it("offers no remove for a bundled map", () => {
    h.maps = [{ ...TWO_SHORES, source: "bundled" }];
    show();
    expect(stage().getByText("Bundled")).toBeTruthy();
    expect(stage().queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(stage().queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("lists a folder that cannot be listed, with the reason, in a drawer", () => {
    const broken: UnreadableHandmadeMap = {
      folder: "half-done",
      source: "imported",
      errors: [
        {
          code: "manifest-json",
          message: "map.json is not valid JSON: unexpected end of input.",
        },
      ],
    };
    h.unreadable = [broken];
    show();
    expect(screen.getByText("Some maps could not be listed.")).toBeTruthy();
    expect(screen.queryByText(/folder\s+"half-done"/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the list" }));
    expect(h.drawer?.title).toBe("Maps that could not be listed");
    showDrawer();
    expect(screen.getByText(/folder\s+"half-done"/)).toBeTruthy();
    expect(
      screen.getByText("map.json is not valid JSON: unexpected end of input."),
    ).toBeTruthy();
  });

  it("shows a conquest in progress and abandons it without removing the map", async () => {
    h.conquests = { "sample-two-shores": conquest() };
    show();
    expect(stage().getByText("Turn 3")).toBeTruthy();
    expect(stage().getByText("50% held")).toBeTruthy();
    expect(stage().queryByRole("button", { name: /Remove/ })).toBeNull();
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));
    expect(h.saveFor).not.toHaveBeenCalled();
    expect(
      screen.getByText("Abandon the conquest on Two Shores?"),
    ).toBeTruthy();
    expect(
      screen.getByText(/deletes the conquest for good.*Turn 3 · 50% held/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(h.saveFor).not.toHaveBeenCalled();
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));
    fireEvent.click(screen.getByRole("button", { name: "Abandon conquest" }));
    await waitFor(() =>
      expect(h.saveFor).toHaveBeenCalledWith("sample-two-shores", undefined),
    );
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("still shows a conquest whose map is no longer installed", async () => {
    h.maps = [];
    h.conquests = { "sample-two-shores": conquest() };
    show();
    expect(stageTitle()).toBe("Two Shores");
    expect(
      stage().getByText(
        /The map this conquest is played on is no longer installed\./,
      ),
    ).toBeTruthy();
    expect(card("Two Shores, Map missing")).toBeTruthy();
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));
    expect(h.saveFor).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Abandon conquest" }));
    await waitFor(() =>
      expect(h.saveFor).toHaveBeenCalledWith("sample-two-shores", undefined),
    );
  });

  it("opens a lost map's card from the address", () => {
    h.maps = [];
    h.conquests = { "sample-two-shores": conquest() };
    show("/operations?op=lost%3Asample-two-shores");
    expect(stageTitle()).toBe("Two Shores");
    expect(stage().getByText(/no longer installed/)).toBeTruthy();
  });
});

describe("a hand-made map a game carries", () => {
  const CARRIED: HandmadeMapSummary = {
    ...TWO_SHORES,
    source: "game",
    carriedBy: "Test Game 1.0",
  };

  it("is marked as the game's and cannot be removed", () => {
    h.maps = [CARRIED];
    show();
    expect(stage().getByText("From the game")).toBeTruthy();
    expect(stage().queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(stage().queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("names the folder and the game when the folder cannot be listed", () => {
    h.unreadable = [
      {
        folder: "europe",
        source: "game",
        carriedBy: "Test Game 1.0",
        errors: [{ code: "manifest-json", message: "map.json is not JSON." }],
      },
    ];
    show();
    fireEvent.click(screen.getByRole("button", { name: "Show the list" }));
    showDrawer();
    expect(
      screen.getByText('"coilbox/maps/europe" in Test Game 1.0'),
    ).toBeTruthy();
  });

  it("says a game update may have removed the map of a saved conquest", () => {
    h.maps = [];
    h.conquests = {
      "sample-two-shores": conquest({
        handmade: {
          mapId: "sample-two-shores",
          title: "Two Shores",
          carriedBy: "Test Game 1.0",
          battles: {},
        },
      }),
    };
    show();
    expect(
      stage().getByText(
        "The game Test Game 1.0 no longer carries the map this conquest is played on. A game update may have removed it. Your progress is saved (turn 3), and it carries on if a game carries the map again.",
      ),
    ).toBeTruthy();
  });

  it("calls no conquest lost while the games could not be searched", () => {
    h.maps = [];
    h.archiveError = "Init failed";
    h.conquests = { "sample-two-shores": conquest() };
    show();
    expect(
      screen.getByText(/installed games could not be searched.*Init failed/),
    ).toBeTruthy();
    expect(screen.queryByText(/no longer installed/)).toBeNull();
    expect(screen.queryByRole("list", { name: "Operations" })).toBeNull();
  });
});

describe("Import, then a map zip", () => {
  it("does nothing when no zip is picked", async () => {
    await importZip(null);
    expect(h.importMap).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Import a map zip…" }),
    ).toBeTruthy();
  });

  it("imports the picked zip and offers to open the map", async () => {
    h.importMap.mockResolvedValue({
      status: "imported",
      id: "sample-two-shores",
      doc: { title: "Two Shores" },
      skipped: 2,
    });
    await importZip("/tmp/two-shores.zip");
    expect(h.drawer?.title).toBe("Import");
    expect(
      await screen.findByText(/"Two Shores" is imported and listed/),
    ).toBeTruthy();
    expect(h.importMap).toHaveBeenCalledTimes(1);
    expect(h.importMap).toHaveBeenCalledWith("/tmp/two-shores.zip", {
      replace: false,
    });
    expect(h.refreshMaps).toHaveBeenCalled();
    expect(screen.getByText(/2 files in the zip\s+were left out/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open the map" })).toBeTruthy();
  });

  it("asks before replacing a map that is installed", async () => {
    h.importMap.mockResolvedValueOnce({
      status: "exists",
      id: "sample-two-shores",
      title: "Two Shores",
    });
    h.importMap.mockResolvedValueOnce({
      status: "imported",
      id: "sample-two-shores",
      doc: { title: "Two Shores" },
      skipped: 0,
    });
    await importZip("/tmp/two-shores.zip");
    expect(
      await screen.findByText(/A map called "Two Shores" is already installed/),
    ).toBeTruthy();
    expect(h.refreshMaps).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Replace the map" }));
    expect(
      await screen.findByText(/"Two Shores" is imported and listed/),
    ).toBeTruthy();
    expect(h.importMap).toHaveBeenLastCalledWith("/tmp/two-shores.zip", {
      replace: true,
    });
  });

  it("keeps the installed map when the player declines", async () => {
    h.importMap.mockResolvedValue({
      status: "exists",
      id: "sample-two-shores",
      title: "Two Shores",
    });
    await importZip("/tmp/two-shores.zip");
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep the installed map" }),
    );
    expect(h.drawerClose).toHaveBeenCalled();
    expect(h.importMap).toHaveBeenCalledTimes(1);
  });

  it("lists the reader's reasons for a map it refuses", async () => {
    h.importMap.mockResolvedValue({
      status: "invalid",
      errors: [
        {
          code: "province-not-painted",
          id: "midvale",
          name: "Midvale",
          color: "#7ab85a",
          message:
            'The province "Midvale" (#7ab85a) is listed in map.json, but its colour is not painted anywhere on the province image.',
        },
        {
          code: "capital-count",
          factionId: "east",
          factionName: "Eastern Crown",
          capitals: [],
          message: 'The faction "Eastern Crown" has no capital.',
        },
      ],
    });
    await importZip("/tmp/two-shores.zip");
    expect(await screen.findByText(/The map was not imported\./)).toBeTruthy();
    expect(
      screen.getByText(/The province "Midvale" \(#7ab85a\) is listed/),
    ).toBeTruthy();
    expect(
      screen.getByText('The faction "Eastern Crown" has no capital.'),
    ).toBeTruthy();
  });

  it("shows the message for a zip that is refused", async () => {
    h.importMap.mockResolvedValue({
      status: "refused",
      message: 'The zip holds "../x", which points outside the map folder.',
    });
    await importZip("/tmp/bad.zip");
    expect(
      await screen.findByText(
        'The map was not imported. The zip holds "../x", which points outside the map folder.',
      ),
    ).toBeTruthy();
  });
});

describe("while the installed games are still searched", () => {
  it("shows the saved maps and says the search is still running", () => {
    h.searching = true;
    show();
    expect(stageTitle()).toBe("Two Shores");
    expect(
      screen
        .getByRole("status")
        .textContent?.includes(
          "Searching your installed games for maps they carry.",
        ),
    ).toBe(true);
  });

  it("calls no conquest lost before the search answers", () => {
    h.searching = true;
    h.maps = [];
    h.conquests = { "sample-two-shores": conquest() };
    show();
    expect(screen.queryByText(/no longer installed/)).toBeNull();
  });

  it("says it is searching, and offers New operation, when no map is listed yet", () => {
    h.searching = true;
    h.maps = [];
    show();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(stage().getByRole("button", { name: "New operation" })).toBeTruthy();
  });

  it("drops the searching line once the search answers", () => {
    show();
    expect(stageTitle()).toBe("Two Shores");
    expect(screen.queryByText(/Searching your installed games/)).toBeNull();
  });
});

describe("the map editor on the Operations page", () => {
  it("offers Edit map on an imported map only, and Draw a map", () => {
    h.maps = [
      TWO_SHORES,
      {
        ...TWO_SHORES,
        id: "bundled-one",
        title: "Bundled One",
        source: "bundled",
      },
      {
        ...TWO_SHORES,
        id: "carried-one",
        title: "Carried One",
        source: "game",
        carriedBy: "Some Game 1.0",
      },
    ];
    show();
    fireEvent.click(card(/^Two Shores/));
    expect(stageTitle()).toBe("Two Shores");
    expect(
      stage().getByRole("link", { name: "Edit map" }).getAttribute("href"),
    ).toBe("/map-editor/sample-two-shores");

    fireEvent.click(card(/^Bundled One/));
    expect(stageTitle()).toBe("Bundled One");
    expect(stage().queryByRole("link", { name: "Edit map" })).toBeNull();

    fireEvent.click(card(/^Carried One/));
    expect(stageTitle()).toBe("Carried One");
    expect(stage().queryByRole("link", { name: "Edit map" })).toBeNull();

    openMenu("New operation");
    expect(screen.getByRole("menuitem", { name: "Draw a map" })).toBeTruthy();
  });

  it("offers neither Draw a map nor Edit map when the profile hides the editor", () => {
    h.hidden = ["conquest.mapEditor"];
    show();
    expect(stageTitle()).toBe("Two Shores");
    expect(stage().queryByRole("link", { name: "Edit map" })).toBeNull();
    openMenu("New operation");
    expect(screen.queryByRole("menuitem", { name: "Draw a map" })).toBeNull();
  });
});
