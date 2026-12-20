// @vitest-environment happy-dom
/**
 * Adding a widget (issue #1286): the drawer shows what the pick holds and where
 * it goes before it copies anything, asks before it replaces a widget that is
 * already there, and switches the new widget on in the set being looked at.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetAddOutcome, WidgetPlan } from "@/content/bindings";
import type { WidgetHandler } from "../handlers";
import type { GameHandler } from "../widgetList";

const openDialog = vi.fn();
const plan = vi.fn();
const add = vi.fn();
const fetchWidget = vi.fn();
const switchAdded = vi.fn();
const onAdded = vi.fn();

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => openDialog(...args),
}));

vi.mock("@/content/bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("@/content/bindings");
  return {
    ...actual,
    contentOpenPath: vi.fn(async () => ({})),
    contentWidgetPlan: (args: unknown) => plan(args),
    contentWidgetAdd: (args: unknown) => add(args),
    contentWidgetFetch: (args: unknown) => fetchWidget(args),
  };
});

vi.mock("@/hub/config", () => ({
  useHubUrl: () => "https://hub.example",
  useTrustedHubUrl: () => "https://hub.example",
}));

const { counting } = vi.hoisted(() => ({ counting: { on: true } }));
vi.mock("@/profile/profile", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("@/profile/profile");
  return { ...actual, isHubImportCountEnabled: () => counting.on };
});

vi.mock("../widgetSync", () => ({
  switchAddedWidgets: (args: unknown) => switchAdded(args),
}));

const { AddWidgetDrawer } = await import("./AddWidgetDrawer");
const { readSources, resetSources, updateSources } = await import(
  "../widgetSources"
);

const config = { files: ["{short}.lua"], shape: "nested" } as const;
const engine: WidgetHandler = {
  id: "engine",
  family: "engine",
  folders: ["LuaUI/Widgets"],
  subfolders: false,
  config,
};
const sf: WidgetHandler = { ...engine, id: "sf", folders: ["LuaUI/widgets"] };

const games: GameHandler[] = [
  { game: "Metal Factions v2.58", shortName: "MF", handler: engine },
  { game: "Splinter Faction 0.1", shortName: "SF", handler: sf },
  { game: "Mystery 1.0", handler: null },
];

const flat: WidgetPlan = {
  files: ["gui_radar.lua"],
  widgets: [
    { path: "gui_radar.lua", name: "Radar", nested: false, error: null },
  ],
  rml: false,
  tooDeep: [],
};

const render_ = (
  props: {
    game?: GameHandler;
    setKey?: string | null;
    hubWidget?: string;
  } = {},
) =>
  render(
    <AddWidgetDrawer
      widgetDir="/content"
      writeDir="/spring"
      games={games}
      caseSensitive={false}
      setKey={null}
      onAdded={onAdded}
      {...props}
    />,
  );

const choose = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await screen.findByRole("button", { name: "Add widget" });
};

const added = (backup: string | null = null): WidgetAddOutcome => ({
  kind: "added",
  folders: ["LuaUI/Widgets"],
  widgets: flat.widgets,
  written: [
    {
      path: "LuaUI/Widgets/gui_radar.lua",
      updateUrl: "https://example.com/gui_radar.lua",
      sha256: "aaa",
    },
  ],
  removed: [],
  backup,
});

beforeEach(() => {
  counting.on = true;
  openDialog.mockResolvedValue("/downloads/gui_radar.lua");
  plan.mockResolvedValue(flat);
  add.mockResolvedValue(added());
  switchAdded.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.clearAllMocks();
  updateSources(() => []);
  resetSources();
});

describe("AddWidgetDrawer", () => {
  it("shows what was picked and where it goes before copying anything", async () => {
    render_();
    await choose("Choose a file or zip");
    expect(plan).toHaveBeenCalledWith({ source: "/downloads/gui_radar.lua" });
    expect(screen.getByText("Radar")).toBeTruthy();
    // Case folds here, so the two spellings are one folder.
    expect(screen.getByText("LuaUI/Widgets")).toBeTruthy();
    expect(
      screen.getByText("Metal Factions v2.58, Splinter Faction 0.1"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Coilbox does not recognise Mystery 1.0's widget handler/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Switched on for All games, off everywhere else."),
    ).toBeTruthy();
    expect(add).not.toHaveBeenCalled();
  });

  it("copies the widget and switches it on in the set it was looking at", async () => {
    render_({ setKey: null });
    await choose("Choose a file or zip");
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await screen.findByText("Added to LuaUI/Widgets.");
    // The widget goes under the content root, and the games' config files in
    // the engine's write folder (issue #4856).
    expect(add).toHaveBeenCalledWith({
      writeDir: "/content",
      source: "/downloads/gui_radar.lua",
      folders: ["LuaUI/Widgets"],
      replace: false,
    });
    expect(switchAdded).toHaveBeenCalledWith({
      widgetDir: "/content",
      writeDir: "/spring",
      games,
      key: null,
      names: ["Radar"],
    });
    expect(onAdded).toHaveBeenCalled();
    expect(readSources()).toMatchObject([
      { root: "/content", path: "LuaUI/Widgets/gui_radar.lua", sha256: "aaa" },
    ]);
  });

  it("adds for the picked game alone, in its own set", async () => {
    render_({ game: games[1], setKey: "SF" });
    await choose("Choose a file or zip");
    expect(screen.getByText("LuaUI/widgets")).toBeTruthy();
    expect(
      screen.getByText(
        "Switched on for Splinter Faction 0.1, off everywhere else.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await waitFor(() => expect(switchAdded).toHaveBeenCalled());
    expect(add.mock.calls[0][0].folders).toEqual(["LuaUI/widgets"]);
    expect(switchAdded.mock.calls[0][0].key).toBe("SF");
  });

  it("says when a widget in a subfolder will not load in a game", async () => {
    plan.mockResolvedValue({
      files: ["Pack/gui_radar.lua"],
      widgets: [
        {
          path: "Pack/gui_radar.lua",
          name: "Radar",
          nested: true,
          error: null,
        },
      ],
      rml: false,
      tooDeep: [],
    });
    openDialog.mockResolvedValue("/downloads/pack");
    render_();
    await choose("Choose a folder");
    expect(openDialog.mock.calls[0][0].directory).toBe(true);
    expect(
      screen.getByText(
        /widget sits in a subfolder, which these games do not load/,
      ),
    ).toBeTruthy();
  });

  it("asks before replacing, then replaces and keeps the old widget's setting", async () => {
    add.mockResolvedValueOnce({
      kind: "conflicts",
      conflicts: [
        { path: "LuaUI/Widgets/old.lua", name: "Radar", reason: "name" },
      ],
    });
    add.mockResolvedValueOnce(added("/data/widget-backups/1-radar"));
    render_();
    await choose("Choose a file or zip");
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await screen.findByText("Replace what is already there?");
    expect(screen.getByText("LuaUI/Widgets/old.lua")).toBeTruthy();
    expect(switchAdded).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await screen.findByText("Added to LuaUI/Widgets.");
    expect(add.mock.calls[1][0].replace).toBe(true);
    expect(screen.getByText(/widget-backups\/1-radar/)).toBeTruthy();
    // Replacing a widget of the same name keeps the setting it had.
    expect(switchAdded.mock.calls[0][0].names).toEqual([]);
  });

  it("cancels a replace without writing", async () => {
    add.mockResolvedValueOnce({
      kind: "conflicts",
      conflicts: [
        { path: "LuaUI/Widgets/gui_radar.lua", name: null, reason: "path" },
      ],
    });
    render_();
    await choose("Choose a file or zip");
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await screen.findByText("Replace what is already there?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Replace what is already there?")).toBeNull();
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("shows why a pick could not be read", async () => {
    plan.mockRejectedValue(new Error("pick a .lua file, a .zip or a folder"));
    render_();
    fireEvent.click(
      screen.getByRole("button", { name: "Choose a file or zip" }),
    );
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Add widget" })).toBeNull();
  });

  it("says when a file is too deep for any game and offers no add when no widget is left", async () => {
    plan.mockResolvedValue({
      files: ["repo-main/widgets/gui_radar.lua"],
      widgets: [],
      rml: false,
      tooDeep: ["repo-main/widgets/gui_radar.lua"],
    });
    render_();
    fireEvent.click(
      screen.getByRole("button", { name: "Choose a file or zip" }),
    );
    await screen.findByText(/more than one folder down, which no game loads/);
    expect(screen.getByText(/repo-main\/widgets\/gui_radar.lua/)).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Add widget" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("offers nothing to add for a game whose handler is not recognised", async () => {
    render_({ game: games[2], setKey: null });
    fireEvent.click(
      screen.getByRole("button", { name: "Choose a file or zip" }),
    );
    await screen.findByText("No installed game with a folder for this widget.");
    expect(
      screen
        .getByRole("button", { name: "Add widget" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  const paste = (url: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Address" }), {
      target: { value: url },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add from address" }));
  };
  const address = "https://example.com/gui_radar.lua";

  it("plans and adds the file at a pasted address, recording its ETag", async () => {
    const pasted = `${address}#top`;
    fetchWidget.mockResolvedValue({
      kind: "fetched",
      // The record takes the address the file names, not the one pasted.
      url: address,
      source: "/cache/widget-fetch/gui_radar.lua",
      sha256: "aaa",
      etag: '"v1"',
    });
    render_();
    paste(`  ${pasted} `);
    await screen.findByText("Radar");
    expect(fetchWidget).toHaveBeenCalledWith({ url: pasted });
    expect(plan).toHaveBeenCalledWith({
      source: "/cache/widget-fetch/gui_radar.lua",
    });
    expect(screen.getByText(pasted)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await screen.findByText("Added to LuaUI/Widgets.");
    expect(add.mock.calls[0][0].source).toBe(
      "/cache/widget-fetch/gui_radar.lua",
    );
    expect(readSources()).toEqual([
      {
        root: "/content",
        path: "LuaUI/Widgets/gui_radar.lua",
        url: address,
        sha256: "aaa",
        etag: '"v1"',
        autoUpdate: false,
      },
    ]);
  });

  it("names the address a refused file's header names", async () => {
    fetchWidget.mockResolvedValue({
      kind: "otherAddress",
      updateUrl: "https://example.com/moved.lua",
    });
    render_();
    paste(address);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("https://example.com/moved.lua");
    expect(plan).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Add widget" })).toBeNull();
  });

  it.each([
    [{ kind: "noInfo", detail: "no GetInfo" }, /could not read GetInfo/],
    [{ kind: "unreachable", detail: "refused" }, /could not reach the address/],
  ])("says why an address gave no widget: %o", async (problem, message) => {
    fetchWidget.mockResolvedValue({ kind: "failed", problem });
    render_();
    paste(address);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(message);
    expect(plan).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Add widget" })).toBeNull();
  });

  const listing = {
    id: "w1",
    source_url: address,
    title: "Radar overlay",
    description: "Shows radar.",
    author: "Ada",
    licence: null,
    games: ["MF", "SF"],
    sha256: "aaa",
    size: 10,
    fetched_at: null,
  };
  const hubAnswers = (body: unknown, status = 200) => {
    const fetched = vi.fn(
      async () => new Response(JSON.stringify(body), { status }),
    );
    vi.stubGlobal("fetch", fetched);
    return fetched;
  };
  const addressBox = () =>
    screen.getByRole("textbox", { name: "Address" }) as HTMLInputElement;

  it("shows a hub listing and contacts its source only once asked", async () => {
    const hub = hubAnswers(listing);
    fetchWidget.mockResolvedValue({
      kind: "fetched",
      url: address,
      source: "/cache/widget-fetch/gui_radar.lua",
      sha256: "aaa",
      etag: null,
    });
    render_({ hubWidget: "w1" });
    await screen.findByText("Radar overlay");
    expect(hub).toHaveBeenCalledWith(
      "https://hub.example/api/v1/widgets/w1",
      expect.anything(),
    );
    expect(screen.getByText("By Ada")).toBeTruthy();
    expect(screen.getByText("MF, SF")).toBeTruthy();
    expect(screen.getByText(address)).toBeTruthy();
    expect(addressBox().value).toBe(address);
    expect(fetchWidget).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add from address" }));
    await screen.findByText("Radar");
    expect(fetchWidget).toHaveBeenCalledWith({ url: address });
    // The listing already shows the address, so it is not repeated.
    expect(screen.getAllByText(address)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    await screen.findByText("Added to LuaUI/Widgets.");
    expect(readSources()).toMatchObject([{ url: address, autoUpdate: false }]);
  });

  describe("telling the hub about an install", () => {
    const INSTALLED = "https://hub.example/api/v1/widgets/w1/installed";
    const fetchedAddress = {
      kind: "fetched",
      url: address,
      source: "/cache/widget-fetch/gui_radar.lua",
      sha256: "aaa",
      etag: null,
    };
    type Hub = { mock: { calls: unknown[][] } };
    const installPosts = (hub: Hub) =>
      hub.mock.calls.filter(([url]) => String(url).endsWith("/installed"));
    const fromListing = async (hub: Hub) => {
      render_({ hubWidget: "w1" });
      await screen.findByText("Radar overlay");
      fireEvent.click(screen.getByRole("button", { name: "Add from address" }));
      await screen.findByText("Radar");
      expect(installPosts(hub)).toHaveLength(0);
    };

    it("sends one request with the listing id once the widget is added", async () => {
      const hub = hubAnswers(listing);
      fetchWidget.mockResolvedValue(fetchedAddress);
      await fromListing(hub);
      fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
      await screen.findByText("Added to LuaUI/Widgets.");
      expect(installPosts(hub)).toEqual([[INSTALLED, { method: "POST" }]]);
    });

    it("sends nothing when the player does not add it", async () => {
      const hub = hubAnswers(listing);
      fetchWidget.mockResolvedValue(fetchedAddress);
      await fromListing(hub);
      expect(add).not.toHaveBeenCalled();
      expect(installPosts(hub)).toHaveLength(0);
    });

    it("sends nothing for a pasted address", async () => {
      const hub = hubAnswers(listing);
      fetchWidget.mockResolvedValue(fetchedAddress);
      render_();
      paste(address);
      await screen.findByText("Radar");
      fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
      await screen.findByText("Added to LuaUI/Widgets.");
      expect(hub).not.toHaveBeenCalled();
    });

    it("sends nothing when the player swaps in another address", async () => {
      const hub = hubAnswers(listing);
      fetchWidget.mockResolvedValue(fetchedAddress);
      render_({ hubWidget: "w1" });
      await screen.findByText("Radar overlay");
      paste("https://example.com/other.lua");
      await screen.findByText("Radar");
      fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
      await screen.findByText("Added to LuaUI/Widgets.");
      expect(installPosts(hub)).toHaveLength(0);
    });

    it("sends nothing when it replaces a widget of the same name", async () => {
      const hub = hubAnswers(listing);
      fetchWidget.mockResolvedValue(fetchedAddress);
      add.mockResolvedValueOnce({
        kind: "conflicts",
        conflicts: [
          { path: "LuaUI/Widgets/old.lua", name: "Radar", reason: "name" },
        ],
      });
      await fromListing(hub);
      fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
      await screen.findByText("Replace what is already there?");
      fireEvent.click(screen.getByRole("button", { name: "Replace" }));
      await screen.findByText("Added to LuaUI/Widgets.");
      expect(installPosts(hub)).toHaveLength(0);
    });

    it("sends nothing when the distribution switched counting off", async () => {
      counting.on = false;
      const hub = hubAnswers(listing);
      fetchWidget.mockResolvedValue(fetchedAddress);
      await fromListing(hub);
      fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
      await screen.findByText("Added to LuaUI/Widgets.");
      expect(installPosts(hub)).toHaveLength(0);
    });

    it("still adds the widget when the hub cannot be reached", async () => {
      const hub = vi.fn(async (url: unknown) => {
        if (String(url).endsWith("/installed")) throw new Error("offline");
        return new Response(JSON.stringify(listing), { status: 200 });
      });
      vi.stubGlobal("fetch", hub);
      fetchWidget.mockResolvedValue(fetchedAddress);
      render_({ hubWidget: "w1" });
      await screen.findByText("Radar overlay");
      fireEvent.click(screen.getByRole("button", { name: "Add from address" }));
      await screen.findByText("Radar");
      fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
      await screen.findByText("Added to LuaUI/Widgets.");
      expect(installPosts(hub)).toHaveLength(1);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(switchAdded).toHaveBeenCalled();
    });
  });

  it("says a listing that answers 404 is no longer on the hub", async () => {
    hubAnswers({ error: "Widget not found." }, 404);
    render_({ hubWidget: "gone" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This widget is no longer on the hub.");
    expect(addressBox().value).toBe("");
    expect(fetchWidget).not.toHaveBeenCalled();
  });

  it("says when a listing's source cannot be reached", async () => {
    hubAnswers(listing);
    fetchWidget.mockResolvedValue({
      kind: "failed",
      problem: { kind: "unreachable", detail: "refused" },
    });
    render_({ hubWidget: "w1" });
    await screen.findByText("Radar overlay");
    fireEvent.click(screen.getByRole("button", { name: "Add from address" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/could not reach the address/);
    expect(screen.queryByRole("button", { name: "Add widget" })).toBeNull();
  });
});
