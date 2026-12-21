// @vitest-environment happy-dom
/**
 * The Save games page (issue #6379): what the stage says for each kind of save,
 * the switcher, the keyboard, the address, Resume, Delete and the empty page.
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
import { useState } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaveFile, SaveSide } from "../../content/bindings";
import type { SaveRecord } from "../bindings";
import { savedAt } from "../saveFacts";
import { buildSaveCards, type FolderSaves, groupSaves } from "../saves";

const h = vi.hoisted(() => ({
  folders: [] as { folder: string; saves: unknown[] }[],
  records: [] as unknown[],
  ready: true,
  error: null as string | null,
  running: false,
  logo: undefined as unknown,
  roots: [] as {
    path: string;
    engines: {
      executable: string;
      version: string;
      syncVersion?: string;
    }[];
  }[],
  preferred: null as unknown,
  scan: { games: [] as string[], maps: [] as string[] },
  conclusion: null as unknown,
  canDownload: true,
  ensureContent: vi.fn(),
  refreshed: 0,
  launchSave: vi.fn(),
  deleteSave: vi.fn(),
  widgetInstalled: false,
  widgetInstall: vi.fn(),
  revealItemInDir: vi.fn(async (_path: string) => {}),
}));

vi.mock("../useSaveCards", () => ({
  useSaveCards: () => {
    // A new read for each refresh, as the real hook has.
    const [, setReads] = useState(0);
    const folders = h.folders as FolderSaves<SaveFile>[];
    return {
      groups: groupSaves(buildSaveCards(folders, h.records as SaveRecord[])),
      loading: false,
      error: h.error,
      ready: h.ready,
      refresh: async () => {
        h.refreshed += 1;
        setReads((n) => n + 1);
      },
    };
  },
}));
vi.mock("../PlayProvider", () => ({
  usePlay: () => ({ running: h.running, launchSave: h.launchSave }),
}));
vi.mock("../config", () => ({
  usePreferredTarget: () => ({
    target: h.preferred,
    targets: h.roots.flatMap((r) =>
      r.engines.map((e) => ({
        enginePath: e.executable.replace(/\/spring$/, ""),
        executable: e.executable,
        dataDir: r.path,
        engineVersion: e.syncVersion ?? e.version,
        syncVersion: e.syncVersion,
      })),
    ),
    loading: false,
    refresh: async () => {},
  }),
}));
vi.mock("../LaunchContentProvider", () => ({
  useLaunchContent: () => ({ ensureContent: h.ensureContent }),
}));
vi.mock("../useEngineConfirmation", () => ({
  useEngineConfirmation: (_requirements: unknown, targets: unknown) => ({
    conclusion: h.conclusion,
    confirming: false,
    targets,
    reading: undefined,
  }),
}));
vi.mock("../../content/useResolveContent", () => ({
  useResolveContent: () => ({
    loading: false,
    canDownload: () => h.canDownload,
  }),
}));
vi.mock("../../downloads/config", () => ({
  useWriteRoot: () => ({ loading: false, path: "/w" }),
}));
vi.mock("../../downloads/DownloadQueueProvider", () => ({
  useDownloadComplete: () => {},
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({
    data: {
      games: h.scan.games.map((name) => ({
        name,
        primaryArchive: { name: "archive" },
      })),
      maps: h.scan.maps.map((name) => ({ name })),
    },
  }),
}));
vi.mock("../../content/bindings", async (importActual) => ({
  ...(await importActual<object>()),
  contentDeleteSave: (a: { path: string }) => h.deleteSave(a),
  contentWidgetStatus: async () => ({
    installed: h.widgetInstalled,
    current: h.widgetInstalled,
    files: [],
    stale: [],
  }),
  contentWidgetInstall: (a: { rootPath: string; widget: string }) =>
    h.widgetInstall(a),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({
  revealItemInDir: (path: string) => h.revealItemInDir(path),
}));
vi.mock("../../factions/logos", () => ({ useFactionLogo: () => h.logo }));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("./components/saves/useSavePicture", () => ({
  useSavePicture: () => ({ url: "map.png", map: true }),
}));
vi.mock("./components/saves/SaveBackdrop", () => ({
  SaveBackdrop: () => null,
}));
vi.mock("@/components/GameIcon", () => ({
  GameIcon: ({ name }: { name: string }) => (
    <span data-testid="game-icon" data-name={name} />
  ),
}));

import SavegamesPage from "./SavegamesPage";

const MF = "Metal Factions v2.58";
const SF = "Splinter Faction 0.2.08";

const side = (over: Partial<SaveSide> = {}): SaveSide => ({
  name: "Tom",
  ai: false,
  team: 0,
  allyTeam: 0,
  ...over,
});

const you = side({ side: "Loz", rgbColor: [1, 0, 0] });
const ally = side({
  name: "Bot A",
  ai: true,
  team: 1,
  allyTeam: 0,
  side: "Armada",
  rgbColor: [0, 1, 0],
});
const enemy = side({
  name: "Bot B",
  ai: true,
  team: 2,
  allyTeam: 1,
  side: "Cortex",
  rgbColor: [0, 0, 1],
});

function file(path: string, over: Partial<SaveFile> = {}): SaveFile {
  return {
    filename: path.split("/").pop() ?? path,
    path,
    sizeBytes: 100,
    modifiedMs: 1000,
    mapName: "Tumult",
    gameType: MF,
    format: "ssf",
    engineVersion: "2026.11.08",
    sides: [you, ally, enemy],
    youTeam: 0,
    ...over,
  };
}

function record(save: SaveFile, over: Partial<SaveRecord> = {}): SaveRecord {
  return {
    path: save.path,
    sizeBytes: save.sizeBytes,
    modifiedMs: save.modifiedMs,
    seconds: 2400,
    matchId: `run:${save.path}`,
    kind: "skirmish",
    screen: "/play/skirmish",
    engineVersion: "2026.11.08",
    ...over,
  };
}

/** One content folder holding these saves, each recorded unless it says not. */
function load(
  folder: string,
  saves: SaveFile[],
  records: SaveRecord[] = saves.map((s) => record(s)),
) {
  h.folders.push({ folder, saves });
  h.records.push(...records);
}

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function show(at = "/play/savegames") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Address />
      <Routes>
        <Route path="/play/savegames" element={<SavegamesPage />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const address = () =>
  decodeURIComponent(screen.getByTestId("address").textContent ?? "");
const stageEl = () =>
  screen.getByRole("heading", { level: 2 }).closest("section") as HTMLElement;
const stage = () => within(stageEl());
const shelf = () => within(screen.getByRole("list", { name: "Saved games" }));
const card = (name: string | RegExp) => shelf().getByRole("button", { name });
const selectedCard = () =>
  shelf()
    .getAllByRole("button")
    .find((b) => b.getAttribute("aria-current"))
    ?.getAttribute("aria-label");
const stageButtons = () =>
  [...stageEl().querySelectorAll("button")].map((b) => b.textContent);

beforeEach(() => {
  h.folders = [];
  h.records = [];
  h.ready = true;
  h.error = null;
  h.running = false;
  h.logo = undefined;
  h.refreshed = 0;
  h.roots = [
    {
      path: "/d",
      engines: [
        {
          executable: "/d/e/spring",
          version: "2026.11.08",
          syncVersion: "2026.11.08",
        },
      ],
    },
    {
      path: "/b",
      engines: [
        {
          executable: "/b/old/spring",
          version: "2025.01.01",
          syncVersion: "2025.01.01",
        },
        {
          executable: "/b/new/spring",
          version: "2026.11.08",
          syncVersion: "2026.11.08",
        },
      ],
    },
  ];
  h.preferred = {
    enginePath: "/d/e",
    executable: "/d/e/spring",
    dataDir: "/d",
    engineVersion: "2026.11.08",
    syncVersion: "2026.11.08",
  };
  h.scan = {
    games: [MF, SF],
    maps: ["Tumult", "Comet Catcher", "Isthmus", "Other"],
  };
  h.conclusion = null;
  h.canDownload = true;
  h.ensureContent.mockReset();
  h.launchSave.mockReset();
  h.launchSave.mockResolvedValue({ exitCode: 0 });
  h.widgetInstalled = false;
  h.widgetInstall.mockReset();
  h.widgetInstall.mockImplementation(async () => {
    h.widgetInstalled = true;
    return { written: [] };
  });
  h.revealItemInDir.mockReset();
  h.revealItemInDir.mockResolvedValue(undefined);
  h.deleteSave.mockReset();
  h.deleteSave.mockImplementation(async ({ path }: { path: string }) => {
    for (const f of h.folders) {
      f.saves = f.saves.filter((s) => (s as SaveFile).path !== path);
    }
  });
});
afterEach(cleanup);

describe("the stage", () => {
  it("shows a game the player played: faction, time, allies, enemies and when it was saved", () => {
    const s = file("/d/Saves/a.ssf", { modifiedMs: 5000 });
    load("/d", [s]);
    show();
    expect(stage().getByRole("heading", { level: 2 }).textContent).toBe(
      "Tumult",
    );
    expect(stage().getByText("Loz · 40 minutes in")).toBeTruthy();
    expect(stage().getByText("with").parentElement?.textContent).toContain(
      "Armada",
    );
    expect(stage().getByText("against").parentElement?.textContent).toContain(
      "Cortex",
    );
    expect(stage().getByText(`Saved ${savedAt(5000)}`)).toBeTruthy();
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
    expect(
      (stage().getByTestId("you-square") as HTMLElement).style.backgroundColor,
    ).toBe("rgb(255, 0, 0)");
  });

  it("draws the faction's emblem on the square, and a plain square without one", () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    h.logo = { kind: "img", src: "loz.png" };
    show();
    expect(stage().getByAltText("Loz emblem")).toBeTruthy();
    cleanup();
    h.logo = undefined;
    show();
    expect(stage().queryByAltText("Loz emblem")).toBeNull();
    expect(stage().getByTestId("you-square")).toBeTruthy();
  });

  it("says Watching for a game the player only watched, with the ally teams split by against", () => {
    load("/d", [file("/d/Saves/a.ssf", { youTeam: undefined })]);
    show();
    expect(stage().getByText("Watching · 40 minutes in")).toBeTruthy();
    expect(stage().queryByText("with")).toBeNull();
    expect(stage().getByText("against")).toBeTruthy();
    expect(stage().queryByTestId("you-square")).toBeNull();
    expect(stage().getAllByTestId("side-dot")).toHaveLength(3);
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
  });

  it("shows only the title and date for a save whose script named no sides", () => {
    load("/d", [file("/d/Saves/a.ssf", { sides: [], youTeam: undefined })]);
    show();
    expect(stage().getByText("Tumult")).toBeTruthy();
    expect(stage().getByText(/^Saved /)).toBeTruthy();
    expect(stage().queryByTestId("side-dot")).toBeNull();
    expect(stage().queryByText("Watching")).toBeNull();
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
  });

  it("shows a side with no faction as its player's or AI's name", () => {
    const nameless = side({
      name: "Bot C",
      ai: true,
      team: 1,
      allyTeam: 1,
      side: undefined,
    });
    load("/d", [file("/d/Saves/a.ssf", { sides: [you, nameless] })]);
    show();
    expect(stage().getByText("Bot C")).toBeTruthy();
  });

  it("shows no time for a save with no recorded time, on the stage or the card", () => {
    const s = file("/d/Saves/a.ssf");
    load("/d", [s], [record(s, { seconds: undefined })]);
    show();
    expect(stage().getByText("Loz")).toBeTruthy();
    expect(stage().queryByText(/ in$/)).toBeNull();
    expect(selectedCard()).toBe("Tumult, Loz");
  });

  it("says how many more sides there are past the ones it lists", () => {
    const crowd = Array.from({ length: 8 }, (_, i) =>
      side({
        name: `Bot ${i}`,
        ai: true,
        team: i + 1,
        allyTeam: 1,
        side: `F${i}`,
      }),
    );
    load("/d", [file("/d/Saves/a.ssf", { sides: [you, ...crowd] })]);
    show();
    expect(stage().getByText("and 2 more")).toBeTruthy();
  });

  it("links back to where the game was started, but not to this page", () => {
    const s = file("/d/Saves/a.ssf");
    load("/d", [s], [record(s, { kind: "campaign", screen: "/campaign/one" })]);
    show();
    expect(
      stage()
        .getByRole("link", { name: "Back to the campaign" })
        .getAttribute("href"),
    ).toBe("/campaign/one");
    cleanup();
    h.records = [];
    load(
      "/d",
      [],
      [record(s, { kind: "save", screen: "/play/savegames?save=x" })],
    );
    show();
    expect(stage().queryByRole("link")).toBeNull();
  });
});

describe("the shelf", () => {
  it("names each card by its title, faction, time and state", () => {
    const a = file("/d/Saves/a.ssf", { modifiedMs: 3000 });
    const b = file("/d/Saves/b.ssf", {
      modifiedMs: 2000,
      mapName: "Comet Catcher",
      youTeam: undefined,
    });
    load("/d", [a, b]);
    show();
    expect(card("Tumult, Loz, 40 min")).toBeTruthy();
    expect(card("Comet Catcher, Watching, 40 min")).toBeTruthy();
  });

  it("shows a count on a card that holds several saves", () => {
    const a = file("/d/Saves/a.ssf", { modifiedMs: 2000 });
    const b = file("/d/Saves/b.ssf", { modifiedMs: 1000 });
    load(
      "/d",
      [a, b],
      [a, b].map((s) => record(s, { matchId: "one" })),
    );
    show();
    expect(card("Tumult, Loz, 40 min, 2 saves")).toBeTruthy();
    expect(shelf().getAllByRole("button")).toHaveLength(1);
  });

  it("makes only the selected card a tab stop", () => {
    load("/d", [
      file("/d/Saves/a.ssf", { modifiedMs: 3000 }),
      file("/d/Saves/b.ssf", { modifiedMs: 2000, mapName: "Comet Catcher" }),
    ]);
    show();
    const stops = shelf()
      .getAllByRole("button")
      .map((b) => b.tabIndex);
    expect(stops).toEqual([0, -1]);
  });
});

describe("the switcher", () => {
  it("is hidden with one game and shown with two", () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(screen.queryByRole("group", { name: "Games" })).toBeNull();
    cleanup();
    load("/d", [file("/d/Saves/b.ssf", { gameType: SF, mapName: "Other" })]);
    show();
    expect(screen.getByRole("group", { name: "Games" })).toBeTruthy();
  });

  it("selects the first card of a chosen game", () => {
    load("/d", [
      file("/d/Saves/a.ssf", { modifiedMs: 5000 }),
      file("/d/Saves/b.ssf", {
        gameType: SF,
        mapName: "Other",
        modifiedMs: 1000,
      }),
    ]);
    show();
    expect(stage().getByRole("heading", { level: 2 }).textContent).toBe(
      "Tumult",
    );
    fireEvent.click(screen.getByRole("button", { name: /Splinter Faction/ }));
    expect(stage().getByRole("heading", { level: 2 }).textContent).toBe(
      "Other",
    );
    expect(address()).toContain("match:run:/d/Saves/b.ssf");
  });
});

describe("the address", () => {
  const two = () => {
    load("/d", [
      file("/d/Saves/a.ssf", { modifiedMs: 3000 }),
      file("/d/Saves/b.ssf", { modifiedMs: 2000, mapName: "Comet Catcher" }),
    ]);
  };

  it("writes the card it opened on, so a refresh lands on it", () => {
    two();
    show();
    expect(address()).toBe("/play/savegames?save=match:run:/d/Saves/a.ssf");
  });

  it("opens on the card it names and keeps it when the list is read again", async () => {
    two();
    show("/play/savegames?save=match%3Arun%3A%2Fd%2FSaves%2Fb.ssf");
    expect(selectedCard()).toBe("Comet Catcher, Loz, 40 min");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(h.refreshed).toBe(1));
    expect(selectedCard()).toBe("Comet Catcher, Loz, 40 min");
    expect(address()).toBe("/play/savegames?save=match:run:/d/Saves/b.ssf");
  });

  it("opens on the newest save when the key names nothing", () => {
    two();
    show("/play/savegames?save=gone");
    expect(selectedCard()).toBe("Tumult, Loz, 40 min");
    expect(address()).toBe("/play/savegames?save=match:run:/d/Saves/a.ssf");
  });

  it("selects a card when it is clicked", () => {
    two();
    show();
    fireEvent.click(card("Comet Catcher, Loz, 40 min"));
    expect(selectedCard()).toBe("Comet Catcher, Loz, 40 min");
    expect(address()).toContain("b.ssf");
  });
});

describe("the keyboard", () => {
  it("moves along the shelf with Right and Left, and Enter presses Resume", async () => {
    load("/d", [
      file("/d/Saves/a.ssf", { modifiedMs: 3000 }),
      file("/d/Saves/b.ssf", { modifiedMs: 2000, mapName: "Comet Catcher" }),
      file("/d/Saves/c.ssf", { modifiedMs: 1000, mapName: "Isthmus" }),
    ]);
    show();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(selectedCard()).toMatch(/^Comet Catcher/);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(selectedCard()).toMatch(/^Isthmus/);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(selectedCard()).toMatch(/^Isthmus/);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "ArrowLeft",
    });
    expect(selectedCard()).toMatch(/^Comet Catcher/);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Enter",
    });
    await waitFor(() => expect(h.launchSave).toHaveBeenCalledTimes(1));
    expect(h.launchSave.mock.calls[0][0].savePath).toBe("/d/Saves/b.ssf");
  });

  it("does not press Delete when Resume is turned off", () => {
    h.running = true;
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(h.launchSave).not.toHaveBeenCalled();
    expect(
      screen.queryByText("Delete this savegame? This can't be undone."),
    ).toBeNull();
  });
});

describe("Resume", () => {
  it("starts the save on the preferred engine when it lives in the save's folder", async () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    fireEvent.click(stage().getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(h.launchSave).toHaveBeenCalled());
    expect(h.launchSave).toHaveBeenCalledWith({
      savePath: "/d/Saves/a.ssf",
      executable: "/d/e/spring",
      dataDir: "/d",
      about: {
        screen: "/play/savegames?save=match%3Arun%3A%2Fd%2FSaves%2Fa.ssf",
        map: "Tumult",
      },
    });
  });

  it("starts a save on the engine in its own folder that wrote it", async () => {
    load("/b", [file("/b/Saves/a.ssf")]);
    show();
    fireEvent.click(stage().getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(h.launchSave).toHaveBeenCalled());
    expect(h.launchSave.mock.calls[0][0]).toMatchObject({
      executable: "/b/new/spring",
      dataDir: "/b",
    });
  });

  it("is turned off with a reason while a game runs", () => {
    h.running = true;
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    const resume = stage().getByRole("button", { name: "Resume" });
    expect((resume as HTMLButtonElement).disabled).toBe(true);
    expect(resume.getAttribute("title")).toBe("A game is already running.");
  });

  it("is turned off with a reason when a save that names no engine has no engine in its folder", () => {
    h.roots = [{ path: "/d", engines: [] }];
    h.preferred = null;
    load("/d", [file("/d/Saves/a.ssf", { engineVersion: undefined })]);
    show();
    const resume = stage().getByRole("button", { name: "Resume" });
    expect((resume as HTMLButtonElement).disabled).toBe(true);
    expect(resume.getAttribute("title")).toBe(
      "Install an engine to resume savegames.",
    );
  });

  it("shows the engine's exit code when it is not 0", async () => {
    h.launchSave.mockResolvedValue({ exitCode: 3 });
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    fireEvent.click(stage().getByRole("button", { name: "Resume" }));
    expect(await screen.findByText("Engine exited with code 3.")).toBeTruthy();
  });

  it("shows why a launch threw", async () => {
    h.launchSave.mockRejectedValue(new Error("no engine here"));
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    fireEvent.click(stage().getByRole("button", { name: "Resume" }));
    expect(await screen.findByText(/no engine here/)).toBeTruthy();
  });
});

describe("what a save needs", () => {
  const resumeButton = () =>
    stage().getByRole("button", { name: "Resume" }) as HTMLButtonElement;
  const old = (over: Partial<SaveFile> = {}) =>
    file("/d/Saves/a.ssf", { engineVersion: "2025.04.11", ...over });

  it("names an engine that is not installed, offers the download and turns Resume off", () => {
    load("/d", [old()]);
    show();
    expect(
      stage().getByText(
        "Saved with engine 2025.04.11, which is not installed.",
      ),
    ).toBeTruthy();
    expect(stageButtons()).toEqual(["Download", "Resume", "Delete"]);
    expect(resumeButton().disabled).toBe(true);
  });

  it("says so when the engine cannot be downloaded, and offers no download", () => {
    h.canDownload = false;
    load("/d", [old()]);
    show();
    expect(
      stage().getByText(
        "Saved with engine 2025.04.11, which is not installed and cannot be downloaded here.",
      ),
    ).toBeTruthy();
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
    expect(resumeButton().disabled).toBe(true);
  });

  it("does not use an engine of the right version from another folder", () => {
    load("/d", [old({ engineVersion: "2025.01.01" })]);
    show();
    expect(
      stage().getByText(
        "Saved with engine 2025.01.01, which is installed in another content folder.",
      ),
    ).toBeTruthy();
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
    expect(resumeButton().disabled).toBe(true);
  });

  it("names a missing game and a missing map", () => {
    h.scan = { games: [SF], maps: ["Tumult"] };
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(stage().getByText(`Needs the game ${MF}.`)).toBeTruthy();
    cleanup();
    h.folders = [];
    h.records = [];
    h.scan = { games: [MF], maps: [] };
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(stage().getByText("Needs the map Tumult.")).toBeTruthy();
    expect(stageButtons()).toEqual(["Download", "Resume", "Delete"]);
  });

  it("names everything that is missing", () => {
    h.scan = { games: [], maps: [] };
    load("/d", [old()]);
    show();
    expect(stageEl().textContent).toContain(
      `Saved with engine 2025.04.11, which is not installed. Needs the game ${MF}. Needs the map Tumult.`,
    );
  });

  it("says a watched game cannot be resumed", () => {
    load("/d", [file("/d/Saves/a.ssf", { youTeam: undefined })]);
    show();
    expect(stage().getByText("A watched game cannot be resumed.")).toBeTruthy();
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
    expect(resumeButton().disabled).toBe(true);
  });

  it("says it is checking while an engine has not reported its version", () => {
    h.conclusion = { kind: "verify", executable: "/d/e/spring" };
    load("/d", [old()]);
    show();
    expect(stage().getByText("Checking what this save needs.")).toBeTruthy();
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
    expect(resumeButton().disabled).toBe(true);
  });

  it("greys a card that cannot be resumed and says what it needs in place of its date", () => {
    const a = old({ modifiedMs: 3000 });
    const b = file("/d/Saves/b.ssf", {
      modifiedMs: 2000,
      mapName: "Comet Catcher",
      gameType: "Metal Factions v2.60",
    });
    const c = file("/d/Saves/c.ssf", { modifiedMs: 1000, mapName: "Isthmus" });
    const d = file("/d/Saves/d.ssf", {
      modifiedMs: 900,
      mapName: "Nowhere",
      gameType: "Metal Factions v2.60",
    });
    h.scan = { games: [MF], maps: ["Tumult", "Comet Catcher", "Isthmus"] };
    load("/d", [a, b, c, d]);
    show();
    const grey = (name: string) => card(name).className.includes("grayscale");
    expect(grey("Tumult, Loz, 40 min, Needs an engine")).toBe(true);
    expect(grey("Comet Catcher, Loz, 40 min, Needs the game")).toBe(true);
    expect(grey("Nowhere, Loz, 40 min, Needs downloads")).toBe(true);
    expect(grey("Isthmus, Loz, 40 min")).toBe(false);
    expect(
      within(card("Isthmus, Loz, 40 min")).getByText(savedAt(1000)),
    ).toBeTruthy();
    expect(
      within(card("Tumult, Loz, 40 min, Needs an engine")).getByText(
        "Needs an engine",
      ),
    ).toBeTruthy();
  });

  it("says a card needs the map", () => {
    h.scan = { games: [MF], maps: [] };
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(card("Tumult, Loz, 40 min, Needs the map")).toBeTruthy();
  });

  describe("Download", () => {
    const target = {
      enginePath: "/d/new",
      executable: "/d/new/spring",
      dataDir: "/d",
      engineVersion: "2025.04.11",
      syncVersion: "2025.04.11",
    };

    it("asks for the engine with the title, then resumes the save on what it returns", async () => {
      h.ensureContent.mockResolvedValue({ ready: true, target });
      load("/d", [old()]);
      show();
      fireEvent.click(stage().getByRole("button", { name: "Download" }));
      await waitFor(() => expect(h.launchSave).toHaveBeenCalled());
      const request = h.ensureContent.mock.calls[0][0];
      expect(request.title).toBe("Download what this save needs");
      expect(
        request.requirements.map((r: { kind: string; label: string }) => [
          r.kind,
          r.label,
        ]),
      ).toEqual([["engine", "2025.04.11"]]);
      expect(h.launchSave.mock.calls[0][0]).toMatchObject({
        savePath: "/d/Saves/a.ssf",
        executable: "/d/new/spring",
        dataDir: "/d",
      });
    });

    it("keeps the engine already in the save's folder when only a game is missing", async () => {
      h.scan = { games: [], maps: ["Tumult"] };
      h.ensureContent.mockImplementation(
        async (request: { target: unknown }) => ({
          ready: true,
          target: request.target,
        }),
      );
      load("/d", [file("/d/Saves/a.ssf")]);
      show();
      fireEvent.click(stage().getByRole("button", { name: "Download" }));
      await waitFor(() => expect(h.launchSave).toHaveBeenCalled());
      const request = h.ensureContent.mock.calls[0][0];
      expect(request.requirements.map((r: { kind: string }) => r.kind)).toEqual(
        ["game"],
      );
      expect(h.launchSave.mock.calls[0][0]).toMatchObject({
        executable: "/d/e/spring",
        dataDir: "/d",
      });
    });

    it("starts nothing when the drawer is closed", async () => {
      h.ensureContent.mockResolvedValue({ ready: false, reason: "cancelled" });
      load("/d", [old()]);
      show();
      fireEvent.click(stage().getByRole("button", { name: "Download" }));
      await waitFor(() => expect(h.ensureContent).toHaveBeenCalled());
      expect(h.launchSave).not.toHaveBeenCalled();
    });

    it("never resumes on an engine of another content folder", async () => {
      h.ensureContent.mockResolvedValue({
        ready: true,
        target: { ...target, executable: "/b/new/spring", dataDir: "/b" },
      });
      load("/d", [old()]);
      show();
      fireEvent.click(stage().getByRole("button", { name: "Download" }));
      expect(
        await screen.findByText(
          "The engine this save needs is not installed in the folder the save is in.",
        ),
      ).toBeTruthy();
      expect(h.launchSave).not.toHaveBeenCalled();
    });
  });
});

describe("Delete", () => {
  async function confirmDelete() {
    fireEvent.click(stage().getByRole("button", { name: /^Delete savegame/ }));
    expect(
      screen.getByText("Delete this savegame? This can't be undone."),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
  }

  it("asks first, and deletes nothing until it is confirmed", () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    fireEvent.click(stage().getByRole("button", { name: /^Delete savegame/ }));
    expect(h.deleteSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(h.deleteSave).not.toHaveBeenCalled();
  });

  it("removes a card that held one save, reads the list again and selects the next card", async () => {
    load("/d", [
      file("/d/Saves/a.ssf", { modifiedMs: 3000 }),
      file("/d/Saves/b.ssf", { modifiedMs: 2000, mapName: "Comet Catcher" }),
    ]);
    show();
    await confirmDelete();
    expect(h.deleteSave).toHaveBeenCalledWith({ path: "/d/Saves/a.ssf" });
    expect(h.refreshed).toBe(1);
    await waitFor(() => expect(shelf().getAllByRole("button")).toHaveLength(1));
    expect(selectedCard()).toBe("Comet Catcher, Loz, 40 min");
    expect(address()).toContain("b.ssf");
  });

  it("selects the previous card when the last one is deleted", async () => {
    load("/d", [
      file("/d/Saves/a.ssf", { modifiedMs: 3000 }),
      file("/d/Saves/b.ssf", { modifiedMs: 2000, mapName: "Comet Catcher" }),
    ]);
    show("/play/savegames?save=match%3Arun%3A%2Fd%2FSaves%2Fb.ssf");
    await confirmDelete();
    await waitFor(() => expect(selectedCard()).toMatch(/^Tumult/));
  });

  it("shows the next newest save on a card that held several", async () => {
    const newer = file("/d/Saves/new.ssf", { modifiedMs: 2000 });
    const older = file("/d/Saves/old.ssf", { modifiedMs: 1000 });
    load(
      "/d",
      [newer, older],
      [newer, older].map((s) => record(s, { matchId: "one" })),
    );
    show();
    expect(stage().getByText("2 saves")).toBeTruthy();
    await confirmDelete();
    expect(h.deleteSave).toHaveBeenCalledWith({ path: "/d/Saves/new.ssf" });
    await waitFor(() => expect(stage().queryByText("2 saves")).toBeNull());
    expect(address()).toBe("/play/savegames?save=match:one");
    expect(stage().getByText(`Saved ${savedAt(1000)}`)).toBeTruthy();
  });

  it("says why a delete failed and keeps the save", async () => {
    h.deleteSave.mockRejectedValue(new Error("file is locked"));
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    await confirmDelete();
    expect(await screen.findByText(/file is locked/)).toBeTruthy();
    expect(shelf().getAllByRole("button")).toHaveLength(1);
  });

  it("is turned off while a game runs", () => {
    h.running = true;
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(
      (
        stage().getByRole("button", {
          name: /^Delete savegame/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("Earlier saves", () => {
  /** One match saved three times, 50, 40 and 10 minutes in, newest first. */
  function three(over: Partial<SaveFile> = {}) {
    const newest = file("/d/Saves/c.ssf", { modifiedMs: 3000 });
    const middle = file("/d/Saves/b.ssf", { modifiedMs: 2000 });
    const oldest = file("/d/Saves/a.ssf", { modifiedMs: 1000, ...over });
    const saves = [newest, middle, oldest];
    load(
      "/d",
      saves,
      saves.map((s, i) =>
        record(s, { matchId: "one", seconds: [3000, 2400, 600][i] }),
      ),
    );
    return { newest, middle, oldest };
  }
  const opener = () =>
    stage().getByRole("button", { name: /^Earlier saves/ }) as HTMLElement;
  const open = () => fireEvent.click(opener());
  const drawer = () => within(screen.getByRole("dialog"));
  const rows = () => drawer().getAllByRole("listitem");

  async function confirm(trigger: HTMLElement, label: string) {
    fireEvent.click(trigger);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: label }));
    });
  }

  it("is hidden on a card with one save", () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(
      stage().queryByRole("button", { name: /^Earlier saves/ }),
    ).toBeNull();
  });

  it("sits between Resume and Delete with the count of the other saves", () => {
    three();
    show();
    expect(stageButtons()).toEqual(["Resume", "Earlier saves2", "Delete"]);
    expect(within(opener()).getByText("2")).toBeTruthy();
  });

  it("opens a drawer titled with the card's title, saying how many saves it has", () => {
    three();
    show();
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Tumult")).toBeTruthy();
    expect(within(dialog).getByText("3 saves")).toBeTruthy();
  });

  it("lists the saves newest first, each with its time, date and file name", () => {
    three();
    show();
    open();
    expect(rows().map((r) => r.textContent?.split("Resume")[0])).toEqual([
      `50 minutes in${savedAt(3000)} · c`,
      `40 minutes in${savedAt(2000)} · b`,
      `10 minutes in${savedAt(1000)} · a`,
    ]);
  });

  it("leads a row with no recorded time with when it was saved", () => {
    const { oldest } = three();
    const at = h.records.findIndex(
      (r) => (r as SaveRecord).path === oldest.path,
    );
    h.records[at] = record(oldest, { matchId: "one" });
    delete (h.records[at] as { seconds?: number }).seconds;
    show();
    open();
    const last = rows()[2];
    expect(last.textContent).toContain(`${savedAt(1000)}a`);
    expect(within(last).queryByText(/minutes? in/)).toBeNull();
    expect(within(last).queryByText("Needs an engine")).toBeNull();
  });

  it("says what a row needs in place of Resume, and keeps Resume on the others", () => {
    three({ engineVersion: "2025.04.11" });
    show();
    open();
    expect(
      within(rows()[2]).queryByRole("button", { name: "Resume" }),
    ).toBeNull();
    expect(within(rows()[2]).getByText("Needs an engine")).toBeTruthy();
    expect(
      within(rows()[0]).getByRole("button", { name: "Resume" }),
    ).toBeTruthy();
    expect(
      within(rows()[1]).getByRole("button", { name: "Resume" }),
    ).toBeTruthy();
  });

  it("makes the newest row's Resume the primary button", () => {
    three();
    show();
    open();
    const primary = (i: number) =>
      within(rows()[i])
        .getByRole("button", { name: "Resume" })
        .className.includes("bg-primary");
    expect(primary(0)).toBe(true);
    expect(primary(1)).toBe(false);
    expect(primary(2)).toBe(false);
  });

  it("resumes the save of the row it is pressed on", async () => {
    three();
    show();
    open();
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(h.launchSave).toHaveBeenCalled());
    expect(h.launchSave.mock.calls[0][0]).toMatchObject({
      savePath: "/d/Saves/b.ssf",
      executable: "/d/e/spring",
      dataDir: "/d",
    });
  });

  it("turns Resume off on every row while a game runs", () => {
    h.running = true;
    three();
    show();
    open();
    for (const row of rows()) {
      expect(
        (
          within(row).getByRole("button", {
            name: "Resume",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    }
  });

  it("deletes one row after asking, and keeps the drawer open on the rest", async () => {
    three();
    show();
    open();
    fireEvent.click(
      within(rows()[1]).getByRole("button", { name: "Delete savegame b.ssf" }),
    );
    expect(h.deleteSave).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(h.deleteSave).toHaveBeenCalledTimes(1);
    expect(h.deleteSave).toHaveBeenCalledWith({ path: "/d/Saves/b.ssf" });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(drawer().getByText("2 saves")).toBeTruthy();
    expect(h.refreshed).toBe(1);
  });

  it("puts the next newest save on the stage when the newest is deleted", async () => {
    three();
    show();
    open();
    await confirm(
      within(rows()[0]).getByRole("button", { name: "Delete savegame c.ssf" }),
      "Delete",
    );
    expect(h.deleteSave).toHaveBeenCalledWith({ path: "/d/Saves/c.ssf" });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0].textContent).toContain("40 minutes in");
    // The open drawer hides the stage from the accessibility tree.
    const behind = within(
      screen.getByRole("region", { name: "Tumult", hidden: true }),
    );
    expect(behind.getByText(`Saved ${savedAt(2000)}`)).toBeTruthy();
    expect(behind.getByText("2 saves")).toBeTruthy();
  });

  it("deletes every save of the card behind a confirm that gives the count", async () => {
    three();
    load("/d", [
      file("/d/Saves/z.ssf", { modifiedMs: 500, mapName: "Isthmus" }),
    ]);
    show();
    open();
    fireEvent.click(drawer().getByRole("button", { name: "Delete all" }));
    expect(
      screen.getByText("Delete all 3 saves? This can't be undone."),
    ).toBeTruthy();
    expect(h.deleteSave).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete 3 saves" }));
    });
    expect(h.deleteSave.mock.calls.map((c) => c[0].path)).toEqual([
      "/d/Saves/c.ssf",
      "/d/Saves/b.ssf",
      "/d/Saves/a.ssf",
    ]);
    // The drawer closes with the card, and the next card is on the stage.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(address()).toContain("z.ssf");
    expect(stage().getByRole("heading", { level: 2 }).textContent).toBe(
      "Isthmus",
    );
  });

  it("closes the drawer and shows the empty page when the last save goes", async () => {
    three();
    show();
    open();
    await confirm(
      drawer().getByRole("button", { name: "Delete all" }),
      "Delete 3 saves",
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByText("No saved games yet").length).toBeGreaterThan(0);
  });

  it("closes the drawer when the last of its saves is deleted one at a time", async () => {
    const only = file("/d/Saves/a.ssf");
    load("/d", [only], [record(only, { matchId: "one" })]);
    const second = file("/d/Saves/b.ssf", { modifiedMs: 500 });
    h.folders[0].saves.push(second);
    h.records.push(record(second, { matchId: "one" }));
    show();
    open();
    await confirm(
      within(rows()[0]).getByRole("button", { name: "Delete savegame a.ssf" }),
      "Delete",
    );
    await waitFor(() => expect(rows()).toHaveLength(1));
    await confirm(
      within(rows()[0]).getByRole("button", { name: "Delete savegame b.ssf" }),
      "Delete",
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps what is left and says why when a delete of several fails part way", async () => {
    h.deleteSave.mockImplementation(async ({ path }: { path: string }) => {
      if (path.endsWith("b.ssf")) throw new Error("file is locked");
      for (const f of h.folders) {
        f.saves = f.saves.filter((s) => (s as SaveFile).path !== path);
      }
    });
    three();
    show();
    open();
    await confirm(
      drawer().getByRole("button", { name: "Delete all" }),
      "Delete 3 saves",
    );
    expect(await screen.findByText(/file is locked/)).toBeTruthy();
    // c.ssf went before the failure, so the list was read again without it.
    await waitFor(() => expect(h.refreshed).toBe(1));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it("is turned off while a game runs, for Delete all and each row", () => {
    h.running = true;
    three();
    show();
    open();
    expect(
      (
        drawer().getByRole("button", {
          name: "Delete all",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        within(rows()[0]).getByRole("button", {
          name: "Delete savegame c.ssf",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows the newest save's file in its folder", () => {
    three();
    show();
    open();
    fireEvent.click(drawer().getByRole("button", { name: "Show in folder" }));
    expect(h.revealItemInDir).toHaveBeenCalledWith("/d/Saves/c.ssf");
  });

  it("says why showing the folder failed", async () => {
    h.revealItemInDir.mockRejectedValue(new Error("no file manager"));
    three();
    show();
    open();
    fireEvent.click(drawer().getByRole("button", { name: "Show in folder" }));
    expect(await screen.findByText(/no file manager/)).toBeTruthy();
  });
});

describe("reading the list", () => {
  it("reads it again when a game ends", () => {
    h.running = true;
    load("/d", [file("/d/Saves/a.ssf")]);
    const view = show();
    expect(h.refreshed).toBe(0);
    h.running = false;
    view.rerender(
      <MemoryRouter initialEntries={["/play/savegames"]}>
        <Address />
        <Routes>
          <Route path="/play/savegames" element={<SavegamesPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(h.refreshed).toBe(1);
  });

  it("shows a skeleton until every folder has answered", () => {
    h.ready = false;
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });

  it("shows a folder's error and the saves of the others", () => {
    h.error = "folder unreadable";
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    expect(screen.getByText("folder unreadable")).toBeTruthy();
    expect(stage().getByText("Tumult")).toBeTruthy();
  });
});

describe("with no saves", () => {
  it("says so, how to save, and links to Singleplayer and Campaigns", () => {
    show();
    expect(stage().getByText("No saved games yet")).toBeTruthy();
    expect(
      stage().getByText("Type /save and a name in a game's chat to save it."),
    ).toBeTruthy();
    expect(
      stage().getByRole("link", { name: "Singleplayer" }).getAttribute("href"),
    ).toBe("/play/skirmish");
    expect(
      stage().getByRole("link", { name: "Campaigns" }).getAttribute("href"),
    ).toBe("/campaign");
    expect(screen.queryByRole("list", { name: "Saved games" })).toBeNull();
  });
});

describe("the save key", () => {
  const keys = () =>
    [...stageEl().querySelectorAll("kbd")].map((k) => k.textContent);

  it("offers Add save keybind Ctrl + Shift + F8 last on the empty page when the widget is missing", async () => {
    show();
    const add = await stage().findByRole("button", {
      name: "Add save keybind Ctrl + Shift + F8",
    });
    expect(
      stage().getByText("Type /save and a name in a game's chat to save it."),
    ).toBeTruthy();
    // After the links to Singleplayer and Campaigns.
    const links = stage().getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Singleplayer",
      "Campaigns",
    ]);
    expect(
      links[links.length - 1].compareDocumentPosition(add) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(keys()).toEqual([]);
  });

  it("installs the widget into the preferred engine's content folder, then says to press the keys", async () => {
    show();
    fireEvent.click(
      await stage().findByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    );
    await waitFor(() =>
      expect(h.widgetInstall).toHaveBeenCalledWith({
        rootPath: "/d",
        widget: "save",
      }),
    );
    await waitFor(() => expect(keys()).toEqual(["Ctrl", "Shift", "F8"]));
    expect(
      stage().getByRole("heading", { level: 2 }).closest("section")
        ?.textContent,
    ).toContain("Press Ctrl Shift F8 in a game to save it.");
    expect(
      stage().queryByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    ).toBeNull();
    expect(
      stage().queryByText("Type /save and a name in a game's chat to save it."),
    ).toBeNull();
  });

  it("says to press the keys, drawn as keys, and offers no button when the widget is installed", async () => {
    h.widgetInstalled = true;
    show();
    await waitFor(() => expect(keys()).toEqual(["Ctrl", "Shift", "F8"]));
    expect(
      screen.queryByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    ).toBeNull();
    expect(
      stage().queryByText("Type /save and a name in a game's chat to save it."),
    ).toBeNull();
    expect(stage().getByRole("link", { name: "Singleplayer" })).toBeTruthy();
  });

  it("puts the button beside Refresh when there are saves and the widget is missing", async () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    const add = await screen.findByRole("button", {
      name: "Add save keybind Ctrl + Shift + F8",
    });
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(add.parentElement).toBe(refresh.parentElement);
    // Not on the stage, whose buttons stay Resume and Delete.
    expect(stageButtons()).toEqual(["Resume", "Delete"]);
  });

  it("hides the button once it has been pressed and the widget is in", async () => {
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: "Add save keybind Ctrl + Shift + F8",
        }),
      ).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
  });

  it("shows no button with saves on the page when the widget is installed", async () => {
    h.widgetInstalled = true;
    load("/d", [file("/d/Saves/a.ssf")]);
    show();
    await waitFor(() => expect(h.widgetInstalled).toBe(true));
    await act(async () => {});
    expect(
      screen.queryByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    ).toBeNull();
  });

  it("shows why an install failed, and keeps the button", async () => {
    h.widgetInstall.mockRejectedValue(new Error("folder is read only"));
    show();
    fireEvent.click(
      await stage().findByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    );
    expect(await screen.findByText(/folder is read only/)).toBeTruthy();
    expect(
      (
        (await stage().findByRole("button", {
          name: "Add save keybind Ctrl + Shift + F8",
        })) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      stage().getByText("Type /save and a name in a game's chat to save it."),
    ).toBeTruthy();
  });

  it("offers no button when there is no engine folder to put it in", async () => {
    h.preferred = null;
    show();
    await act(async () => {});
    expect(
      screen.queryByRole("button", {
        name: "Add save keybind Ctrl + Shift + F8",
      }),
    ).toBeNull();
    expect(
      stage().getByText("Type /save and a name in a game's chat to save it."),
    ).toBeTruthy();
    expect(h.widgetInstall).not.toHaveBeenCalled();
  });
});
