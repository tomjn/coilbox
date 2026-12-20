// @vitest-environment happy-dom
/**
 * Settings > Skins and the trial bar (issue #5797). The plugin is faked with the
 * same memory it has: installed skins, and a trial id that a page reload keeps
 * and a restart loses. `boot` is what `main.tsx` does after either.
 */
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";
import type { Profile } from "../profile/profile";

const plugin = vi.hoisted(() => ({
  trial: null as string | null,
  skins: {} as Record<string, Record<string, unknown>>,
  bundled: {} as Record<string, Record<string, unknown>>,
  discard: vi.fn(),
  commit: vi.fn(),
  update: vi.fn(),
}));
const app = vi.hoisted(() => ({
  source: "default" as "default" | "file",
  distribution: {} as Record<string, unknown>,
  reload: vi.fn(),
  open: vi.fn(),
  stage: vi.fn(),
  stageFolder: vi.fn(),
  github: vi.fn(),
  release: vi.fn(),
}));

const files = (json: Record<string, unknown>) => ({
  json: JSON.stringify(json),
  files: ["skin.json"],
  texts: {},
});

vi.mock("./bindings", () => ({
  skinList: async () => ({
    items: Object.entries(plugin.skins).map(([id, json]) => ({
      id,
      name: json.name,
      source: json.folder
        ? { type: "folder", path: json.folder }
        : json.fromGithub
          ? { type: "github", repo: "a/b", tag: "v1" }
          : { type: "file" },
      agreed: { css: false, panel: false, sound: false, atMs: 1 },
      autoUpdate: json.autoUpdate === true,
    })),
    bundled: Object.keys(plugin.bundled).map((id) => ({ id, problem: null })),
  }),
  skinRead: async ({ id }: { id: string }) => {
    if (plugin.bundled[id]) return files(plugin.bundled[id]);
    if (!plugin.skins[id]) throw new Error("no such skin");
    if (plugin.skins[id].gone)
      throw new Error(`The folder ${plugin.skins[id].folder} is gone.`);
    return files(plugin.skins[id]);
  },
  skinRemove: async ({ id }: { id: string }) => {
    delete plugin.skins[id];
    return {};
  },
  skinStage: (args: unknown) => app.stage(args),
  skinStageFolder: (args: unknown) => app.stageFolder(args),
  skinCommit: (args: unknown) => plugin.commit(args),
  skinUpdate: (args: unknown) => plugin.update(args),
  skinSettle: async () => ({}),
  skinAutoUpdate: async ({ id, on }: { id: string; on: boolean }) => {
    plugin.skins[id].autoUpdate = on;
    return { id, name: plugin.skins[id].name, autoUpdate: on };
  },
  skinDiscard: (args: unknown) => plugin.discard(args),
  skinTrialSet: async ({ id }: { id: string | null }) => {
    plugin.trial = id;
    return {};
  },
  skinTrialGet: async () => ({ id: plugin.trial }),
}));
vi.mock("../profile/profile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/profile")>()),
  getDistributionProfile: () => app.distribution,
  getProfileSource: () => app.source,
}));
vi.mock("../profile/authoring", () => ({ reloadProfile: app.reload }));
vi.mock("@/hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/config")),
  useTrustedHubUrl: () => null,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: app.open }));
vi.mock("./github", () => ({ stageGithubSkin: app.github }));
vi.mock("../game-updates/bindings", () => ({
  dlGithubLatestRelease: app.release,
}));

const { applyActiveSkin, getActiveSkin, ACTIVE_SKIN_KEY, SHOW_ALL_KEY } =
  await import("./activeSkin");
const { default: SkinsSettings } = await import("./SkinsSettings");
const { SkinTrialBar } = await import("./SkinTrialBar");
const { default: skinsPlugin } = await import("./index");
const { installsAllowed } = await import("./offer");

let storage = memorySettingsStorage();
const kept = () => {
  const raw = storage.get(ACTIVE_SKIN_KEY);
  return raw === null ? null : JSON.parse(raw);
};
const keep = (id: string) => storage.set(ACTIVE_SKIN_KEY, JSON.stringify(id));

/** The profile the last boot came up with. */
let booted: Profile;

/** Draw the page as it comes up after a start or a reload. */
async function boot() {
  cleanup();
  booted = await applyActiveSkin(
    app.distribution as unknown as Profile,
    storage.get(ACTIVE_SKIN_KEY),
    storage.get(SHOW_ALL_KEY),
  );
  render(
    <MemoryRouter>
      <SkinsSettings />
      <SkinTrialBar />
    </MemoryRouter>,
  );
  if (installsAllowed())
    for (const skin of [
      ...Object.values(plugin.skins),
      ...Object.values(plugin.bundled),
    ])
      await screen.findByText(skin.name as string);
}

/** Quit and start again: the trial id is only in the old process. */
async function restart() {
  plugin.trial = null;
  await boot();
}

const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const bar = () => screen.queryByRole("region", { name: "Skin on trial" });
const row = (name: string) => screen.getByText(name).closest("li");

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  plugin.trial = null;
  plugin.skins = {
    "skin-a": {
      version: 1,
      name: "Core Prime",
      author: "someone",
      description: "A dark red console.",
      lobby: {},
    },
  };
  plugin.bundled = {};
  app.source = "default";
  app.distribution = {};
  app.release.mockResolvedValue({ tag: "v1", name: "", body: "", assets: [] });
});

afterEach(() => {
  cleanup();
  installSettingsStorage(null);
  vi.clearAllMocks();
});

describe("the Skins section", () => {
  it("lists standard Coilbox and each installed skin with its details", async () => {
    await boot();
    expect(row("Standard Coilbox")?.textContent).toContain("In use");
    const text = row("Core Prime")?.textContent;
    expect(text).toContain("By someone");
    expect(text).toContain("A dark red console.");
    expect(text).toContain("lobby");
    expect(bar()).toBeNull();
  });

  it("names the distribution's own look by its title", async () => {
    app.source = "file";
    app.distribution = { title: "Ironhold" };
    await boot();
    expect(row("Ironhold")?.textContent).toContain("In use");
    expect(
      screen.getByRole("button", { name: "Try Standard Coilbox" }),
    ).toBeTruthy();
  });

  it("says why the picked skin was not applied", async () => {
    keep("gone");
    await boot();
    expect(screen.getByRole("alert").textContent).toContain(
      "The skin gone is not installed",
    );
  });

  it("gives a skin that fails the checks no Try button", async () => {
    plugin.skins["skin-a"].background = "url(https://example.com/a.png)";
    await boot();
    expect(screen.queryByRole("button", { name: "Try Core Prime" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Remove Core Prime" }),
    ).toBeTruthy();
  });
});

describe("the trial", () => {
  it("starts on picking, without saving the choice", async () => {
    await boot();
    click("Try Core Prime");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    expect(plugin.trial).toBe("skin-a");
    expect(kept()).toBeNull();

    await boot();
    expect(bar()?.textContent).toContain("Trying Core Prime");
    expect(row("Core Prime")?.textContent).toContain("On trial");
  });

  it("saves the choice on Keep and clears the trial", async () => {
    plugin.trial = "skin-a";
    await boot();
    click("Keep");
    await waitFor(() => expect(bar()).toBeNull());
    expect(kept()).toBe("skin-a");
    expect(plugin.trial).toBeNull();
    expect(row("Core Prime")?.textContent).toContain("In use");

    await restart();
    expect(getActiveSkin().id).toBe("skin-a");
  });

  it("returns to the kept choice on Go back", async () => {
    keep("standard");
    plugin.trial = "skin-a";
    await boot();
    click("Go back");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    expect(plugin.trial).toBeNull();
    expect(kept()).toBe("standard");
  });

  it("is gone after a restart", async () => {
    await boot();
    click("Try Core Prime");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    await boot();
    await restart();
    expect(bar()).toBeNull();
    expect(getActiveSkin().id).toBeNull();
    expect(row("Standard Coilbox")?.textContent).toContain("In use");
  });

  it("can try the distribution's own look over a kept skin", async () => {
    app.source = "file";
    app.distribution = { title: "Ironhold" };
    keep("skin-a");
    await boot();
    click("Try Ironhold");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    await boot();
    expect(bar()?.textContent).toContain("Trying Ironhold");
    click("Keep");
    await waitFor(() => expect(kept()).toBe("distribution"));
  });

  it("offers no Keep for a skin that could not be applied", async () => {
    plugin.trial = "gone";
    await boot();
    expect(bar()?.textContent).toContain("This skin could not be used");
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
  });
});

describe("removing a skin", () => {
  const remove = async () => {
    click("Remove Core Prime");
    click("Remove skin");
    await waitFor(() => expect(plugin.skins["skin-a"]).toBeUndefined());
  };

  it("returns to standard Coilbox when it was the kept one", async () => {
    keep("skin-a");
    await boot();
    await remove();
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    expect(kept()).toBe("standard");
  });

  it("returns to the distribution's own look on a distribution", async () => {
    app.source = "file";
    keep("skin-a");
    await boot();
    await remove();
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    // The last skin on a distribution takes the section with it, so nothing is
    // left picked.
    expect(kept()).toBeNull();
  });

  it("ends the trial when it was only on trial", async () => {
    plugin.trial = "skin-a";
    await boot();
    await remove();
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    expect(plugin.trial).toBeNull();
    expect(kept()).toBeNull();
  });

  it("does not reload for a skin that is not on screen", async () => {
    await boot();
    await remove();
    await waitFor(() => expect(screen.queryByText("Core Prime")).toBeNull());
    expect(app.reload).not.toHaveBeenCalled();
  });
});

describe("adding a skin", () => {
  const stage = (json: Record<string, unknown>) => {
    app.open.mockResolvedValue("/downloads/skin.zip");
    app.stage.mockResolvedValue({ token: "t1", skipped: 0, ...files(json) });
  };

  it("installs the zip the player picks", async () => {
    stage({ version: 1, name: "Second" });
    plugin.commit.mockImplementation(async () => {
      plugin.skins["skin-b"] = { version: 1, name: "Second" };
      return { id: "skin-b" };
    });
    await boot();
    click("Add a skin");
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    expect(app.stage).toHaveBeenCalledWith({ path: "/downloads/skin.zip" });
    await screen.findByRole("button", { name: "Try Second" });
  });

  it("installs nothing when the skin is refused", async () => {
    stage({
      version: 1,
      name: "Bad",
      background: "url(https://example.com/a.png)",
    });
    plugin.discard.mockResolvedValue({});
    await boot();
    click("Add a skin");
    await screen.findByText("Coilbox will not install this skin");
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    click("Cancel");
    await waitFor(() =>
      expect(plugin.discard).toHaveBeenCalledWith({ token: "t1" }),
    );
    expect(plugin.commit).not.toHaveBeenCalled();
  });

  it("says why a file could not be unpacked", async () => {
    app.open.mockResolvedValue("/downloads/skin.zip");
    app.stage.mockRejectedValue(new Error("no skin.json"));
    await boot();
    click("Add a skin");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "no skin.json",
    );
  });
});

describe("adding a skin from GitHub", () => {
  const fromGithub = (checked: boolean) =>
    app.github.mockResolvedValue({
      staged: {
        token: "t2",
        skipped: 0,
        ...files({ version: 1, name: "Third" }),
      },
      source: { type: "github", repo: "a/b", tag: "v1" },
      checked,
    });
  const add = async () => {
    await boot();
    fireEvent.change(screen.getByRole("textbox", { name: "GitHub repo" }), {
      target: { value: "a/b" },
    });
    click("Add from GitHub");
  };

  it("fetches nothing until the button is pressed", async () => {
    await boot();
    fireEvent.change(screen.getByRole("textbox", { name: "GitHub repo" }), {
      target: { value: "a/b" },
    });
    expect(app.github).not.toHaveBeenCalled();
  });

  it("records the repo and tag it installed from", async () => {
    fromGithub(true);
    plugin.commit.mockResolvedValue({ id: "skin-c" });
    await add();
    await screen.findByText("github.com/a/b, release v1");
    expect(screen.queryByText(/was not checked/)).toBeNull();
    click("Install");
    await waitFor(() =>
      expect(plugin.commit).toHaveBeenCalledWith(
        expect.objectContaining({
          token: "t2",
          source: { type: "github", repo: "a/b", tag: "v1" },
        }),
      ),
    );
    expect(app.github).toHaveBeenCalledWith("a/b");
  });

  it("says when the download was not checked", async () => {
    fromGithub(false);
    await add();
    expect(await screen.findByText(/was not checked/)).toBeTruthy();
  });

  it("says why the repo was refused", async () => {
    app.github.mockRejectedValue(new Error("no file named skin.zip"));
    await add();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "no file named skin.zip",
    );
  });

  it("says to get a removed one from its repo again", async () => {
    plugin.skins["skin-a"].fromGithub = true;
    await boot();
    click("Remove Core Prime");
    expect(screen.getByText(/from its GitHub repo again/)).toBeTruthy();
  });
});

describe("updating a skin from GitHub", () => {
  beforeEach(() => {
    plugin.skins["skin-a"].fromGithub = true;
    app.release.mockResolvedValue({
      tag: "v2",
      name: "",
      body: "",
      assets: [],
    });
  });

  it("offers a newer release, marking a panel the player has not agreed to", async () => {
    app.github.mockResolvedValue({
      staged: {
        token: "t2",
        json: JSON.stringify({
          version: 1,
          name: "Core Prime",
          welcome: { panel: "panels/title.html" },
        }),
        files: ["skin.json", "panels/title.html"],
        texts: {},
        skipped: 0,
      },
      source: { type: "github", repo: "a/b", tag: "v2" },
      checked: true,
    });
    plugin.update.mockResolvedValue({ id: "skin-b", name: "Core Prime" });
    await boot();
    await waitFor(() =>
      expect(row("Core Prime")?.textContent).toContain("Version v2 is out."),
    );

    click("Update Core Prime");
    await screen.findByText("Update skin");
    expect(screen.getByText("Runs scripts in panels").textContent).toContain(
      "New",
    );
    click("Update");
    await waitFor(() =>
      expect(plugin.update).toHaveBeenCalledWith({
        token: "t2",
        id: "skin-a",
        agreed: { css: false, panel: true, sound: true },
        source: { type: "github", repo: "a/b", tag: "v2" },
        trial: false,
      }),
    );
    expect(plugin.commit).not.toHaveBeenCalled();
  });

  it("has an auto-update switch, off until turned on", async () => {
    await boot();
    const autoUpdate = screen.getByRole("switch", {
      name: "Auto-update Core Prime",
    });
    expect(autoUpdate.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(autoUpdate);
    await waitFor(() => expect(plugin.skins["skin-a"].autoUpdate).toBe(true));
  });

  it("offers nothing for a skin from a zip", async () => {
    plugin.skins["skin-a"].fromGithub = false;
    await boot();
    expect(app.release).not.toHaveBeenCalled();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("a skin from a folder", () => {
  const FOLDER = "/home/author/my-skin";
  const addFolder = () => {
    plugin.skins["skin-f"] = { version: 1, name: "Draft", folder: FOLDER };
  };

  it("is read from the folder the player picks, with no copy", async () => {
    app.open.mockResolvedValue(FOLDER);
    app.stageFolder.mockResolvedValue({
      token: "t3",
      skipped: 0,
      ...files({ version: 1, name: "Draft" }),
    });
    plugin.commit.mockImplementation(async () => {
      addFolder();
      return { id: "skin-f" };
    });
    await boot();
    click("Add from a folder");
    await screen.findByText(FOLDER);
    expect(app.open).toHaveBeenCalledWith(
      expect.objectContaining({ directory: true }),
    );
    expect(app.stageFolder).toHaveBeenCalledWith({ path: FOLDER });
    click("Install");
    await screen.findByRole("button", { name: "Try Draft" });
    expect(plugin.commit).toHaveBeenCalledWith(
      expect.objectContaining({ token: "t3", source: undefined }),
    );
    expect(app.stage).not.toHaveBeenCalled();
  });

  it("says why a folder without skin.json was refused", async () => {
    app.open.mockResolvedValue(FOLDER);
    app.stageFolder.mockRejectedValue(
      new Error(`The folder ${FOLDER} has no skin.json.`),
    );
    await boot();
    click("Add from a folder");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "has no skin.json",
    );
  });

  it("has a Reload button that reloads the page", async () => {
    addFolder();
    await boot();
    expect(row("Draft")?.textContent).toContain(FOLDER);
    expect(
      screen.queryByRole("button", { name: "Reload Core Prime" }),
    ).toBeNull();
    click("Reload Draft");
    expect(app.reload).toHaveBeenCalled();
  });

  it("is refused on the next load after an edit adds a remote address", async () => {
    addFolder();
    keep("skin-f");
    await boot();
    expect(getActiveSkin().problem).toBeNull();

    plugin.skins["skin-f"].background = "url(https://example.com/a.png)";
    await boot();
    expect(getActiveSkin().problem).toContain("skin.json");
    const text = row("Draft")?.textContent;
    expect(text).toContain("skin.json:");
    expect(text).toContain("https://example.com/a.png");
    expect(screen.queryByRole("button", { name: "Try Draft" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reload Draft" })).toBeTruthy();
  });

  it("says when its folder is gone and offers Remove", async () => {
    addFolder();
    plugin.skins["skin-f"].gone = true;
    await boot();
    expect(row("Draft")?.textContent).toContain(
      `The folder ${FOLDER} is gone.`,
    );
    click("Remove Draft");
    expect(screen.getByText(/leaves the files there/)).toBeTruthy();
    click("Remove skin");
    await waitFor(() => expect(plugin.skins["skin-f"]).toBeUndefined());
  });
});

/** A distribution bundling `ids`, each skin named after its folder. */
function distribution(ids: string[], profile: Record<string, unknown> = {}) {
  app.source = "file";
  app.distribution = { title: "Ironhold", ...profile };
  plugin.skins = {};
  plugin.bundled = Object.fromEntries(
    ids.map((id) => [id, { version: 1, name: `The ${id} look` }]),
  );
}

describe("bundled skins", () => {
  it("applies the profile's default to a player who has picked nothing", async () => {
    distribution(["ember", "frost"], { skin: "ember" });
    await boot();
    expect(getActiveSkin()).toMatchObject({ id: "ember", from: "default" });
    expect(row("The ember look")?.textContent).toContain("In use");
    expect(bar()).toBeNull();
    expect(kept()).toBeNull();
  });

  it("has no Remove", async () => {
    distribution(["ember", "frost"]);
    await boot();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("leaves a player's own choice alone", async () => {
    distribution(["ember", "frost"], { skin: "ember" });
    keep("frost");
    await boot();
    expect(getActiveSkin().id).toBe("frost");
    click("Try The ember look");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    // The default is what nothing picked means, but a kept choice stands over it.
    expect(plugin.trial).toBe("ember");
  });

  it("can try the distribution's own look over the default", async () => {
    distribution(["ember", "frost"], { skin: "ember" });
    await boot();
    click("Try Ironhold");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    await boot();
    click("Keep");
    await waitFor(() => expect(kept()).toBe("distribution"));
    await restart();
    expect(getActiveSkin().picked).toBeNull();
  });

  it("goes back to the default when the kept skin is removed", async () => {
    distribution(["ember", "frost"], { skin: "ember" });
    plugin.skins = { "skin-a": { version: 1, name: "Core Prime" } };
    keep("skin-a");
    await boot();
    click("Remove Core Prime");
    click("Remove skin");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    expect(kept()).toBeNull();
  });

  it("keeps the distribution's own look when the default is missing", async () => {
    distribution(["ember", "frost"], { skin: "embr" });
    await boot();
    expect(getActiveSkin()).toMatchObject({
      id: null,
      picked: null,
      problem: null,
    });
    expect(row("Ironhold")?.textContent).toContain("In use");
  });

  it("keeps the distribution's own look when the default fails its checks", async () => {
    distribution(["ember", "frost"], { skin: "ember" });
    plugin.bundled.ember.background = "url(https://example.com/a.png)";
    await boot();
    expect(getActiveSkin().picked).toBeNull();
    expect(row("The ember look")?.textContent).toContain("skin.json:");
    expect(
      screen.queryByRole("button", { name: "Try The ember look" }),
    ).toBeNull();
  });
});

describe("a locked picker", () => {
  it("applies the default over a kept choice and a trial", async () => {
    distribution(["ember", "frost"], { skin: "ember", skinPicker: false });
    keep("frost");
    plugin.trial = "frost";
    await boot();
    expect(getActiveSkin()).toMatchObject({ id: "ember", from: "default" });
    expect(bar()).toBeNull();
  });

  it("allows no installs and draws no section", async () => {
    distribution(["ember", "frost"], { skinPicker: false });
    await boot();
    expect(installsAllowed()).toBe(false);
    expect(screen.queryByRole("button")).toBeNull();
    expect(sectionShown()).toBe(false);
  });
});

function sectionShown() {
  const useVisible = skinsPlugin.settings?.[0].useVisible;
  if (!useVisible) throw new Error("the section has no gate");
  return renderHook(useVisible).result.current;
}

describe("whether a distribution shows the section", () => {
  it("does not with nothing to choose", async () => {
    distribution(["ember"], { skin: "ember" });
    await boot();
    expect(sectionShown()).toBe(false);
  });

  it("does once the player has a skin of their own", async () => {
    distribution([]);
    plugin.skins = { "skin-a": { version: 1, name: "Core Prime" } };
    await boot();
    expect(sectionShown()).toBe(true);
  });

  it("does with two bundled skins", async () => {
    distribution(["ember", "frost"]);
    await boot();
    expect(sectionShown()).toBe(true);
  });

  it("does when the picked skin could not be used", async () => {
    distribution([]);
    keep("gone");
    await boot();
    expect(sectionShown()).toBe(true);
  });

  it("always does on an ordinary install", async () => {
    plugin.skins = {};
    await boot();
    expect(sectionShown()).toBe(true);
  });
});

describe("Show all of Coilbox", () => {
  const NARROWING = {
    hide: ["library.games"],
    hideSettings: ["uberstress"],
    gameFilter: { names: ["Splinter Faction"] },
    lobby: { presets: ["official"], channels: ["main"] },
  };
  const FIELDS: [string, (profile: Profile) => unknown][] = [
    ["hide", (p) => p.hide],
    ["hideSettings", (p) => p.hideSettings],
    ["gameFilter", (p) => p.gameFilter],
    ["lobby.presets", (p) => p.lobby?.presets],
  ];
  const toggle = () =>
    screen.queryByRole("switch", { name: "Show all of Coilbox" });
  const flip = async () => {
    const control = toggle();
    if (!control) throw new Error("no switch");
    app.reload.mockClear();
    fireEvent.click(control);
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    await boot();
  };

  it("is off until the player turns it on", async () => {
    distribution(["ember", "frost"], NARROWING);
    await boot();
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  });

  it.each(FIELDS)("lifts %s on and puts it back off", async (_, field) => {
    distribution(["ember", "frost"], NARROWING);
    await boot();
    const narrowed = field(booted);
    expect(narrowed).toBeDefined();

    await flip();
    expect(field(booted)).toBeUndefined();
    expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    expect(booted.lobby?.channels).toEqual(["main"]);

    await flip();
    expect(field(booted)).toEqual(narrowed);
  });

  it("is offered for a profile that sets only one of the four", async () => {
    distribution(["ember", "frost"], { gameFilter: NARROWING.gameFilter });
    await boot();
    expect(toggle()).toBeTruthy();
  });

  it("keeps the active skin's own hide and hideSettings", async () => {
    distribution(["ember", "frost"], { ...NARROWING, skin: "ember" });
    plugin.bundled.ember.hide = ["conquest.list"];
    plugin.bundled.ember.hideSettings = ["sound"];
    await boot();
    await flip();
    expect(booted.hide).toEqual(["conquest.list"]);
    expect(booted.hideSettings).toEqual(["sound"]);
  });

  it("is not offered by a profile that sets none of the four", async () => {
    distribution(["ember", "frost"]);
    await boot();
    expect(toggle()).toBeNull();
  });

  it("is not offered on an ordinary install", async () => {
    await boot();
    expect(toggle()).toBeNull();
  });

  it("is not offered or applied when the profile locks the picker", async () => {
    distribution(["ember", "frost"], { ...NARROWING, skinPicker: false });
    storage.set(SHOW_ALL_KEY, "true");
    await boot();
    expect(toggle()).toBeNull();
    expect(booted.gameFilter).toEqual(NARROWING.gameFilter);
    expect(booted.hide).toEqual(NARROWING.hide);
  });

  it("is not applied once the distribution has nothing to choose", async () => {
    distribution(["ember"], NARROWING);
    storage.set(SHOW_ALL_KEY, "true");
    await boot();
    expect(sectionShown()).toBe(false);
    expect(booted.gameFilter).toEqual(NARROWING.gameFilter);
  });

  it("goes off when removing the last skin takes the section away", async () => {
    distribution([], NARROWING);
    plugin.skins = { "skin-a": { version: 1, name: "Core Prime" } };
    storage.set(SHOW_ALL_KEY, "true");
    await boot();
    expect(booted.gameFilter).toBeUndefined();

    click("Remove Core Prime");
    click("Remove skin");
    await waitFor(() => expect(app.reload).toHaveBeenCalled());
    expect(storage.get(SHOW_ALL_KEY)).toBe("false");
  });
});
