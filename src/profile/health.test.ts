import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";
import type { Campaign } from "../campaign/model";
import type { BundleReport } from "../content/bindings";
import type { Scenario } from "../scenario/model";
import {
  type BundledSkinsHealth,
  checkBundledSkins,
  deriveHealthChecks,
  type HealthInputs,
} from "./health";

function base(): HealthInputs {
  return {
    portableRoot: "/pkg/.coilbox",
    profileSource: "file",
    profileError: null,
    profileErrorSnippet: null,
    gameFilter: undefined,
    roots: [{ path: "/pkg/game", portable: true, engineCount: 1 }],
    // The name unitsync reports, which is what a `gameFilter` matches. Not the
    // archive file name: they are different strings (issue #959).
    installedGames: ["Splinter Faction 1.3"],
    writeRootPath: "/pkg/game",
    campaignFailures: [],
    scenarioFailures: [],
    writable: { writeRoot: { writable: true }, dataDir: { writable: true } },
    hide: [],
    hideableNavIds: ["library.games", "library.rapid"],
    hideSettings: [],
    settingsIds: ["content-folders", "engines", "uberstress"],
    appIcon: null,
    linkIcons: [],
    validIconNames: ["discord", "globe", "docs"],
    home: null,
    start: { status: "none" },
    onlyOwnMaps: { status: "none" },
    bundle: null,
    bundledSkins: { count: 0, failures: [], named: undefined, ids: [] },
    startMissing: null,
    languagePacks: { loaded: [], failures: [], defaultKnown: false },
  };
}

/** A bundle with one game, one map and an engine for this machine. */
function bundle(over: Partial<BundleReport> = {}): BundleReport {
  return {
    path: "/pkg/.coilbox/content",
    games: 1,
    maps: 1,
    packages: 0,
    engines: [
      {
        platform: "macos_arm64",
        version: "2025.06.12",
        path: "engine/macos_arm64/2025.06.12",
        bytes: 149066152,
        forThisPlatform: true,
        installed: true,
      },
    ],
    problems: [],
    ...over,
  };
}

const SCENARIO_START = {
  status: "scenario",
  scenario: {
    id: "s1",
    name: "First Steps",
    setup: { gameName: "Splinter Faction 1.3", mapName: "Duck" },
  } as Scenario,
} as const;

function maybeById(inputs: HealthInputs, id: string) {
  return deriveHealthChecks(inputs).find((x) => x.id === id);
}

function byId(inputs: HealthInputs, id: string) {
  const c = deriveHealthChecks(inputs).find((x) => x.id === id);
  if (!c) throw new Error(`no check ${id}`);
  return c;
}

describe("deriveHealthChecks", () => {
  it("reports portable mode active with the path in the label", () => {
    expect(byId(base(), "portable").status).toBe("ok");
    expect(byId(base(), "portable").label).toContain("/pkg/.coilbox");
  });

  it("flags a profile parse error", () => {
    const c = byId(
      { ...base(), profileError: "Unexpected token }" },
      "profile",
    );
    expect(c.status).toBe("error");
    expect(c.hint).toContain("Unexpected token");
  });

  it("surfaces the parse-error source excerpt as monospace detail", () => {
    const c = byId(
      {
        ...base(),
        profileError: "Line 13, column 3: ...",
        profileErrorSnippet: '13 |   "links": [\n     ^',
      },
      "profile",
    );
    expect(c.detail).toContain("links");
    expect(c.detail).toContain("^");
  });

  it("warns when the game filter matches zero installed games", () => {
    const c = byId({ ...base(), gameFilter: { regex: "^Nope" } }, "gameFilter");
    expect(c.status).toBe("warn");
    expect(c.label).toContain("0");
    // the hint names the filter and lists the installed games to match against.
    expect(c.hint).toContain("^Nope");
    expect(c.hint).toContain("Splinter Faction 1.3");
  });

  it("matches a filter against the name unitsync reports", () => {
    const c = byId(
      { ...base(), gameFilter: { names: ["Splinter Faction 1.3"] } },
      "gameFilter",
    );
    expect(c.status).toBe("ok");
    expect(c.label).toContain("1 installed game");
  });

  it("errors on an invalid game filter regex", () => {
    const c = byId({ ...base(), gameFilter: { regex: "(" } }, "gameFilter");
    expect(c.status).toBe("error");
    expect(c.hint).toContain("regex");
  });

  it("warns when portable but no root is portable", () => {
    const c = byId(
      { ...base(), roots: [{ path: "/x", portable: false, engineCount: 1 }] },
      "roots",
    );
    expect(c.status).toBe("warn");
  });

  it("warns when the write root is outside the package", () => {
    const c = byId(
      { ...base(), writeRootPath: "/home/user/.spring" },
      "writeRoot",
    );
    expect(c.status).toBe("warn");
  });

  it("does not treat a sibling folder sharing a name prefix as inside the package", () => {
    const c = byId(
      { ...base(), writeRootPath: "/pkg-backup/downloads" },
      "writeRoot",
    );
    expect(c.status).toBe("warn");
  });

  it("errors when a folder is read-only", () => {
    const c = byId(
      {
        ...base(),
        writable: {
          writeRoot: { writable: false, error: "denied" },
          dataDir: { writable: true },
        },
      },
      "writable",
    );
    expect(c.status).toBe("error");
    expect(c.hint).toContain("read-only");
  });

  it("errors when the folder games or maps go to is read-only", () => {
    for (const own of ["gamesRoot", "mapsRoot"] as const) {
      const c = byId(
        {
          ...base(),
          writable: {
            writeRoot: { writable: true },
            [own]: { writable: false, error: "denied" },
            dataDir: { writable: true },
          },
        },
        "writable",
      );
      expect(c.status).toBe("error");
    }
  });

  it("warns when a campaign failed to load, naming it and the error", () => {
    const c = byId(
      {
        ...base(),
        campaignFailures: [
          {
            source: "bundled",
            name: "First Contact",
            error: "Line 3, column 5: bad",
          },
          {
            source: "local",
            name: "(unnamed)",
            error: "does not match the campaign schema",
          },
        ],
      },
      "campaigns",
    );
    expect(c.status).toBe("warn");
    expect(c.label).toContain("2");
    expect(c.detail).toContain("First Contact [bundled]");
    expect(c.detail).toContain("does not match the campaign schema");
  });

  it("warns when a scenario failed to load, naming it and the error", () => {
    const c = byId(
      {
        ...base(),
        scenarioFailures: [
          {
            source: "bundled",
            name: "Ambush",
            error: "That scenario was made by a newer version of coilbox.",
          },
        ],
      },
      "scenarios",
    );
    expect(c.status).toBe("warn");
    expect(c.label).toContain("1 scenario failed");
    expect(c.hint).toContain(".coilbox/scenarios/");
    expect(c.detail).toContain("Ambush [bundled]");
    expect(c.detail).toContain("newer version of coilbox");
  });

  it("says scenarios loaded, and does so separately from campaigns", () => {
    const checks = deriveHealthChecks({
      ...base(),
      campaignFailures: [
        { source: "bundled", name: "First Contact", error: "bad" },
      ],
    });
    expect(checks.find((c) => c.id === "campaigns")?.status).toBe("warn");
    const scenarios = checks.find((c) => c.id === "scenarios");
    expect(scenarios?.status).toBe("ok");
    expect(scenarios?.label).toBe("All scenarios loaded");
  });

  it("warns when the package has no engine or no games", () => {
    const c = byId(
      {
        ...base(),
        roots: [{ path: "/pkg/game", portable: true, engineCount: 0 }],
      },
      "content",
    );
    expect(c.status).toBe("warn");
  });

  describe("before a scan has answered", () => {
    it("does not call an unscanned package one with no games", () => {
      const c = byId({ ...base(), installedGames: null }, "content");
      expect(c.status).toBe("unknown");
      expect(c.label).toContain("not scanned");
    });

    it("still names the engine problem first, because it is the reason", () => {
      const c = byId(
        {
          ...base(),
          installedGames: null,
          roots: [{ path: "/pkg/game", portable: true, engineCount: 0 }],
        },
        "content",
      );
      expect(c.status).toBe("warn");
      expect(c.label).toBe("No engine found");
    });

    it("does not tell an author their filter matches nothing", () => {
      const c = byId(
        {
          ...base(),
          installedGames: null,
          gameFilter: { names: ["Splinter Faction 1.3"] },
        },
        "gameFilter",
      );
      expect(c.status).toBe("unknown");
      expect(c.label).not.toContain("0");
    });
  });

  describe("when the scan failed", () => {
    const failed = {
      ...base(),
      installedGames: null,
      scanError: "no space left on device",
    };

    it("says the games scan failed and why, not that it has not run", () => {
      const c = byId(failed, "content");
      expect(c.status).toBe("unknown");
      expect(c.label).not.toContain("not scanned yet");
      expect(c.label).not.toContain("No games");
      expect(c.hint).toContain("no space left on device");
      expect(c.hint).not.toContain("let the scan finish");
    });

    it("says why the filter was not checked, without claiming it matches nothing", () => {
      const c = byId(
        { ...failed, gameFilter: { names: ["Splinter Faction 1.3"] } },
        "gameFilter",
      );
      expect(c.status).toBe("unknown");
      expect(c.hint).toContain("no space left on device");
      expect(c.hint).not.toContain("let the scan finish");
    });
  });

  it("returns unknown for a check whose input is absent", () => {
    const c = byId({ ...base(), writeRootPath: undefined }, "writeRoot");
    expect(c.status).toBe("unknown");
  });

  describe("hide id no-op advisory", () => {
    it("warns and names a hide id that matches nothing", () => {
      const c = byId({ ...base(), hide: ["library.gmaes"] }, "hide");
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("hide id 'library.gmaes' matches nothing");
      // lists the ids the profile could actually hide.
      expect(c.hint).toContain("library.games");
    });

    it("does not warn when every hide id is hideable", () => {
      const c = byId({ ...base(), hide: ["library.games"] }, "hide");
      expect(c.status).toBe("ok");
    });

    it("accepts an id renamed since the profile was written", () => {
      // The whole point of the rename map: a shipped profile nobody here can
      // edit must not start reporting a working id as matching nothing.
      const c = byId({ ...base(), hide: ["content.games"] }, "hide");
      expect(c.status).toBe("ok");
      expect(c.hint).toContain("'content.games' is now 'library.games'");
    });

    it("adds no hide row when the profile hides nothing", () => {
      expect(maybeById(base(), "hide")).toBeUndefined();
    });
  });

  describe("hideSettings id no-op advisory", () => {
    it("warns and names a hideSettings id that matches no section", () => {
      const c = byId(
        { ...base(), hideSettings: ["uberstres"] },
        "hideSettings",
      );
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("hideSettings id 'uberstres' matches nothing");
    });

    it("does not warn for a real section id", () => {
      const c = byId(
        { ...base(), hideSettings: ["uberstress"] },
        "hideSettings",
      );
      expect(c.status).toBe("ok");
    });

    it("adds no hideSettings row when empty", () => {
      expect(maybeById(base(), "hideSettings")).toBeUndefined();
    });
  });

  describe("app icon", () => {
    it("names the icon that was applied", () => {
      const c = byId(
        { ...base(), appIcon: { path: "art/icon.png", error: "" } },
        "appIcon",
      );
      expect(c.status).toBe("ok");
      expect(c.label).toContain("art/icon.png");
    });

    it("warns with the reason an icon was not applied", () => {
      const c = byId(
        {
          ...base(),
          appIcon: {
            path: "art/icon.jpg",
            error: "art/icon.jpg is not a PNG file",
          },
        },
        "appIcon",
      );
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("art/icon.jpg is not a PNG file");
    });

    it("adds no app-icon row when the profile names no icon", () => {
      expect(maybeById(base(), "appIcon")).toBeUndefined();
    });
  });

  describe("link icon no-op advisory", () => {
    it("warns and names an unknown link icon", () => {
      const c = byId({ ...base(), linkIcons: ["discrod"] }, "linkIcons");
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("link icon 'discrod' is unknown");
    });

    it("does not warn for a curated icon (case-insensitively)", () => {
      const c = byId({ ...base(), linkIcons: ["Discord"] }, "linkIcons");
      expect(c.status).toBe("ok");
    });

    it("adds no link-icon row when no link sets an icon", () => {
      expect(maybeById(base(), "linkIcons")).toBeUndefined();
    });
  });

  describe("home page readout", () => {
    const home = (issues: string[] = []) => ({
      ...base(),
      home: { summary: 'Layout "stacked", 4 zone(s), pinned', issues },
    });

    it("adds no row for a profile with no home key", () => {
      // Nearly every distribution is this one, and a panel that starts talking
      // at them about a key they never wrote is worse than no panel.
      expect(maybeById(base(), "home")).toBeUndefined();
    });

    it("confirms a clean home with what it drew", () => {
      const c = byId(home(), "home");
      expect(c.status).toBe("ok");
      expect(c.label).toContain('Layout "stacked", 4 zone(s), pinned');
    });

    it("warns and lists every entry the resolver dropped", () => {
      const c = byId(
        home([
          'home: ignoring unknown zone "livestream"',
          "Could not read @.coilbox/news.html",
        ]),
        "home",
      );
      expect(c.status).toBe("warn");
      expect(c.label).toContain("2");
      expect(c.detail).toContain("livestream");
      expect(c.detail).toContain("@.coilbox/news.html");
    });

    it("still says what the page ended up as, because it drew one", () => {
      const c = byId(
        home(['home: ignoring unknown zone "livestream"']),
        "home",
      );
      expect(c.hint).toContain('Layout "stacked", 4 zone(s), pinned');
    });
  });

  describe("start", () => {
    it("adds no row for a profile with no start key", () => {
      expect(maybeById(base(), "start")).toBeUndefined();
    });

    it("confirms the mission the home page will offer", () => {
      const mission = { id: "m1", title: "Landfall" };
      const campaign = { id: "c1", title: "Basic Training" };
      const c = byId(
        {
          ...base(),
          start: {
            status: "ok",
            campaign: campaign as Campaign,
            mission: mission as Campaign["missions"][number],
          },
        },
        "start",
      );
      expect(c.status).toBe("ok");
      expect(c.label).toBe("Start: 'Landfall' in campaign 'Basic Training'");
    });

    it("confirms the scenario the home page will offer", () => {
      const c = byId(
        {
          ...base(),
          start: {
            status: "scenario",
            scenario: { id: "s1", name: "First Steps" } as Scenario,
          },
        },
        "start",
      );
      expect(c.status).toBe("ok");
      expect(c.label).toBe("Start: scenario 'First Steps'");
    });

    it("warns, with the reason, when it names nothing playable", () => {
      const c = byId(
        {
          ...base(),
          start: {
            status: "problem",
            issue: "start campaign 'nope' is not bundled",
          },
        },
        "start",
      );
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("start campaign 'nope' is not bundled");
    });
  });

  describe("bundle", () => {
    afterEach(() => {
      i18n.loadAndActivate({ locale: "en", messages: {} });
    });

    it.each([
      ["en", "Duck and Pond"],
      ["de", "Duck und Pond"],
    ])("joins the start's missing game and map in %s", (locale, names) => {
      i18n.loadAndActivate({ locale, messages: {} });
      const c = byId(
        {
          ...base(),
          bundle: bundle(),
          start: SCENARIO_START,
          startMissing: ["Duck", "Pond"],
        },
        "bundleStart",
      );
      expect(c.hint).toContain(names);
    });

    it("adds no row, and no start row, for a distribution without a bundle", () => {
      const i = { ...base(), start: SCENARIO_START, startMissing: ["Duck"] };
      expect(maybeById(i, "bundle")).toBeUndefined();
      expect(maybeById(i, "bundleStart")).toBeUndefined();
    });

    it("confirms a bundle with nothing wrong, naming what it carries", () => {
      const c = byId({ ...base(), bundle: bundle() }, "bundle");
      expect(c.status).toBe("ok");
      expect(c.label).toBe("Bundled content: 1 game, 1 map, engine 2025.06.12");
    });

    it("lists each authoring mistake on a line of its own", () => {
      const c = byId(
        {
          ...base(),
          bundle: bundle({
            problems: [
              { kind: "looseArchive", path: "duck.sd7" },
              { kind: "unknownPlatform", path: "engine/macos" },
            ],
          }),
        },
        "bundle",
      );
      expect(c.status).toBe("warn");
      expect(c.label).toBe("2 problems in the bundled content");
      const lines = c.detail?.split("\n") ?? [];
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("duck.sd7 sits at the top");
      expect(lines[1]).toContain("engine/macos is not a platform folder");
    });

    it("says an empty folder is empty", () => {
      const c = byId(
        {
          ...base(),
          bundle: bundle({
            games: 0,
            maps: 0,
            engines: [],
            problems: [{ kind: "empty", path: "." }],
          }),
        },
        "bundle",
      );
      expect(c.status).toBe("warn");
      expect(c.detail).toContain("The folder is empty");
    });

    it("tells the author when players will download the engine after all", () => {
      const other = byId(
        {
          ...base(),
          bundle: bundle({
            engines: [
              {
                platform: "windows64",
                version: "2025.06.12",
                path: "engine/windows64/2025.06.12",
                bytes: 1,
                forThisPlatform: false,
                installed: false,
              },
            ],
            problems: [
              {
                kind: "noEngineForThisPlatform",
                path: "engine",
                detail: "macos_arm64",
              },
            ],
          }),
        },
        "bundle",
      );
      expect(other.status).toBe("warn");
      expect(other.hint).toContain("no engine for this platform");
      expect(other.detail).toContain(
        "a player on macos_arm64 downloads one on first run",
      );

      const none = byId(
        { ...base(), bundle: bundle({ engines: [] }) },
        "bundle",
      );
      expect(none.status).toBe("warn");
      expect(none.detail).toContain("players download one on first run");
    });

    it("warns when the start's game or map is neither bundled nor installed", () => {
      const c = byId(
        {
          ...base(),
          bundle: bundle(),
          start: SCENARIO_START,
          startMissing: ["Duck"],
        },
        "bundleStart",
      );
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("download Duck before the first lesson");
    });

    it("confirms the start's content, and says when nothing has scanned yet", () => {
      const i = { ...base(), bundle: bundle(), start: SCENARIO_START };
      expect(byId({ ...i, startMissing: [] }, "bundleStart").status).toBe("ok");
      expect(byId({ ...i, startMissing: null }, "bundleStart").status).toBe(
        "unknown",
      );
      // No start that leads anywhere, so the start row speaks for it.
      expect(maybeById({ ...base(), bundle: bundle() }, "bundleStart")).toBe(
        undefined,
      );
    });
  });

  describe("onlyOwnMaps", () => {
    it("adds no row for a profile without the key", () => {
      expect(maybeById(base(), "onlyOwnMaps")).toBeUndefined();
    });

    it("adds no row when the key is false", () => {
      expect(
        maybeById({ ...base(), onlyOwnMaps: { status: "off" } }, "onlyOwnMaps"),
      ).toBeUndefined();
    });

    it("confirms the generated styles are hidden when the key is true", () => {
      const c = byId(
        { ...base(), onlyOwnMaps: { status: "on" } },
        "onlyOwnMaps",
      );
      expect(c.status).toBe("ok");
      expect(c.label).toContain("hidden");
    });

    it("warns, with the reason, when the key is not true or false", () => {
      const c = byId(
        {
          ...base(),
          onlyOwnMaps: {
            status: "problem",
            issue: "`onlyOwnMaps` is a string, not true or false",
          },
        },
        "onlyOwnMaps",
      );
      expect(c.status).toBe("warn");
      expect(c.hint).toContain("is a string");
    });
  });
});

describe("checkLanguagePacks", () => {
  const packs = (over: Partial<HealthInputs["languagePacks"]>) => ({
    ...base(),
    languagePacks: { loaded: [], failures: [], defaultKnown: false, ...over },
  });

  it("adds no row when the profile ships no packs and sets no defaultLocale", () => {
    expect(maybeById(base(), "languagePacks")).toBeUndefined();
  });

  it("lists the packs that loaded", () => {
    const c = byId(packs({ loaded: ["de", "eo"] }), "languagePacks");
    expect(c.status).toBe("ok");
    expect(c.label).toContain("de, eo");
  });

  it("names each pack that was not used, and why", () => {
    const c = byId(
      packs({
        failures: [{ dir: "eo", error: "pack.json is not a JSON object" }],
      }),
      "languagePacks",
    );
    expect(c.status).toBe("warn");
    expect(c.detail).toBe("eo: pack.json is not a JSON object");
  });

  it("is an error when defaultLocale names a language coilbox does not have", () => {
    const c = byId(packs({ defaultLocale: "eo" }), "languagePacks");
    expect(c.status).toBe("error");
    expect(c.hint).toContain('"eo"');
    const known = byId(
      packs({ defaultLocale: "de", defaultKnown: true }),
      "languagePacks",
    );
    expect(known.status).toBe("ok");
  });
});

describe("bundled skins", () => {
  const rows = (over: Partial<BundledSkinsHealth>) =>
    checkBundledSkins({
      count: 0,
      failures: [],
      named: undefined,
      ids: [],
      ...over,
    });

  it("has no rows for a profile with no skins and no default", () => {
    expect(rows({})).toEqual([]);
  });

  it("says why a bundled skin fails its checks", () => {
    const [row] = rows({
      count: 1,
      ids: ["broken"],
      named: "broken",
      failures: [{ id: "broken", error: "skin.json: skin.json has no name." }],
    });
    expect(row).toMatchObject({ id: "bundledSkins", status: "warn" });
    expect(row.detail).toBe("broken: skin.json: skin.json has no name.");
  });

  it("warns about a default that names no bundled skin", () => {
    const checks = rows({ count: 1, ids: ["ironhold"], named: "irnhold" });
    expect(checks.map((c) => [c.id, c.status])).toEqual([
      ["bundledSkins", "ok"],
      ["skin", "warn"],
    ]);
    expect(checks[1].hint).toContain("irnhold");
    expect(rows({ named: 5 })[0]).toMatchObject({ status: "warn" });
  });

  it("names a default that is there", () => {
    const checks = rows({ count: 1, ids: ["ironhold"], named: "ironhold" });
    expect(checks[1]).toMatchObject({ id: "skin", status: "ok" });
  });
});
