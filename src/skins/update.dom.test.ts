// @vitest-environment happy-dom
/**
 * Updates of skins from GitHub (issue #5803). GitHub, the download and the
 * skins plugin are faked. The plugin's own tests cover what `skin_update` and
 * `skin_settle` do to the skins folder, so these check what is asked of them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";
import type { Profile } from "../profile/profile";
import type { SkinEntry, StagedSkin } from "./bindings";

const h = vi.hoisted(() => ({
  release: vi.fn(),
  github: vi.fn(),
  update: vi.fn(),
  discard: vi.fn(),
  settle: vi.fn(),
  reload: vi.fn(),
  trial: null as string | null,
}));

vi.mock("../game-updates/bindings", () => ({
  dlGithubLatestRelease: h.release,
}));
vi.mock("./github", () => ({ stageGithubSkin: h.github }));
vi.mock("../profile/authoring", () => ({ reloadProfile: h.reload }));
vi.mock("./bindings", () => ({
  skinList: async () => ({ items: [], bundled: [] }),
  skinUpdate: h.update,
  skinDiscard: h.discard,
  skinSettle: h.settle,
  skinTrialSet: async ({ id }: { id: string | null }) => {
    h.trial = id;
    return {};
  },
  skinTrialGet: async () => ({ id: h.trial }),
  skinRead: async () => ({
    json: JSON.stringify({ version: 1, name: "Core Prime" }),
    files: ["skin.json"],
    texts: {},
  }),
}));

const { ACTIVE_SKIN_KEY, applyActiveSkin, getActiveSkin } = await import(
  "./activeSkin"
);
const { endTrial, keepTrial } = await import("./choice");
const {
  applySkinUpdate,
  autoUpdateSkins,
  checkSkinUpdates,
  resetSkinUpdates,
  stageSkinUpdate,
  updateTag,
} = await import("./update");

let storage = memorySettingsStorage();
const kept = () => JSON.parse(storage.get(ACTIVE_SKIN_KEY) ?? "null");
const keep = (id: string) => storage.set(ACTIVE_SKIN_KEY, JSON.stringify(id));
const boot = () => applyActiveSkin({} as Profile, storage.get(ACTIVE_SKIN_KEY));

/** The skin `old` from the repo `a/b` at `v1`, which agreed to CSS only. */
const entry = (over: Partial<SkinEntry> = {}): SkinEntry => ({
  id: "old",
  name: "Core Prime",
  source: { type: "github", repo: "a/b", tag: "v1" },
  sha256: "x",
  agreed: { css: true, panel: false, sound: false, atMs: 1 },
  autoUpdate: false,
  ...over,
});

/** A staged release `tag` with CSS, and a panel when asked. */
function release(tag: string, panel = false) {
  const json: Record<string, unknown> = {
    version: 1,
    name: "Core Prime",
    css: "skin.css",
  };
  const files = ["skin.json", "skin.css"];
  if (panel) {
    json.welcome = { panel: "panels/title.html" };
    files.push("panels/title.html");
  }
  const staged: StagedSkin = {
    token: `token-${tag}`,
    json: JSON.stringify(json),
    files,
    texts: { "skin.css": "body { color: red; }" },
    skipped: 0,
  };
  return {
    staged,
    source: { type: "github" as const, repo: "a/b", tag },
    checked: true,
  };
}

const SOURCE = release("v2").source;

beforeEach(() => {
  vi.resetAllMocks();
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  resetSkinUpdates();
  h.trial = null;
  h.release.mockResolvedValue({ tag: "v2", name: "", body: "", assets: [] });
  h.github.mockResolvedValue(release("v2"));
  h.update.mockImplementation(
    async ({ trial }: { trial: boolean }): Promise<SkinEntry> =>
      entry({
        id: "new",
        source: SOURCE,
        ...(trial ? { replaces: "old" } : {}),
      }),
  );
  h.discard.mockResolvedValue({});
  h.settle.mockResolvedValue({});
});

describe("checking for an update", () => {
  it("finds a newer tag", async () => {
    await checkSkinUpdates([entry()]);
    expect(h.release).toHaveBeenCalledWith({ repo: "a/b" });
    expect(updateTag("old")).toBe("v2");
  });

  it("finds nothing at the same tag", async () => {
    h.release.mockResolvedValue({ tag: "v1", name: "", body: "", assets: [] });
    await checkSkinUpdates([entry()]);
    expect(updateTag("old")).toBeNull();
  });

  it("asks only about skins from GitHub that are not on trial", async () => {
    await checkSkinUpdates([
      entry({ id: "zip", source: { type: "file" } }),
      entry({ id: "folder", source: { type: "folder", path: "/a" } }),
      entry({ id: "waiting", replaces: "old" }),
    ]);
    expect(h.release).not.toHaveBeenCalled();
  });

  it("keeps what it knew when GitHub does not answer", async () => {
    await checkSkinUpdates([entry()]);
    h.release.mockRejectedValue(new Error("rate limited"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await checkSkinUpdates([entry()]);
    expect(updateTag("old")).toBe("v2");
  });
});

describe("staging an update", () => {
  it("asks nothing when the new version adds nothing", async () => {
    const staged = await stageSkinUpdate(entry());
    expect(h.github).toHaveBeenCalledWith("a/b");
    expect(staged.ask).toBe(false);
  });

  it("asks again when the new version adds a panel", async () => {
    h.github.mockResolvedValue(release("v2", true));
    expect((await stageSkinUpdate(entry())).ask).toBe(true);
    // Agreed to before, it is not new.
    const agreed = { css: true, panel: true, sound: true, atMs: 1 };
    expect((await stageSkinUpdate(entry({ agreed }))).ask).toBe(false);
  });
});

describe("updating", () => {
  it("installs an update of a skin that is not kept in place", async () => {
    await applySkinUpdate(entry(), "token-v2", null, SOURCE);
    expect(h.update).toHaveBeenCalledWith({
      token: "token-v2",
      id: "old",
      agreed: null,
      source: SOURCE,
      trial: false,
    });
    expect(h.trial).toBeNull();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("puts an update of the kept skin on trial, and Keep keeps it", async () => {
    keep("old");
    await boot();
    await applySkinUpdate(entry(), "token-v2", null, SOURCE);
    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({ trial: true }),
    );
    expect(h.trial).toBe("new");
    expect(h.reload).toHaveBeenCalledOnce();

    // The page comes back on the new version, with the old one still kept.
    await boot();
    expect(getActiveSkin()).toMatchObject({ id: "new", from: "trial" });
    expect(kept()).toBe("old");
    expect(h.settle).toHaveBeenLastCalledWith({ kept: "old" });

    await keepTrial();
    expect(kept()).toBe("new");
    expect(h.trial).toBeNull();
    expect(h.settle).toHaveBeenLastCalledWith({ kept: "new" });
  });

  it.each([
    ["Go back", endTrial],
    [
      "a restart",
      async () => {
        h.trial = null;
      },
    ],
  ])("returns to the old version after %s", async (_, leave) => {
    keep("old");
    await applySkinUpdate(entry(), "token-v2", null, SOURCE);
    await leave();
    await boot();
    expect(h.trial).toBeNull();
    expect(getActiveSkin()).toMatchObject({ id: "old", from: "setting" });
    // The plugin deletes the new version and declines its tag.
    expect(h.settle).toHaveBeenLastCalledWith({ kept: "old" });
  });
});

describe("auto-update", () => {
  const found = async (over: Partial<SkinEntry>) => {
    const skin = entry({ autoUpdate: true, ...over });
    await checkSkinUpdates([skin]);
    await autoUpdateSkins([skin]);
  };

  it("applies a plain update", async () => {
    await found({});
    expect(h.update).toHaveBeenCalledWith({
      token: "token-v2",
      id: "old",
      agreed: null,
      source: SOURCE,
      trial: false,
    });
    expect(updateTag("old")).toBeNull();
  });

  it("holds back an update that needs agreement", async () => {
    h.github.mockResolvedValue(release("v2", true));
    await found({});
    expect(h.update).not.toHaveBeenCalled();
    expect(h.discard).toHaveBeenCalledWith({ token: "token-v2" });
    // The row still offers it.
    expect(updateTag("old")).toBe("v2");
  });

  it("does not take again a tag whose trial was not kept", async () => {
    await found({ declined: ["v2"] });
    expect(h.github).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
    expect(updateTag("old")).toBe("v2");
  });

  it("does nothing while the switch is off", async () => {
    await found({ autoUpdate: false });
    expect(h.github).not.toHaveBeenCalled();
  });

  it("puts an update of the kept skin on trial", async () => {
    keep("old");
    await found({});
    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({ trial: true }),
    );
    expect(h.trial).toBe("new");
    expect(h.reload).toHaveBeenCalledOnce();
  });
});
