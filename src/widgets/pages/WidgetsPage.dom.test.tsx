// @vitest-environment happy-dom
/**
 * The Widgets page (issue #1284) on a list it has already read: every file
 * with what it declares, coilbox's own marked, a broken one with its error,
 * and the games that load each one.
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
import { MemoryRouter, type NavigateFunction, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PlayerWidgetFile,
  PlayerWidgetScan,
  WidgetCheckAnswer,
  WidgetUpdateOutcome,
} from "@/content/bindings";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import type { GameWidget } from "../gameWidgets";
import type { WidgetHandler } from "../handlers";
import { resetChecks } from "../widgetCheck";
import { type GameHandler, widgetRows } from "../widgetList";
import { readSets, resetSets, updateSets } from "../widgetSets";
import { resetSources, updateSources } from "../widgetSources";
import type { GameFile } from "../widgetSync";

const engine: WidgetHandler = {
  id: "engine",
  family: "engine",
  folders: ["LuaUI/Widgets"],
  subfolders: false,
  config: { files: ["{short}.lua"], shape: "nested" },
};

const ROOT = "/home/player/.spring";
const SECOND = "/mnt/games/spring";

const scan: PlayerWidgetScan = {
  caseSensitive: false,
  folders: ["LuaUI/Widgets"],
  files: [
    {
      root: ROOT,
      caseSensitive: false,
      path: "LuaUI/Widgets/gui_build_watch.lua",
      folder: "LuaUI/Widgets",
      nested: false,
      coilbox: false,
      givesOrders: false,
      updateUrl: null,
      sha256: null,
      info: {
        name: "BuildWatch",
        desc: "Watches builds",
        author: "someone",
        version: "2",
        license: "GPLv2",
        previousNames: ["Old Watch"],
      },
      error: null,
    },
    {
      root: ROOT,
      caseSensitive: false,
      path: "LuaUI/Widgets/coilbox_blueprints.lua",
      folder: "LuaUI/Widgets",
      nested: false,
      coilbox: true,
      givesOrders: false,
      updateUrl: null,
      sha256: null,
      info: { name: "Coilbox blueprints" },
      error: null,
    },
    {
      root: ROOT,
      caseSensitive: false,
      path: "LuaUI/Widgets/pack/helper.lua",
      folder: "LuaUI/Widgets",
      nested: true,
      coilbox: false,
      givesOrders: false,
      updateUrl: null,
      sha256: null,
      info: null,
      error: "runtime error: attempt to perform arithmetic on a nil value",
    },
    {
      root: ROOT,
      caseSensitive: false,
      path: "LuaUI/Widgets/twin_a.lua",
      folder: "LuaUI/Widgets",
      nested: false,
      coilbox: false,
      givesOrders: false,
      updateUrl: null,
      sha256: null,
      info: { name: "Twin" },
      error: null,
    },
    {
      root: ROOT,
      caseSensitive: false,
      path: "LuaUI/Widgets/twin_b.lua",
      folder: "LuaUI/Widgets",
      nested: false,
      coilbox: false,
      givesOrders: false,
      updateUrl: null,
      sha256: null,
      info: { name: "Twin" },
      error: null,
    },
  ],
  errors: [],
};

const games: GameHandler[] = [
  {
    game: "Metal Factions",
    shortName: "MF",
    handler: engine,
    versions: ["Metal Factions v2.58", "Metal Factions v2.57"],
  },
  { game: "Mystery 1.0", handler: null },
];

/** What the page is told about the engine's write folder, and whether a second
 *  content root holds a widget too. */
const list: { configDir: string | undefined; second: boolean } = {
  configDir: "/home/player/.spring/engine/2026.09.01",
  second: false,
};

const secondFile: PlayerWidgetFile = {
  root: SECOND,
  caseSensitive: false,
  path: "LuaUI/Widgets/gui_build_watch.lua",
  folder: "LuaUI/Widgets",
  nested: false,
  coilbox: false,
  givesOrders: false,
  updateUrl: null,
  sha256: null,
  info: { name: "BuildWatch" },
  error: null,
};

const notify = vi.fn();
vi.mock("@/notify/notify", () => ({
  notify: (input: unknown) => notify(input),
}));
vi.mock("@/hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/config")),
  useHubUrl: () => "https://hub.example",
  useTrustedHubUrl: () => "https://hub.example",
}));
vi.mock("../useWidgetList", () => ({
  useWidgetList: () => {
    const shown = list.second
      ? { ...scan, files: [...scan.files, secondFile] }
      : scan;
    return {
      targets: [{}],
      enginePath: "/engines/2026.09.01",
      installed: [{ name: "Metal Factions v2.58" }],
      widgetDir: ROOT,
      roots: list.second ? [ROOT, SECOND] : [ROOT],
      configDir: list.configDir,
      widgets: shown,
      games,
      rows: widgetRows(shown, games),
      reading: false,
      error: null,
      folderErrors: [],
      gamesKnown: true,
      reload: async () => {},
    };
  },
}));

const files = {
  files: new Map<string, GameFile>(),
  reload: async () => {},
};

vi.mock("@/content/contentState", () => ({
  loadContentState: async () => ({
    schemaVersion: 1,
    roots: (list.second ? [ROOT, SECOND] : [ROOT]).map((path) => ({
      path,
      exists: true,
      valid: true,
    })),
  }),
}));

vi.mock("../useGameFiles", () => ({
  useGameFiles: () => files,
}));

const openPath = vi.fn(async (_: { path: string }) => ({}));
const play = { running: false };
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => play,
}));

// The games have saved no config file here unless a test puts one in.
const disk = new Map<string, string>();
vi.mock("@/blueprint/fileIO", () => ({
  appFileIO: {
    read: async (path: string) => disk.get(path) ?? null,
    write: async (path: string, text: string) => {
      disk.set(path, text);
    },
  },
}));

/** The widgets the picked game ships. */
const shipped: { widgets: GameWidget[] | null } = { widgets: null };
vi.mock("../useGameWidgets", () => ({
  useGameWidgets: () => ({
    widgets: shipped.widgets,
    reading: false,
    errors: [],
  }),
}));

/** What each coilbox widget has installed, and every call made for one. */
const installedWidgets = new Set<string>();
const widgetCalls: string[] = [];
const widgetStatus = (widget: string) => {
  const installed = installedWidgets.has(widget);
  return {
    installed,
    current: installed,
    files: ["widgets/a.lua", "mod/b.lua"],
    stale: installed ? [] : ["widgets/a.lua", "mod/b.lua"],
  };
};

/** What each address answers a check with, and every check made. */
const addresses = new Map<string, WidgetCheckAnswer>();
const checkCalls: string[] = [];

/** What each update answers in turn, and every update asked for. */
const updateAnswers: WidgetUpdateOutcome[] = [];
const updateCalls: {
  url: string;
  copies: { path: string; sha256: string }[];
  acceptEdited: boolean;
  acceptOrders: boolean;
}[] = [];

const removeCalls: { files: string[]; folders: string[] }[] = [];
vi.mock("@/content/bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("@/content/bindings");
  return {
    ...actual,
    contentWidgetCheck: async ({ url }: { url: string }) => {
      checkCalls.push(url);
      return addresses.get(url) ?? { kind: "notModified" };
    },
    contentWidgetUpdate: async (args: (typeof updateCalls)[number]) => {
      updateCalls.push(args);
      const next = updateAnswers.shift();
      if (!next) throw new Error("the disk is full");
      return next;
    },
    contentWidgetDelete: async (args: {
      files: string[];
      folders: string[];
    }) => {
      removeCalls.push(args);
      return {
        files: args.files,
        backup: `/data/widget-backups/${removeCalls.length}-buildwatch`,
      };
    },
    contentWidgetRestore: async () => ["LuaUI/Widgets/gui_build_watch.lua"],
    contentPlayerWidgets: async () => scan,
    contentOpenPath: (args: { path: string }) => openPath(args),
    contentWidgetStatus: async (args: { rootPath: string; widget: string }) =>
      widgetStatus(args.widget),
    contentWidgetInstall: async (args: {
      rootPath: string;
      widget: string;
    }) => {
      widgetCalls.push(`install ${args.widget} in ${args.rootPath}`);
      installedWidgets.add(args.widget);
      return { written: [] };
    },
    contentWidgetRemove: async (args: { rootPath: string; widget: string }) => {
      widgetCalls.push(`remove ${args.widget} in ${args.rootPath}`);
      installedWidgets.delete(args.widget);
      return { removed: [] };
    },
  };
});

beforeEach(() => {
  list.configDir = "/home/player/.spring/engine/2026.09.01";
  list.second = false;
  play.running = false;
  removeCalls.length = 0;
  installedWidgets.clear();
  widgetCalls.length = 0;
  disk.clear();
  shipped.widgets = [];
  installSettingsStorage(memorySettingsStorage());
  resetSets();
  resetSources();
  resetChecks();
  addresses.clear();
  checkCalls.length = 0;
  updateAnswers.length = 0;
  updateCalls.length = 0;
  files.files = new Map([
    ["Metal Factions", { kind: "ready", path: "/x/MF.lua", order: new Map() }],
  ]);
});

const { default: WidgetsPage } = await import("./WidgetsPage");

const page = (url = "/library/widgets") =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <WidgetsPage />
    </MemoryRouter>,
  );

afterEach(cleanup);

/** Opens the Coilbox widgets section, which starts closed. */
const openCoilbox = () =>
  fireEvent.click(screen.getByRole("button", { name: /Coilbox widgets/ }));

describe("WidgetsPage", () => {
  it("lists each coilbox widget with its state, and installs and removes the skeleton widget", async () => {
    page();
    openCoilbox();
    const row = await screen.findByRole("listitem", { name: "Skeleton" });
    const own = within(row);
    await own.findByText("Not installed");
    expect(own.queryByText("Remove widget")).toBeNull();
    fireEvent.click(own.getByText("Install widget"));
    await own.findByText("Installed and up to date");
    expect(widgetCalls).toEqual([`install skeleton in ${ROOT}`]);
    // The other widget's row is its own.
    const blueprints = within(
      screen.getByRole("listitem", { name: "Blueprints" }),
    );
    expect(blueprints.getByText("Not installed")).toBeTruthy();
    fireEvent.click(own.getByText("Remove widget"));
    await own.findByText("Not installed");
    expect(widgetCalls).toEqual([
      `install skeleton in ${ROOT}`,
      `remove skeleton in ${ROOT}`,
    ]);
  });

  it("leaves writing skeleton files to the unit builder's Models page", async () => {
    page();
    openCoilbox();
    const row = within(
      await screen.findByRole("listitem", { name: "Skeleton" }),
    );
    await row.findByText("Not installed");
    expect(screen.queryByText("Write skeletons")).toBeNull();
    expect(screen.queryByText("Write saved models")).toBeNull();
    expect(screen.queryByText("Scan units")).toBeNull();
    expect(screen.queryByText("Skeletons")).toBeNull();
  });

  it("offers an update when what is installed differs from what coilbox ships", async () => {
    installedWidgets.add("skeleton");
    const status = widgetStatus("skeleton");
    status.current = false;
    status.stale = ["mod/b.lua"];
    const bindings = await import("@/content/bindings");
    const spy = vi
      .spyOn(bindings, "contentWidgetStatus")
      .mockResolvedValue(status);
    page();
    // The closed section says updates are waiting, here for every widget.
    const trigger = screen.getByRole("button", { name: /Coilbox widgets/ });
    await waitFor(() => expect(trigger.textContent).toContain("4 updates"));
    expect(screen.queryByRole("listitem", { name: "Skeleton" })).toBeNull();
    openCoilbox();
    const row = within(
      await screen.findByRole("listitem", { name: "Skeleton" }),
    );
    await row.findByText(
      "Installed, and 1 of 2 files differ from what this coilbox ships",
    );
    expect(row.getByText("Update widget")).toBeTruthy();
    spy.mockRestore();
  });

  it("does not count the shared licence notice as a widget file that differs", async () => {
    installedWidgets.add("skeleton");
    const status = widgetStatus("skeleton");
    status.current = false;
    status.stale = ["coilbox-licence/NOTICE.md", "coilbox-licence/COPYING"];
    const bindings = await import("@/content/bindings");
    const spy = vi
      .spyOn(bindings, "contentWidgetStatus")
      .mockResolvedValue(status);
    page();
    openCoilbox();
    const row = within(
      await screen.findByRole("listitem", { name: "Skeleton" }),
    );
    await row.findByText(
      "Installed, and its licence notice is missing or out of date",
    );
    expect(row.getByText("Update widget")).toBeTruthy();
    spy.mockRestore();
  });

  it("reads every row again when the page rescans", async () => {
    page();
    openCoilbox();
    const row = within(
      await screen.findByRole("listitem", { name: "Skeleton" }),
    );
    await row.findByText("Not installed");
    // Installed outside coilbox, since the row last looked.
    installedWidgets.add("skeleton");
    fireEvent.click(screen.getByText("Rescan"));
    await row.findByText("Installed and up to date");
  });

  it("lists every file with what it declares and who loads it", () => {
    page();
    expect(screen.getByText("BuildWatch")).toBeTruthy();
    expect(screen.getByText("Watches builds")).toBeTruthy();
    // A licence matters to game developers, not to players.
    expect(screen.queryByText("GPLv2")).toBeNull();
    expect(screen.getByText("someone")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("Coilbox")).toBeTruthy();
    expect(
      screen.getByText(
        "Could not read: runtime error: attempt to perform arithmetic on a nil value",
      ),
    ).toBeTruthy();
    // The nested file loads in no game, the other four in Metal Factions, which
    // only the nested file's row needs to say anything about. Mystery's handler
    // is not recognised, so it may still load that file.
    expect(
      screen.getAllByText("No game coilbox recognises loads this."),
    ).toHaveLength(1);
    expect(screen.queryByText("Metal Factions")).toBeNull();
  });

  it("says so when a widget states no author, and not when it could not be read", () => {
    page();
    // The coilbox row and the two Twin rows declare none. The unreadable row
    // says nothing.
    expect(screen.getAllByText("No author stated")).toHaveLength(3);
  });

  it("says which files share a name, and so a setting", () => {
    page();
    expect(
      screen.getByText(
        "Has the same name as LuaUI/Widgets/twin_b.lua, so they share one setting.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Has the same name as LuaUI/Widgets/twin_a.lua, so they share one setting.",
      ),
    ).toBeTruthy();
  });

  it("shows a picked game only the files it loads", () => {
    page("/library/widgets?game=Metal%20Factions");
    expect(screen.getByText("BuildWatch")).toBeTruthy();
    expect(screen.queryByText("helper.lua")).toBeNull();
  });

  it("lists each game once, whatever versions are installed", () => {
    page();
    fireEvent.click(screen.getByRole("combobox", { name: "Game" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All games",
      "Metal Factions",
      "Mystery 1.0",
    ]);
  });

  it("leaves a mutator out of the game picker", () => {
    games.push({
      game: "Metal Factions Chaos 1.0",
      shortName: "MFC",
      handler: engine,
      mutator: true,
    });
    try {
      page();
      fireEvent.click(screen.getByRole("combobox", { name: "Game" }));
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "All games",
        "Metal Factions",
        "Mystery 1.0",
      ]);
    } finally {
      games.pop();
    }
  });

  it("filters the widgets by the search box", () => {
    page();
    const search = screen.getByRole("searchbox", { name: "Search widgets" });
    fireEvent.change(search, { target: { value: "watches" } });
    expect(screen.getByText("BuildWatch")).toBeTruthy();
    expect(screen.queryByText("helper.lua")).toBeNull();
    fireEvent.change(search, { target: { value: "nothing like it" } });
    expect(
      screen.getByText('None of your widgets match "nothing like it".'),
    ).toBeTruthy();
  });

  it("turns every widget off in the set shown", () => {
    updateSets((s) => ({ ...s, global: { BuildWatch: true, Other: true } }));
    page();
    fireEvent.click(screen.getByRole("button", { name: "Turn all off" }));
    // Only the widgets listed here change.
    expect(readSets().global).toEqual({ BuildWatch: false, Other: true });
    expect(
      screen
        .getByRole("button", { name: "Turn all off" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("lands on the game's entry from a link naming one of its versions", () => {
    page("/library/widgets?game=Metal%20Factions%20v2.57");
    expect(
      screen.getByRole("combobox", { name: "Game" }).textContent,
    ).toContain("Metal Factions");
    expect(screen.getByRole("switch", { name: "BuildWatch on" })).toBeTruthy();
  });

  it("shows a game with an unknown handler every file, and says why", () => {
    page("/library/widgets?game=Mystery%201.0");
    expect(screen.getByRole("status").textContent).toContain(
      "does not recognise Mystery 1.0's widget handler",
    );
    expect(screen.getByText("helper.lua")).toBeTruthy();
  });

  it("switches a widget on for every game", () => {
    page();
    const buildWatch = screen.getByRole("switch", { name: "BuildWatch on" });
    expect(buildWatch.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(buildWatch);
    expect(readSets().global).toEqual({ BuildWatch: true });
    expect(readSets().overrides).toEqual({});
    // Two files share a name, so neither has a switch.
    expect(screen.queryByRole("switch", { name: "Twin on" })).toBeNull();
  });

  it("gives a game its own set on its first change, and drops it again", () => {
    updateSets((s) => ({ ...s, global: { BuildWatch: true } }));
    page("/library/widgets?game=Metal%20Factions");
    const buildWatch = screen.getByRole("switch", { name: "BuildWatch on" });
    expect(buildWatch.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(buildWatch);
    expect(readSets().global).toEqual({ BuildWatch: true });
    expect(readSets().overrides.MF).toEqual({ BuildWatch: false });
    expect(
      screen.getByText(
        "Metal Factions uses its own widgets, not the ones for all games.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Use the widgets for all games" }),
    );
    expect(readSets().overrides).toEqual({});
    expect(
      screen
        .getByRole("switch", { name: "BuildWatch on" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("opens the widget folder under the content root, not the engine's folder", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    expect(openPath).toHaveBeenCalledWith({
      path: "/home/player/.spring/LuaUI/Widgets",
    });
  });

  it("offers no settings when the engine does not say where its config is", () => {
    page("/library/widgets?game=Metal Factions v2.58");
    expect(
      screen.queryAllByRole("button", { name: /^Settings of / }).length,
    ).toBeGreaterThan(0);
    cleanup();
    list.configDir = undefined;
    page("/library/widgets?game=Metal Factions v2.58");
    expect(screen.queryAllByRole("button", { name: /^Settings of / })).toEqual(
      [],
    );
  });

  it("opens the drawer that adds a widget", () => {
    page();
    expect(
      screen.queryByRole("button", { name: "Choose a folder" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    expect(
      screen.getByRole("button", { name: "Choose a file or zip" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Choose a folder" }),
    ).toBeTruthy();
  });

  it("does not add a widget for a linked game that is not installed", () => {
    page("/library/widgets?game=Gone%201.0");
    expect(
      screen
        .getByRole("button", { name: "Add widget" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("offers no switch in a game whose handler is not recognised", () => {
    page("/library/widgets?game=Mystery%201.0");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("offers no switch for a linked game that is not installed", () => {
    page("/library/widgets?game=Gone%201.0");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("shows every game's unreadable file with all games picked", () => {
    files.files = new Map([
      ["Metal Factions", { kind: "error", error: "bad file" }],
    ]);
    page();
    expect(screen.getByText("Metal Factions: bad file")).toBeTruthy();
  });

  it("asks before removing a widget, naming the games that lose it", async () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Delete BuildWatch" }));
    expect(screen.getByText("Delete BuildWatch for all games?")).toBeTruthy();
    expect(
      screen.getByText(
        "It is deleted from every game that loads it: Metal Factions",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Coilbox cannot tell whether these games load it too: Mystery 1.0",
      ),
    ).toBeTruthy();
    expect(removeCalls).toEqual([]);
    // Nothing in a config file to offer to delete.
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: "Delete" })
          .every((b) => !b.hasAttribute("disabled")),
      ).toBe(true),
    );
    expect(
      screen.queryByText("Also delete its entries from the config files"),
    ).toBeNull();
  });

  it("removes a widget when confirmed, forgets it in the sets, and can restore it", async () => {
    updateSets((s) => ({ ...s, global: { BuildWatch: true, Other: true } }));
    page();
    fireEvent.click(screen.getByRole("button", { name: "Delete BuildWatch" }));
    const confirm = await waitFor(() => {
      const button = screen
        .getAllByRole("button", { name: "Delete" })
        .find((b) => b.className.includes("destructive"));
      if (!button || button.hasAttribute("disabled")) throw new Error("wait");
      return button;
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(screen.getByText("Deleted BuildWatch.")).toBeTruthy(),
    );
    expect(removeCalls).toEqual([
      {
        writeDir: "/home/player/.spring",
        files: ["LuaUI/Widgets/gui_build_watch.lua"],
        folders: [],
        label: "BuildWatch",
      },
    ]);
    expect(readSets().global).toEqual({ Other: true });
    expect(screen.getByText("/data/widget-backups/1-buildwatch")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() =>
      expect(
        screen.getByText("Restored BuildWatch, switched off."),
      ).toBeTruthy(),
    );
    expect(readSets().global).toEqual({ BuildWatch: false, Other: true });
  });

  it("shows where each widget is when there is more than one content root, and removes from that root", async () => {
    list.second = true;
    page();
    expect(
      screen.getByText(`${ROOT}/LuaUI/Widgets/gui_build_watch.lua`),
    ).toBeTruthy();
    expect(
      screen.getByText(`${SECOND}/LuaUI/Widgets/gui_build_watch.lua`),
    ).toBeTruthy();
    // Each says the other is the same widget, by where it is.
    expect(
      screen.getByText(
        `Has the same name as ${SECOND}/LuaUI/Widgets/gui_build_watch.lua, so they share one setting.`,
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Delete BuildWatch" })[1],
    );
    const confirm = await waitFor(() => {
      const button = screen
        .getAllByRole("button", { name: "Delete" })
        .find((b) => b.className.includes("destructive"));
      if (!button || button.hasAttribute("disabled")) throw new Error("wait");
      return button;
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(removeCalls).toHaveLength(1));
    expect(removeCalls[0]).toMatchObject({
      writeDir: SECOND,
      files: ["LuaUI/Widgets/gui_build_watch.lua"],
    });
  });

  it("keeps a way back for every removal, not only the last", async () => {
    page();
    for (let n = 1; n <= 2; n++) {
      fireEvent.click(
        screen.getByRole("button", { name: "Delete BuildWatch" }),
      );
      const confirm = await waitFor(() => {
        const button = screen
          .getAllByRole("button", { name: "Delete" })
          .find((b) => b.className.includes("destructive"));
        if (!button || button.hasAttribute("disabled")) throw new Error("wait");
        return button;
      });
      fireEvent.click(confirm);
      await waitFor(() =>
        expect(screen.getAllByText("Deleted BuildWatch.")).toHaveLength(n),
      );
    }
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
    // Restoring one leaves the other's button.
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
    await waitFor(() =>
      expect(
        screen.getByText("Restored BuildWatch, switched off."),
      ).toBeTruthy(),
    );
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(1);
  });

  it("deletes coilbox's own widget from its row, after asking", async () => {
    installedWidgets.add("blueprints");
    page();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Coilbox blueprints" }),
    );
    expect(
      screen.getByText("Delete Coilbox blueprints for all games?"),
    ).toBeTruthy();
    expect(widgetCalls).toEqual([]);
    fireEvent.click(
      within(screen.getByRole("dialog"))
        .getAllByRole("button", { name: "Delete" })
        .at(-1) as HTMLElement,
    );
    await waitFor(() =>
      expect(widgetCalls).toEqual([`remove blueprints in ${ROOT}`]),
    );
    // Its files go through the coilbox widget removal, not the backup one.
    expect(removeCalls).toEqual([]);
  });

  it("will not remove while a game is running", async () => {
    play.running = true;
    page();
    fireEvent.click(screen.getByRole("button", { name: "Delete BuildWatch" }));
    expect(
      screen.getByText("A game is running. Close it to delete widgets."),
    ).toBeTruthy();
    const confirm = screen
      .getAllByRole("button", { name: "Delete" })
      .find((b) => b.className.includes("destructive"));
    expect(confirm?.hasAttribute("disabled")).toBe(true);
  });

  it("shows a file it could not read", () => {
    files.files = new Map([
      [
        "Metal Factions",
        { kind: "error", error: "Coilbox could not read this file: x" },
      ],
    ]);
    page("/library/widgets?game=Metal%20Factions");
    expect(
      screen.getByText("Coilbox could not read this file: x"),
    ).toBeTruthy();
  });

  it("lists a game's own widgets and switches one in its config file", async () => {
    const config = "/home/player/.spring/engine/2026.09.01/LuaUI/Config/MF.lua";
    disk.set(
      config,
      'return {\n\torder = {\n\t\t["Unit Glow"] = 5,\n\t\tRadar = 0,\n\t},\n}\n',
    );
    files.files = new Map([
      [
        "Metal Factions",
        {
          kind: "ready",
          path: config,
          order: new Map([
            ["Unit Glow", 5],
            ["Radar", 0],
          ]),
        },
      ],
    ]);
    const shippedWidget = (path: string, name: string): GameWidget => ({
      path,
      archive: "mf.sdz",
      folder: "LuaUI/Widgets",
      nested: false,
      info: { name },
      error: null,
    });
    shipped.widgets = [
      shippedWidget("luaui/widgets/unit_glow.lua", "Unit Glow"),
      shippedWidget("luaui/widgets/radar.lua", "Radar"),
      shippedWidget("luaui/widgets/watch.lua", "BuildWatch"),
    ];
    page("/library/widgets?game=Metal%20Factions");
    expect(screen.getByText("Metal Factions's own widgets")).toBeTruthy();
    const glow = screen.getByRole("switch", { name: "Unit Glow on" });
    expect(glow.getAttribute("aria-checked")).toBe("true");
    expect(
      screen
        .getByRole("switch", { name: "Radar on" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    // The player's BuildWatch has the name, so only its switch sets it.
    expect(
      screen.getAllByRole("switch", { name: "BuildWatch on" }),
    ).toHaveLength(1);
    fireEvent.click(glow);
    await waitFor(() =>
      expect(disk.get(config)).toBe(
        'return {\n\torder = {\n\t\t["Unit Glow"] = 0,\n\t\tRadar = 0,\n\t},\n}\n',
      ),
    );
    // A game widget is no set's business.
    expect(readSets().global).toEqual({});
  });

  it("creates the config file when a game's own widget is switched before the game has saved one", async () => {
    files.files = new Map([["Metal Factions", { kind: "missing" }]]);
    const shippedWidget = (name: string, enabled: boolean): GameWidget => ({
      path: `luaui/widgets/${name}.lua`,
      archive: "mf.sdz",
      folder: "LuaUI/Widgets",
      nested: false,
      info: { name, enabled },
      error: null,
    });
    shipped.widgets = [
      shippedWidget("Glow", true),
      shippedWidget("Radar", false),
    ];
    page("/library/widgets?game=Metal%20Factions");
    // With no file, each widget is as its `GetInfo()` says.
    const glow = screen.getByRole("switch", { name: "Glow on" });
    expect(glow.getAttribute("aria-checked")).toBe("true");
    expect(
      screen
        .getByRole("switch", { name: "Radar on" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    fireEvent.click(glow);
    await waitFor(() => expect(disk.size).toBe(1));
    expect([...disk.values()]).toEqual([
      'return {\n\torder = {\n\t\t["Glow"] = 0,\n\t},\n}\n',
    ]);
  });

  describe("updates", () => {
    const url = "https://example.com/build_watch.lua";
    const recorded = () =>
      updateSources(() => [
        {
          root: ROOT,
          path: "LuaUI/Widgets/gui_build_watch.lua",
          url,
          sha256: "aaa",
          etag: null,
          autoUpdate: false,
        },
      ]);
    const fetched = (sha256: string): WidgetCheckAnswer => ({
      kind: "fetched",
      sha256,
      etag: null,
      problem: null,
    });

    it("marks a widget whose address holds a newer file", async () => {
      recorded();
      addresses.set(url, fetched("bbb"));
      page();
      expect(await screen.findByText("Update available")).toBeTruthy();
      expect(screen.getAllByText("Update available")).toHaveLength(1);
      expect(checkCalls).toEqual([url]);
    });

    it("says why a check failed only when asked", async () => {
      recorded();
      addresses.set(url, {
        kind: "failed",
        problem: { kind: "status", status: 404 },
      });
      page();
      const mark = await screen.findByRole("button", {
        name: "Update check failed",
      });
      const reason = "The address answered with HTTP status 404.";
      expect(screen.queryByText(reason)).toBeNull();
      fireEvent.click(mark);
      expect(screen.getByText(reason)).toBeTruthy();
      expect(screen.queryByText("Update available")).toBeNull();
    });

    it.each([
      [
        { kind: "unreachable", detail: "dns error" },
        "Coilbox could not reach the address: dns error",
      ],
      [{ kind: "tooLarge" }, "The file at the address is larger than 512 KiB."],
      [{ kind: "notText" }, "The file at the address is not text."],
      [
        { kind: "noInfo", detail: "unexpected symbol" },
        "Coilbox could not read GetInfo() in the file at the address: unexpected symbol",
      ],
      [{ kind: "noHeader" }, "The file at the address has no @updateURL line."],
    ] as const)("words the reason %o", async (problem, reason) => {
      recorded();
      addresses.set(url, { kind: "failed", problem });
      page();
      fireEvent.click(
        await screen.findByRole("button", { name: "Update check failed" }),
      );
      expect(screen.getByText(reason)).toBeTruthy();
    });

    it("shows nothing new on a widget that is up to date or has no record", async () => {
      recorded();
      addresses.set(url, fetched("aaa"));
      page();
      await waitFor(() => expect(checkCalls).toEqual([url]));
      expect(screen.queryByText("Update available")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Update check failed" }),
      ).toBeNull();
    });

    it("checks again each time the page opens, not on a redraw", async () => {
      recorded();
      const first = page();
      await waitFor(() => expect(checkCalls).toHaveLength(1));
      fireEvent.change(
        screen.getByRole("searchbox", { name: "Search widgets" }),
        { target: { value: "build" } },
      );
      expect(checkCalls).toHaveLength(1);
      first.unmount();
      page();
      await waitFor(() => expect(checkCalls).toHaveLength(2));
    });
  });

  describe("showing on the hub", () => {
    afterEach(() => {
      scan.files[0].updateUrl = null;
    });

    it("offers it only on a widget with an update address", () => {
      page();
      expect(screen.queryByRole("button", { name: /^Show on hub/ })).toBeNull();
      cleanup();
      scan.files[0].updateUrl = "https://example.com/build_watch.lua";
      page();
      expect(
        screen
          .getAllByRole("button", { name: /^Show on hub/ })
          .map((b) => b.getAttribute("aria-label")),
      ).toEqual(["Show on hub: BuildWatch"]);
    });
  });

  describe("updating", () => {
    const url = "https://example.com/build_watch.lua";
    const path = "LuaUI/Widgets/gui_build_watch.lua";
    const file = { root: ROOT, path };
    const backup = "/data/widget-backups/1-gui_build_watch";
    const done: WidgetUpdateOutcome = {
      kind: "updated",
      sha256: "bbb",
      etag: null,
      updateUrl: url,
      copies: [file],
      backups: [backup],
    };
    const build = () => scan.files[0];
    beforeEach(() => {
      build().sha256 = "aaa";
      updateSources(() => [
        { ...file, url, sha256: "aaa", etag: null, autoUpdate: false },
      ]);
      addresses.set(url, {
        kind: "fetched",
        sha256: "bbb",
        etag: null,
        problem: null,
      });
    });
    afterEach(() => {
      build().sha256 = null;
    });
    const update = async () =>
      fireEvent.click(
        await screen.findByRole("button", { name: "Update BuildWatch" }),
      );

    const autoSwitch = () =>
      screen.getByRole("switch", { name: "Auto-update BuildWatch" });

    it("starts with auto-update off, and updates once it is turned on", async () => {
      updateAnswers.push(done);
      page();
      expect(await screen.findByText("Update available")).toBeTruthy();
      expect(autoSwitch().getAttribute("aria-checked")).toBe("false");
      expect(updateCalls).toEqual([]);
      fireEvent.click(autoSwitch());
      expect(
        await screen.findByText(/^Updated automatically on /),
      ).toBeTruthy();
      expect(autoSwitch().getAttribute("aria-checked")).toBe("true");
      expect(screen.queryByText("Update available")).toBeNull();
      expect(updateCalls).toHaveLength(1);
    });

    it("leaves an edited file with auto-update on for the player to confirm", async () => {
      build().sha256 = "mine";
      updateSources((s) => s.map((r) => ({ ...r, autoUpdate: true })));
      const confirm: WidgetUpdateOutcome = {
        kind: "confirm",
        edited: [file],
        startsOrders: [],
      };
      updateAnswers.push(confirm, confirm);
      page();
      await waitFor(() => expect(updateCalls).toHaveLength(1));
      expect(screen.getByText("Edited")).toBeTruthy();
      expect(screen.queryByText(/^Updated automatically on /)).toBeNull();
      await update();
      expect(
        await screen.findByRole("button", { name: "Update anyway" }),
      ).toBeTruthy();
    });

    it("offers no update on a widget that is up to date", async () => {
      addresses.clear();
      page();
      await waitFor(() => expect(checkCalls).toHaveLength(1));
      expect(
        screen.queryByRole("button", { name: "Update BuildWatch" }),
      ).toBeNull();
      expect(screen.queryByText("Edited")).toBeNull();
    });

    it("updates an unedited file at one press and says where the old one went", async () => {
      updateAnswers.push(done);
      page();
      await update();
      expect(await screen.findByText("Updated BuildWatch.")).toBeTruthy();
      expect(screen.getByText(backup)).toBeTruthy();
      expect(updateCalls).toEqual([
        {
          url,
          copies: [{ ...file, sha256: "aaa" }],
          acceptEdited: false,
          acceptOrders: false,
        },
      ]);
      expect(screen.queryByText("Update available")).toBeNull();
      // The list still holds the file as it was read, which is not an edit.
      expect(screen.queryByText("Edited")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Open backup" }));
      expect(openPath).toHaveBeenLastCalledWith({ path: backup });
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByText("Updated BuildWatch.")).toBeNull();
    });

    it("says a file was edited whether or not it has an update", async () => {
      build().sha256 = "mine";
      addresses.clear();
      page();
      expect(await screen.findByText("Edited")).toBeTruthy();
      expect(screen.getAllByText("Edited")).toHaveLength(1);
    });

    const edited =
      "These files have been edited. Updating replaces the changes. A backup keeps them.";
    const orders =
      "The new version gives orders to units, which the installed one does not.";

    it.each([
      ["an edited file", [file], [], [edited], [orders]],
      ["a file that starts giving orders", [], [file], [orders], [edited]],
      ["both", [file], [file], [edited, orders], []],
    ])(
      "asks before replacing %s",
      async (_, editedFiles, startsOrders, said, unsaid) => {
        updateAnswers.push(
          { kind: "confirm", edited: editedFiles, startsOrders },
          done,
        );
        page();
        await update();
        const confirm = await screen.findByRole("button", {
          name: "Update anyway",
        });
        for (const text of said) expect(screen.getByText(text)).toBeTruthy();
        for (const text of unsaid) expect(screen.queryByText(text)).toBeNull();
        expect(updateCalls).toHaveLength(1);
        fireEvent.click(confirm);
        expect(await screen.findByText("Updated BuildWatch.")).toBeTruthy();
        expect(updateCalls[1]).toMatchObject({
          acceptEdited: editedFiles.length > 0,
          acceptOrders: startsOrders.length > 0,
        });
      },
    );

    it("writes nothing more when the question is cancelled", async () => {
      updateAnswers.push({ kind: "confirm", edited: [file], startsOrders: [] });
      page();
      await update();
      fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
      expect(screen.queryByText(edited)).toBeNull();
      expect(updateCalls).toHaveLength(1);
      expect(screen.getByText("Update available")).toBeTruthy();
    });

    it("checks again, and says nothing, when there was nothing to write", async () => {
      updateAnswers.push({ ...done, copies: [], backups: [] });
      page();
      await waitFor(() => expect(checkCalls).toHaveLength(1));
      addresses.clear();
      await update();
      await waitFor(() =>
        expect(screen.queryByText("Update available")).toBeNull(),
      );
      expect(checkCalls).toHaveLength(2);
      expect(screen.queryByText("Updated BuildWatch.")).toBeNull();
    });

    it("says why the address gave nothing to update to", async () => {
      updateAnswers.push({ kind: "failed", problem: { kind: "tooLarge" } });
      page();
      await update();
      expect(
        await screen.findByText(
          "The file at the address is larger than 512 KiB.",
        ),
      ).toBeTruthy();
      expect(screen.queryByText("Updated BuildWatch.")).toBeNull();
    });

    it("says why an update could not be written, and tries again", async () => {
      page();
      await update();
      expect((await screen.findByRole("alert")).textContent).toContain(
        "the disk is full",
      );
      updateAnswers.push(done);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("Updated BuildWatch.")).toBeTruthy();
    });
  });

  describe("resetting", () => {
    const config = `${list.configDir}/LuaUI/Config/MF.lua`;
    const text =
      'return {\n\tdata = {\n\t\tBuildWatch = { x = 1 },\n\t\tGlow = { size = 3 },\n\t},\n\torder = {\n\t\t["BuildWatch"] = 2,\n\t\t["Glow"] = 0,\n\t\t["Theirs"] = 5,\n\t},\n}\n';
    const glow: GameWidget = {
      path: "luaui/widgets/glow.lua",
      archive: "mf.sdz",
      folder: "LuaUI/Widgets",
      nested: false,
      info: { name: "Glow", enabled: true },
      error: null,
    };
    const ready = () => {
      disk.set(config, text);
      shipped.widgets = [glow];
      files.files = new Map([
        [
          "Metal Factions",
          {
            kind: "ready",
            path: config,
            order: new Map([
              ["BuildWatch", 2],
              ["Glow", 0],
              ["Theirs", 5],
            ]),
          },
        ],
      ]);
    };
    const resetWith = (label: string) => {
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    };

    it("offers neither reset before the game has saved a file", () => {
      shipped.widgets = [glow];
      files.files = new Map([["Metal Factions", { kind: "missing" }]]);
      page("/library/widgets?game=Metal%20Factions");
      expect(
        screen.queryByRole("button", { name: "Reset game widgets" }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Reset user widgets" }),
      ).toBeNull();
    });

    it("clears a game widget's on or off and saved settings, and leaves the player's", async () => {
      ready();
      page("/library/widgets?game=Metal%20Factions");
      resetWith("Reset game widgets");
      await waitFor(() => expect(disk.get(config)).not.toBe(text));
      const after = disk.get(config) ?? "";
      expect(after).not.toContain("Glow");
      expect(after).toContain("BuildWatch = { x = 1 }");
      expect(after).toContain('["BuildWatch"] = 2');
      expect(after).toContain('["Theirs"] = 5');
      // The file as it was is kept beside it.
      expect([...disk.values()]).toContain(text);
    });

    it("clears the player's widgets' on or off and saved settings, switches them off, and leaves the game's", async () => {
      ready();
      updateSets((s) => ({ ...s, global: { BuildWatch: true } }));
      page("/library/widgets?game=Metal%20Factions");
      resetWith("Reset user widgets");
      await waitFor(() => expect(disk.get(config)).not.toBe(text));
      const after = disk.get(config) ?? "";
      expect(after).not.toContain("BuildWatch");
      expect(after).toContain("Glow = { size = 3 }");
      expect(after).toContain('["Glow"] = 0');
      // Coilbox writes the set at launch, so it must say off too.
      await waitFor(() =>
        expect(readSets().overrides.MF?.BuildWatch).toBe(false),
      );
      expect(readSets().global).toEqual({ BuildWatch: true });
      expect([...disk.values()]).toContain(text);
    });
  });

  it("shows a player's unchosen widget at its default until the game has a file", () => {
    const info = scan.files[0].info;
    if (!info) throw new Error("the fixture's first widget declares nothing");
    info.enabled = true;
    try {
      const on = () =>
        screen
          .getByRole("switch", { name: "BuildWatch on" })
          .getAttribute("aria-checked");
      files.files = new Map([["Metal Factions", { kind: "missing" }]]);
      const missing = page("/library/widgets?game=Metal%20Factions");
      expect(on()).toBe("true");
      missing.unmount();
      // With a file, the set says, and the set has no choice for it.
      files.files = new Map([
        [
          "Metal Factions",
          { kind: "ready", path: "/x/MF.lua", order: new Map() },
        ],
      ]);
      page("/library/widgets?game=Metal%20Factions");
      expect(on()).toBe("false");
    } finally {
      delete info.enabled;
    }
  });

  it("lines a game's own widgets up with the player's by using one table", () => {
    shipped.widgets = [
      {
        path: "luaui/widgets/radar.lua",
        archive: "mf.sdz",
        folder: "LuaUI/Widgets",
        nested: false,
        info: { name: "Radar" },
        error: null,
      },
    ];
    page("/library/widgets?game=Metal%20Factions");
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.getByText("Your widgets")).toBeTruthy();
    expect(screen.getByText("Metal Factions's own widgets")).toBeTruthy();
  });

  it("will not switch a player's widget while a game is running", () => {
    play.running = true;
    const all = page();
    expect(
      screen
        .getByRole("switch", { name: "BuildWatch on" })
        .hasAttribute("disabled"),
    ).toBe(true);
    all.unmount();
    page("/library/widgets?game=Metal%20Factions");
    expect(
      screen
        .getByRole("switch", { name: "BuildWatch on" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("will not switch a game's own widget while a game is running", () => {
    play.running = true;
    shipped.widgets = [
      {
        path: "luaui/widgets/radar.lua",
        archive: "mf.sdz",
        folder: "LuaUI/Widgets",
        nested: false,
        info: { name: "Radar" },
        error: null,
      },
    ];
    page("/library/widgets?game=Metal%20Factions");
    expect(
      screen.getByRole("switch", { name: "Radar on" }).hasAttribute("disabled"),
    ).toBe(true);
  });
});

function Go({ onNavigate }: { onNavigate: (go: NavigateFunction) => void }) {
  onNavigate(useNavigate());
  return null;
}

describe("a hub widget link (issue #5552)", () => {
  const stubHub = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
  afterEach(() => vi.unstubAllGlobals());

  it("opens the Add a widget drawer on the listing, and forgets it once closed", async () => {
    stubHub();
    page("/library/widgets?hubWidget=w1");
    const drawer = within(
      (await screen.findByRole("heading", { name: "Add a widget" })).closest(
        "aside",
      ) as HTMLElement,
    );
    await drawer.findByText("This widget is no longer on the hub.");
    fireEvent.click(drawer.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await drawer.findByRole("textbox", { name: "Address" });
    expect(
      screen.queryByText("This widget is no longer on the hub."),
    ).toBeNull();
  });

  it("is refused while the drawer is already open", async () => {
    stubHub();
    let go: NavigateFunction | undefined;
    render(
      <MemoryRouter initialEntries={["/library/widgets"]}>
        <Go
          onNavigate={(navigate) => {
            go = navigate;
          }}
        />
        <WidgetsPage />
      </MemoryRouter>,
    );
    const open = await screen.findByRole("button", { name: "Add widget" });
    await waitFor(() => expect(open.hasAttribute("disabled")).toBe(false));
    fireEvent.click(open);
    act(() => void go?.("/library/widgets?hubWidget=w1"));
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        body: "Close the Add a widget panel, then open this link again.",
        level: "error",
      }),
    );
    expect(
      screen.queryByText("This widget is no longer on the hub."),
    ).toBeNull();
  });
});
