// @vitest-environment happy-dom
/**
 * The Operations page (issue #6364): what the stage offers for each kind of
 * operation, the switcher, the filters, the keyboard, the modes a distribution
 * hides and the starts that land on the page.
 */

import { open } from "@tauri-apps/plugin-dialog";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadedGalaxy } from "../../conquest/conquests";
import type { HandmadeMapSummary } from "../../conquest/handmade/library";
import type { ConquestState, GalaxyDoc } from "../../conquest/model";
import type { RogueliteRun } from "../../runlite/model";

const h = vi.hoisted(() => ({
  galaxies: [] as unknown[],
  conquests: {} as Record<string, unknown>,
  runs: {} as Record<string, unknown>,
  maps: [] as unknown[],
  hidden: new Set<string>(),
  state: "ready" as string,
  drawers: [] as { title: string; content: ReactNode }[],
  saveFor: vi.fn(async () => {}),
  deleteRun: vi.fn(async () => {}),
  conquestDelete: vi.fn(async () => {}),
  removeMap: vi.fn(async (_id: string) => {}),
  exportRun: vi.fn(),
  calls: [] as string[],
  kind: null as "conquest" | "warpath" | null,
  notified: [] as string[],
  recordHub: vi.fn(),
}));

vi.mock("../../conquest/conquests", () => ({
  useGalaxies: () => ({
    galaxies: h.galaxies,
    loading: false,
    error: null,
    refresh: () => {},
  }),
  useConquestState: () => ({
    file: { schemaVersion: 1, conquests: h.conquests },
    loading: false,
    error: null,
    saveFor: h.saveFor,
  }),
  refreshGalaxies: async () => {},
  deleteGalaxy: async (id: string) => {
    h.calls.push(`delete-map:${id}`);
    await h.conquestDelete();
  },
}));
vi.mock("../../runlite/runs", () => ({
  useRuns: () => ({
    runs: h.runs,
    loading: false,
    error: null,
    unreadableCount: 0,
    deleteRun: h.deleteRun,
  }),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMaps: () => ({
    maps: h.maps,
    unreadable: [],
    loading: false,
    savedLoading: false,
    error: null,
    archiveError: null,
  }),
  refreshHandmadeMaps: async () => {},
}));
vi.mock("../../conquest/handmade/library", () => ({
  removeHandmadeMap: (id: string) => h.removeMap(id),
}));
vi.mock("../../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: [], loading: false, error: null }),
}));
vi.mock("../../conquest/bindings", () => ({
  conquestDelete: (a: { id: string }) => {
    h.calls.push(`delete-map:${a.id}`);
    return h.conquestDelete();
  },
}));
vi.mock("../../conquest/challenge", () => ({
  encodeConquestChallenge: (g: { id: string }) =>
    g.id.startsWith("gen") ? "CODE" : null,
}));
vi.mock("../../challenge/challengeMode", () => ({
  challengeMode: () => h.kind,
}));
vi.mock("../../notify/notify", () => ({
  notify: async (n: { title: string }) => {
    h.notified.push(n.title);
  },
}));
vi.mock("../../profile/hidden", () => ({
  isProfileHidden: (id: string) => h.hidden.has(id),
}));
vi.mock("../../play/config", () => ({
  usePlayReadiness: () => ({
    target: { enginePath: "/e", dataDir: "/d" },
    state: h.state,
    scanErrors: [],
    scanFailure: null,
    hasGames: true,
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
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => h.recordHub }));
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
  useMapExport: () => ({
    run: (m: { id: string }) => h.exportRun(m.id),
    busy: false,
    failure: null,
  }),
  MapExportFailureBanner: () => null,
}));
vi.mock("../../conquest/pages/components/ConquestShare", () => ({
  GalaxyChallengeShare: () => <div data-testid="share-galaxy" />,
  HandmadeChallengeShare: () => <div data-testid="share-map" />,
}));
vi.mock("../../runlite/pages/components/RunShare", () => ({
  RunChallengeShare: () => <div data-testid="share-run" />,
}));
vi.mock("../../conquest/pages/components/GenerateGalaxyForm", () => ({
  GenerateGalaxyForm: ({ initialGameName }: { initialGameName?: string }) => (
    <div data-testid="generate" data-game={initialGameName} />
  ),
}));
vi.mock("../../conquest/pages/components/ConquestImportChallengeForm", () => ({
  ConquestImportChallengeForm: ({
    initialCode,
    onImported,
  }: {
    initialCode?: string;
    onImported: (id: string) => void;
  }) => (
    <div data-testid="import-conquest" data-code={initialCode}>
      <button type="button" onClick={() => onImported("g9")}>
        Finish conquest
      </button>
    </div>
  ),
}));
vi.mock("../../runlite/pages/components/ImportChallengeForm", () => ({
  ImportChallengeForm: ({
    initialCode,
    onImported,
  }: {
    initialCode?: string;
    onImported: (id: string) => void;
  }) => (
    <div data-testid="import-warpath" data-code={initialCode}>
      <button type="button" onClick={() => onImported("r9")}>
        Finish warpath
      </button>
    </div>
  ),
}));
vi.mock("../../runlite/pages/components/RunSetupForm", () => ({
  RunSetupForm: ({
    initialGameName,
    initialMapId,
  }: {
    initialGameName?: string;
    initialMapId?: string;
  }) => (
    <div
      data-testid="setup"
      data-game={initialGameName}
      data-map={initialMapId}
    />
  ),
}));
vi.mock("../../conquest/pages/components/ImportMapForm", () => ({
  ImportMapForm: ({ onOpenMap }: { onOpenMap: (id: string) => void }) => (
    <button type="button" onClick={() => onOpenMap("m9")}>
      Open map
    </button>
  ),
}));
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => <div data-testid="new-map" />,
}));

import OperationsPage from "./OperationsPage";

const NOW = "2026-02-01T00:00:00Z";

function galaxy(
  id: string,
  title: string,
  more: { source?: "local" | "bundled"; game?: string } = {},
): LoadedGalaxy {
  return {
    source: more.source ?? "local",
    galaxy: {
      id,
      title,
      type: "conquest-galaxy",
      game: { shortname: more.game ?? "SF" },
      playerFactionId: "me",
      factions: [
        { id: "me", name: "Reds", color: "#f00" },
        { id: "them", name: "Blues", color: "#00f" },
      ],
      nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }],
      links: [],
      updatedAt: "2026-01-01T00:00:00Z",
    } as unknown as GalaxyDoc,
  };
}

function conquest(
  status: ConquestState["status"],
  more: Partial<ConquestState> = {},
): ConquestState {
  return {
    status,
    turn: 4,
    playerFactionId: "me",
    owners: { a: "me", b: "me", c: "them" },
    incursions: [],
    updatedAt: NOW,
    ...more,
  } as unknown as ConquestState;
}

function run(
  name: string,
  status: "active" | "won" | "lost",
  game = "SF",
): RogueliteRun {
  return {
    name,
    updatedAt: NOW,
    settings: { game: { shortname: game } },
    nodes: [{ col: 0 }, { col: 3 }, { col: 6 }],
    progress: {
      status,
      hull: 30,
      maxHull: 40,
      salvage: 12,
      visited: ["n0"],
    },
  } as unknown as RogueliteRun;
}

function handmade(
  id: string,
  title: string,
  more: Partial<HandmadeMapSummary> = {},
): HandmadeMapSummary {
  return {
    id,
    title,
    game: { shortname: "SF" },
    source: "imported",
    kind: "land",
    warpath: false,
    conquest: true,
    ...more,
  };
}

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

const address = () => screen.getByTestId("address").textContent ?? "";
const stage = () =>
  within(screen.getByRole("heading", { level: 2 }).closest("section") as never);
const stageTitle = () => screen.getByRole("heading", { level: 2 }).textContent;
/** The stage's buttons and links, by their text, in order. */
const buttons = () =>
  [
    ...(
      screen.getByRole("heading", { level: 2 }).closest("section") as Element
    ).querySelectorAll("a, button"),
  ].map((el) => el.textContent);
const href = (name: string) =>
  stage().queryByRole("link", { name })?.getAttribute("href");
const shelf = () => within(screen.getByRole("list", { name: "Operations" }));
const card = (name: string | RegExp) => shelf().getByRole("button", { name });

function openMenu(name: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
}

/** Press Import, then show the drawer it opened beside the page. */
function openImport() {
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  return render(<>{h.drawers.at(-1)?.content}</>);
}

/** Paste `code` into the open Import drawer and press its Import challenge. */
async function pasteCode(code: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: code } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Import challenge" }));
  });
}

beforeEach(() => {
  h.galaxies = [];
  h.conquests = {};
  h.runs = {};
  h.maps = [];
  h.hidden = new Set();
  h.state = "ready";
  h.drawers = [];
  h.kind = null;
  h.notified = [];
  h.recordHub.mockClear();
  h.calls = [];
  h.saveFor.mockClear();
  h.deleteRun.mockClear();
  h.conquestDelete.mockClear();
  h.removeMap.mockClear();
  h.exportRun.mockClear();
});
afterEach(cleanup);

describe("when there is nothing to show", () => {
  it("says what each mode is and offers New operation", () => {
    show();
    expect(stage().getByText("Hold the map. Take every capital.")).toBeTruthy();
    expect(stage().getByText("Cross it once. No way back.")).toBeTruthy();
    expect(stage().getByRole("button", { name: "New operation" })).toBeTruthy();
  });

  it("offers New conquest, New warpath and Draw a map in the menu", () => {
    show();
    openMenu("New operation");
    expect(screen.getByRole("menuitem", { name: "New conquest" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "New warpath" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Draw a map" })).toBeTruthy();
  });

  it("opens the drawer each menu entry opened on the old pages", () => {
    show();
    openMenu("New operation");
    fireEvent.click(screen.getByRole("menuitem", { name: "New conquest" }));
    expect(h.drawers.at(-1)?.title).toBe("Generate a map");
    openMenu("New operation");
    fireEvent.click(screen.getByRole("menuitem", { name: "New warpath" }));
    expect(h.drawers.at(-1)?.title).toBe("New warpath");
    openMenu("New operation");
    fireEvent.click(screen.getByRole("menuitem", { name: "Draw a map" }));
    expect(h.drawers.at(-1)?.title).toBe("Custom map");
  });

  it("says a game is needed when there is none", () => {
    h.state = "empty";
    show();
    expect(screen.getByText("Operations need a game installed")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });
});

describe("the stage for a conquest", () => {
  it("in progress: its facts, a bar of territory and Continue, Share, Abandon", () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = {
      "gen-1": conquest("active", {
        incursions: [{ nodeId: "a", factionId: "them", expiresOnTurn: 6 }],
      }),
    };
    show();

    expect(stageTitle()).toBe("Wrenmoor");
    expect(stage().getByText("Turn 4")).toBeTruthy();
    expect(stage().getByText("4 systems")).toBeTruthy();
    expect(
      stage().getByText("Under attack. 2 turns left to answer."),
    ).toBeTruthy();
    expect(stage().getByText(/Reds/)).toBeTruthy();
    expect(stage().getByText(/Blues/)).toBeTruthy();
    expect(buttons()).toEqual(["Continue", "Share", "Abandon"]);
    expect(href("Continue")).toBe("/operations/conquest/gen-1");
  });

  it("reads a save that has no incursion list", () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = {
      "gen-1": conquest("active", { incursions: undefined } as never),
    };
    show();
    expect(stageTitle()).toBe("Wrenmoor");
    expect(stage().queryByText(/Under attack/)).toBeNull();
  });

  it("not started: Start, Share and Delete", () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    show();
    expect(stage().getByText("2 factions")).toBeTruthy();
    expect(buttons()).toEqual(["Start", "Share", "Delete"]);
    expect(card("Wrenmoor, Not started")).toBeTruthy();
  });

  it("won: the result and View, Share, Delete", () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = { "gen-1": conquest("won") };
    show();
    expect(stage().getByText("Conquered on turn 4")).toBeTruthy();
    expect(buttons()).toEqual(["View", "Share", "Delete"]);
  });

  it("lost: the result and View, Share, Delete", () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = { "gen-1": conquest("lost") };
    show();
    expect(stage().getByText("Defeated on turn 4")).toBeTruthy();
    expect(buttons()).toEqual(["View", "Share", "Delete"]);
  });

  it("a bundled map has no Share and no Delete", () => {
    h.galaxies = [galaxy("sol", "Sol", { source: "bundled" })];
    show();
    expect(buttons()).toEqual(["Start"]);
  });

  it("a finished conquest on a bundled map can still be abandoned", () => {
    h.galaxies = [galaxy("sol", "Sol", { source: "bundled" })];
    h.conquests = { sol: conquest("won") };
    show();
    expect(buttons()).toEqual(["View", "Abandon"]);
  });

  it("counts only the locations the player has seen under fog of war", () => {
    const loaded = galaxy("gen-1", "Wrenmoor");
    (loaded.galaxy as unknown as { rules: object }).rules = { fogOfWar: true };
    h.galaxies = [loaded];
    h.conquests = { "gen-1": conquest("active", { revealed: ["a", "c"] }) };
    show();
    // "Reds 1" and "Blues 1" are the two seen, and the map's own tally agrees.
    expect(stage().getByText(/Reds/).textContent).toContain("1");
    expect(stage().getByText(/Blues/).textContent).toContain("1");
  });

  it("deleting a finished one removes its save, then its map", async () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = { "gen-1": conquest("won") };
    h.saveFor.mockImplementation(async () => {
      h.calls.push("save");
    });
    show();
    fireEvent.click(stage().getByRole("button", { name: "Delete" }));
    expect(screen.getByText("Delete Wrenmoor?")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete map" }));
    });
    expect(h.calls).toEqual(["save", "delete-map:gen-1"]);
  });

  it("abandoning clears the save and keeps the map", async () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = { "gen-1": conquest("active") };
    show();
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Abandon conquest" }));
    });
    expect(h.saveFor).toHaveBeenCalledWith("gen-1", undefined);
    expect(h.conquestDelete).not.toHaveBeenCalled();
  });

  it("says so when an abandon fails", async () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    h.conquests = { "gen-1": conquest("active") };
    h.saveFor.mockRejectedValueOnce(new Error("disk full"));
    show();
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Abandon conquest" }));
    });
    expect(screen.getByRole("alert").textContent).toMatch(
      /The conquest was not abandoned.*disk full/,
    );
  });

  it("Share opens the challenge drawer", () => {
    h.galaxies = [galaxy("gen-1", "Wrenmoor")];
    show();
    fireEvent.click(stage().getByRole("button", { name: "Share" }));
    expect(h.drawers.at(-1)?.title).toBe("Share challenge");
  });
});

describe("the stage for a warpath run", () => {
  it("in progress: sector, health, salvage and Continue, Share, Abandon", () => {
    h.runs = { r1: run("Kestrel Reach", "active") };
    show();
    expect(stageTitle()).toBe("Kestrel Reach");
    expect(stage().getByText("Sector 0 of 6")).toBeTruthy();
    expect(stage().getByText("Health 30 of 40")).toBeTruthy();
    expect(stage().getByText("Salvage 12")).toBeTruthy();
    expect(buttons()).toEqual(["Continue", "Share", "Abandon"]);
    expect(href("Continue")).toBe("/operations/warpath/r1");
  });

  it("names the planet of a run across generated land", () => {
    const land = run("Kestrel Reach", "active");
    (land.settings as unknown as { map: object }).map = {
      source: "generated",
      planet: "volcanic",
    };
    h.runs = { r1: land };
    show();
    expect(stage().getByText("Volcanic")).toBeTruthy();
  });

  it("finished: the result and View, Share, Abandon", () => {
    h.runs = { r1: run("Kestrel Reach", "lost") };
    show();
    expect(stage().getByText("Ended at sector 0 of 6")).toBeTruthy();
    expect(buttons()).toEqual(["View", "Share", "Abandon"]);
  });

  it("abandoning deletes the run", async () => {
    h.runs = { r1: run("Kestrel Reach", "active") };
    show();
    fireEvent.click(stage().getByRole("button", { name: "Abandon" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Abandon warpath" }));
    });
    expect(h.deleteRun).toHaveBeenCalledWith("r1");
  });
});

describe("the stage for a hand-made map", () => {
  it("an imported map with no conquest: Start conquest, Edit, Export, Remove", () => {
    h.maps = [handmade("m1", "Two Shores", { description: "A strait." })];
    show();
    expect(stageTitle()).toBe("Two Shores");
    expect(stage().getByText("A strait.")).toBeTruthy();
    expect(buttons()).toEqual([
      "Start conquest",
      "Edit map",
      "Export",
      "Remove",
    ]);
    expect(href("Start conquest")).toBe("/operations/conquest/m1");
    expect(href("Edit map")).toBe("/map-editor/m1");
  });

  it("Export runs the export for the map", () => {
    h.maps = [handmade("m1", "Two Shores")];
    show();
    fireEvent.click(stage().getByRole("button", { name: "Export" }));
    expect(h.exportRun).toHaveBeenCalledWith("m1");
  });

  it("Remove deletes the imported map after a confirm", async () => {
    h.maps = [handmade("m1", "Two Shores")];
    show();
    fireEvent.click(stage().getByRole("button", { name: "Remove" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove map" }));
    });
    expect(h.removeMap).toHaveBeenCalledWith("m1");
  });

  it("with a conquest in progress: its progress, Continue, Share and Abandon in place of Remove", () => {
    h.maps = [handmade("m1", "Two Shores")];
    h.conquests = { m1: conquest("active") };
    show();
    expect(stage().getByText("Turn 4")).toBeTruthy();
    expect(buttons()).toEqual([
      "Continue",
      "Share",
      "Edit map",
      "Export",
      "Abandon",
    ]);
  });

  it("a map a run can cross also has Start warpath, which opens the setup on the map", () => {
    h.maps = [handmade("m1", "Two Shores", { warpath: true })];
    show();
    expect(buttons()).toContain("Start warpath");
    fireEvent.click(stage().getByRole("button", { name: "Start warpath" }));
    expect(h.drawers.at(-1)?.title).toBe("New warpath");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(screen.getByTestId("setup").getAttribute("data-map")).toBe("m1");
  });

  it("turns Start conquest off on a map with no enemy capital, and says why", () => {
    h.maps = [handmade("m1", "Two Shores", { conquest: false })];
    show();
    const start = stage().getByRole("button", { name: "Start conquest" });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(
      stage().getByText(/needs a second faction with a capital/),
    ).toBeTruthy();
  });

  it("a bundled map has no Edit, Export or Remove", () => {
    h.maps = [handmade("m1", "Two Shores", { source: "bundled" })];
    show();
    expect(buttons()).toEqual(["Start conquest"]);
  });

  it("a map a game carries is tagged From the game", () => {
    h.maps = [handmade("m1", "Two Shores", { source: "game" })];
    show();
    expect(stage().getByText("From the game")).toBeTruthy();
  });

  it("with the map editor hidden there is no Edit map and no Draw a map", () => {
    h.hidden = new Set(["conquest.mapEditor"]);
    h.maps = [handmade("m1", "Two Shores")];
    show();
    expect(buttons()).not.toContain("Edit map");
    openMenu("New operation");
    expect(screen.queryByRole("menuitem", { name: "Draw a map" })).toBeNull();
  });
});

describe("the stage for a lost map", () => {
  it("says why and offers only Abandon", () => {
    h.conquests = {
      m9: conquest("active", {
        handmade: { mapId: "m9", title: "Gone Strait", battles: {} },
      } as never),
    };
    show();
    expect(stageTitle()).toBe("Gone Strait");
    expect(stage().getByText(/no longer installed/)).toBeTruthy();
    expect(buttons()).toEqual(["Abandon"]);
  });
});

describe("the shelf", () => {
  it("opens on the operation in progress that was played last", () => {
    h.galaxies = [galaxy("a", "Older"), galaxy("b", "Newer")];
    h.conquests = {
      a: conquest("active", { updatedAt: "2026-01-05T00:00:00Z" }),
      b: conquest("active", { updatedAt: "2026-01-09T00:00:00Z" }),
    };
    show();
    expect(stageTitle()).toBe("Newer");
    expect(address()).toContain("op=conquest%3Ab");
  });

  it("opens on the first card when nothing is in progress", () => {
    h.galaxies = [galaxy("a", "Alpha"), galaxy("b", "Beta")];
    show();
    expect(stageTitle()).toBe("Alpha");
  });

  it("opens on the card the address names", () => {
    h.galaxies = [galaxy("a", "Alpha"), galaxy("b", "Beta")];
    show("/operations?op=conquest%3Ab");
    expect(stageTitle()).toBe("Beta");
  });

  it("selects a card by clicking it, keeping the address in step", () => {
    h.galaxies = [galaxy("a", "Alpha"), galaxy("b", "Beta")];
    show();
    fireEvent.click(card("Beta, Not started"));
    expect(stageTitle()).toBe("Beta");
    expect(address()).toContain("op=conquest%3Ab");
  });

  it("moves the selection with Left and Right, and presses the first button on Enter", () => {
    h.galaxies = [galaxy("a", "Alpha"), galaxy("b", "Beta")];
    show();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(stageTitle()).toBe("Beta");
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(stageTitle()).toBe("Alpha");
    // Not past either end.
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(stageTitle()).toBe("Alpha");

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "Enter" });
    // Enter pressed Start on the selected card, which opens its map.
    expect(address()).toBe("/operations/conquest/b");
  });
});

describe("the switcher", () => {
  it("is not shown with one game", () => {
    h.galaxies = [galaxy("a", "Alpha")];
    show();
    expect(screen.queryByRole("group", { name: "Games" })).toBeNull();
  });

  it("is shown with two, and a game selects its first card", () => {
    h.galaxies = [galaxy("a", "Alpha"), galaxy("z", "Zulu", { game: "BAR" })];
    show();
    const games = within(screen.getByRole("group", { name: "Games" }));
    expect(games.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(games.getByRole("button", { name: /BAR/ }));
    expect(stageTitle()).toBe("Zulu");
    fireEvent.click(games.getByRole("button", { name: /SF/ }));
    expect(stageTitle()).toBe("Alpha");
  });

  it("marks a game with something in progress", () => {
    h.galaxies = [galaxy("a", "Alpha"), galaxy("z", "Zulu", { game: "BAR" })];
    h.conquests = { z: conquest("active") };
    show();
    const games = within(screen.getByRole("group", { name: "Games" }));
    expect(
      within(games.getByRole("button", { name: /BAR/ })).getByText(
        "In progress",
      ),
    ).toBeTruthy();
    expect(
      within(games.getByRole("button", { name: /SF/ })).queryByText(
        "In progress",
      ),
    ).toBeNull();
  });
});

describe("the filters", () => {
  beforeEach(() => {
    h.galaxies = [galaxy("a", "Alpha")];
    h.runs = { r1: run("Kestrel Reach", "active") };
    h.maps = [handmade("m1", "Two Shores")];
  });

  const chip = (name: string) =>
    within(screen.getByRole("group", { name: "Show" })).getByRole("button", {
      name,
    });
  const titles = () =>
    shelf()
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);

  it("shows everything under All", () => {
    show();
    expect(titles()).toHaveLength(4);
  });

  it("narrows to Conquest, Warpath and Your maps, and writes the mode", () => {
    show();
    fireEvent.click(chip("Conquest"));
    expect(address()).toContain("mode=conquest");
    expect(titles().filter((t) => /Kestrel/.test(t))).toHaveLength(0);
    expect(titles().filter((t) => /Alpha/.test(t))).toHaveLength(1);

    fireEvent.click(chip("Warpath"));
    expect(address()).toContain("mode=warpath");
    expect(titles().filter((t) => /Alpha/.test(t))).toHaveLength(0);
    expect(titles().filter((t) => /Kestrel/.test(t))).toHaveLength(1);

    fireEvent.click(chip("Your maps"));
    expect(address()).toContain("mode=maps");
    expect(titles().filter((t) => /Two Shores/.test(t))).toHaveLength(1);
    expect(titles().filter((t) => /Alpha|Kestrel/.test(t))).toHaveLength(0);

    fireEvent.click(chip("All"));
    expect(address()).not.toContain("mode=");
  });

  it("opens on a filter named in the address", () => {
    show("/operations?mode=warpath");
    expect(chip("Warpath").getAttribute("aria-pressed")).toBe("true");
    expect(stageTitle()).toBe("Kestrel Reach");
  });
});

describe("a mode a distribution hides", () => {
  beforeEach(() => {
    h.galaxies = [galaxy("a", "Alpha")];
    h.runs = { r1: run("Kestrel Reach", "active") };
  });
  const chips = () =>
    within(screen.getByRole("group", { name: "Show" }))
      .getAllByRole("button")
      .map((b) => b.textContent);

  it("Conquest hidden: no conquest cards, no chip, no New conquest", () => {
    h.hidden = new Set(["conquest.list"]);
    show("/operations?mode=conquest");
    expect(stageTitle()).toBe("Kestrel Reach");
    expect(shelf().queryByRole("button", { name: /Alpha/ })).toBeNull();
    expect(chips()).toEqual(["All", "Your maps"]);
    openMenu("New operation");
    expect(screen.queryByRole("menuitem", { name: "New conquest" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "New warpath" })).toBeTruthy();
  });

  it("Warpath hidden: the same for warpath", () => {
    h.hidden = new Set(["runlite.list"]);
    show();
    expect(stageTitle()).toBe("Alpha");
    expect(shelf().queryByRole("button", { name: /Kestrel/ })).toBeNull();
    expect(chips()).toEqual(["All", "Your maps"]);
    openMenu("New operation");
    expect(screen.getByRole("menuitem", { name: "New conquest" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "New warpath" })).toBeNull();
  });

  it("Conquest hidden: a hand-made map offers no Start conquest and no second faction line", () => {
    h.hidden = new Set(["conquest.list"]);
    h.galaxies = [];
    h.runs = {};
    h.maps = [
      handmade("m1", "Two Shores", { conquest: true, warpath: true }),
      handmade("m2", "No Capital", { conquest: false, warpath: true }),
    ];
    show("/operations?op=map%3Am1");
    expect(buttons()).not.toContain("Start conquest");
    expect(buttons()).toContain("Start warpath");
    fireEvent.click(card(/No Capital/));
    expect(buttons()).not.toContain("Start conquest");
    expect(
      stage().queryByText(/Start conquest needs a second faction/),
    ).toBeNull();
  });

  it("Warpath hidden: a hand-made map offers no Start warpath", () => {
    h.hidden = new Set(["runlite.list"]);
    h.galaxies = [];
    h.runs = {};
    h.maps = [handmade("m1", "Two Shores", { conquest: true, warpath: true })];
    show();
    expect(buttons()).toContain("Start conquest");
    expect(buttons()).not.toContain("Start warpath");
  });

  it("Conquest hidden: Open map after a map import opens the map on this page", async () => {
    h.hidden = new Set(["conquest.list"]);
    h.maps = [handmade("m9", "Two Shores", { warpath: true })];
    vi.mocked(open).mockResolvedValue("/maps/two-shores.zip");
    show();
    openImport();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Import a map zip…" }),
      );
    });
    fireEvent.click(await screen.findByRole("button", { name: "Open map" }));
    expect(address()).toBe("/operations?op=map%3Am9");
  });

  it("both modes hidden: there is no Import button", () => {
    h.hidden = new Set(["conquest.list", "runlite.list"]);
    show();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("a hidden mode's explanation is left off the empty page", () => {
    h.galaxies = [];
    h.runs = {};
    h.hidden = new Set(["runlite.list"]);
    show();
    expect(stage().getByText("Hold the map. Take every capital.")).toBeTruthy();
    expect(stage().queryByText("Cross it once. No way back.")).toBeNull();
  });
});

describe("the starts that land on the page", () => {
  it("?game and mode=warpath opens New warpath with the game chosen", () => {
    show("/operations?game=BAR&mode=warpath");
    expect(h.drawers.at(-1)?.title).toBe("New warpath");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(screen.getByTestId("setup").getAttribute("data-game")).toBe("BAR");
    // The game is spent, and the filter stays.
    expect(address()).toBe("/operations?mode=warpath");
  });

  it("?game and mode=conquest opens Generate a map with the game chosen", () => {
    show("/operations?game=BAR&mode=conquest");
    expect(h.drawers.at(-1)?.title).toBe("Generate a map");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(screen.getByTestId("generate").getAttribute("data-game")).toBe(
      "BAR",
    );
  });

  it("?game alone opens the New operation menu", () => {
    show("/operations?game=BAR");
    expect(h.drawers).toHaveLength(0);
    expect(screen.getByRole("menuitem", { name: "New conquest" })).toBeTruthy();
  });

  it("?import opens the Import drawer with the code filled in and read", async () => {
    h.kind = "conquest";
    show("/operations?import=abc");
    expect(h.drawers.at(-1)?.title).toBe("Import");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(
      (await screen.findByTestId("import-conquest")).getAttribute("data-code"),
    ).toBe("abc");
    // The code is spent, so a reload does not import it again.
    expect(address()).toBe("/operations");
  });

  it("?import with a warpath code opens the warpath importer", async () => {
    h.kind = "warpath";
    show("/operations?import=abc");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(
      (await screen.findByTestId("import-warpath")).getAttribute("data-code"),
    ).toBe("abc");
  });

  it("?import for a hidden mode opens the drawer and refuses the code there", async () => {
    h.kind = "warpath";
    h.hidden = new Set(["runlite.list"]);
    show("/operations?import=abc");
    render(<>{h.drawers.at(-1)?.content}</>);
    expect(await screen.findByText(/does not offer Warpath/)).toBeTruthy();
    expect(screen.queryByTestId("import-warpath")).toBeNull();
  });

  it("?import with ?hub records the hub item against the import, then selects the card", async () => {
    h.kind = "conquest";
    h.galaxies = [galaxy("g9", "Nine")];
    show("/operations?import=abc&hub=item-1");
    render(<>{h.drawers.at(-1)?.content}</>);
    fireEvent.click(
      await screen.findByRole("button", { name: "Finish conquest" }),
    );
    expect(h.recordHub).toHaveBeenCalledWith(
      "item-1",
      ["g9"],
      "/operations/conquest/g9",
    );
    expect(address()).toBe("/operations?op=conquest%3Ag9");
  });
});

describe("the Import drawer", () => {
  beforeEach(() => {
    h.galaxies = [galaxy("g9", "Nine")];
    h.runs = { r9: run("Kestrel Reach", "active") };
  });

  it("imports a conquest code and selects its card", async () => {
    h.kind = "conquest";
    show();
    openImport();
    await pasteCode("conquest-code");
    expect(
      screen.getByTestId("import-conquest").getAttribute("data-code"),
    ).toBe("conquest-code");
    fireEvent.click(screen.getByRole("button", { name: "Finish conquest" }));
    expect(address()).toBe("/operations?op=conquest%3Ag9");
    expect(stageTitle()).toBe("Nine");
  });

  it("imports a warpath code and selects its card", async () => {
    h.kind = "warpath";
    show();
    openImport();
    await pasteCode("warpath-code");
    expect(screen.getByTestId("import-warpath").getAttribute("data-code")).toBe(
      "warpath-code",
    );
    fireEvent.click(screen.getByRole("button", { name: "Finish warpath" }));
    expect(address()).toBe("/operations?op=warpath%3Ar9");
    expect(stageTitle()).toBe("Kestrel Reach");
  });

  it("cuts a line of text off the end of a shared code", async () => {
    h.kind = "conquest";
    show();
    openImport();
    await pasteCode("cbz1.abc\nShared from coilbox");
    expect(
      screen.getByTestId("import-conquest").getAttribute("data-code"),
    ).toBe("cbz1.abc");
  });

  it.each([
    ["conquest", "conquest.list", /does not offer Conquest/],
    ["warpath", "runlite.list", /does not offer Warpath/],
  ] as const)(
    "refuses a %s code when that mode is hidden",
    async (kind, hiddenId, message) => {
      h.kind = kind;
      h.hidden = new Set([hiddenId]);
      show();
      openImport();
      await pasteCode("code");
      expect(screen.getByText(message)).toBeTruthy();
      expect(screen.queryByTestId(`import-${kind}`)).toBeNull();
    },
  );

  it("refuses text that is not a code with the message it always had", async () => {
    h.kind = null;
    show();
    openImport();
    await pasteCode("hello");
    expect(
      screen.getByText("That challenge code is corrupted or incomplete."),
    ).toBeTruthy();
    expect(screen.queryByTestId("import-conquest")).toBeNull();
    expect(screen.queryByTestId("import-warpath")).toBeNull();
  });

  it("offers a challenge file and a map zip beside the code", () => {
    show();
    openImport();
    expect(
      screen.getByRole("button", { name: "Import from file…" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Import a map zip…" }),
    ).toBeTruthy();
  });

  it("is one button, not a menu", () => {
    show();
    expect(screen.queryByRole("menuitem")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(h.drawers).toHaveLength(1);
  });
});

describe("while it loads", () => {
  it("shows no stage", () => {
    h.state = "finding-engine";
    show();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });
});
