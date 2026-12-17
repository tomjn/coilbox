import { describe, expect, it } from "vitest";
import { readProgressFile } from "../campaign/progress";
import { listedHandmadeMaps } from "../conquest/handmade/conquest";
import type { AchievementResult } from "../content/achievements";
import type { StatAi, StatPlayer, StatRecord } from "../content/bindings";
import { emptyMeta, emptyRecord, type RogueliteMeta } from "../runlite/model";
import {
  achievementDigest,
  buildCareer,
  type Career,
  type CareerGame,
  type CareerInput,
  campaignRows,
  careerTotals,
} from "./career";
import { createGameResolver, stripVersion } from "./games";

/** A progress file holding these records, one playthrough each. */
function progressOf(campaigns: object) {
  return readProgressFile(JSON.stringify({ campaigns }));
}

const installed = (name: string, shortname: string, version: string) => ({
  name,
  info: { shortname, version },
});

const BA = installed("Balanced Annihilation V15.9.8", "BA", "V15.9.8");
const SF = installed("SplinterFaction 0.1.86", "SF", "0.1.86");

let seq = 0;
/** A 1v1 against one AI on `gameType`, with `me` winning or losing. */
function duel(gameType: string, won: boolean | undefined): StatRecord {
  seq += 1;
  const players: StatPlayer[] = [
    { name: "me", allyTeam: 0, won, spectator: false },
  ];
  const ais: StatAi[] = [{ name: "AI 1", shortName: "BARb", allyTeam: 1 }];
  return {
    filename: `r${seq}.sdfz`,
    path: `/demos/r${seq}.sdfz`,
    mapName: "Comet",
    gameType,
    engineVersion: "105",
    durationSec: 600,
    startTimeMs: seq,
    sizeBytes: 1,
    modifiedMs: 1,
    winnersKnown: won !== undefined,
    winningAllyTeams: [0],
    remixed: false,
    players,
    ais,
    statsKnown: false,
    teamTotals: [],
    ingestedAt: 0,
  };
}

const none: CareerInput = {
  installed: [],
  campaigns: null,
  conquest: null,
  ai: null,
  warpath: null,
};

const campaign = (
  id: string,
  title: string,
  games: (string | undefined)[],
) => ({
  campaign: {
    id,
    title,
    missions: games.map((g, i) => ({
      id: `${id}-m${i}`,
      title: `Mission ${i + 1}`,
      snapshot: g === undefined ? undefined : { gameName: g },
    })),
  },
});

describe("createGameResolver", () => {
  it("meets a shortname, a pinned archive and a replay's archive at the installed game", () => {
    const r = createGameResolver([BA, SF]);
    const a = r.byShortname("ba");
    const b = r.byName("Balanced Annihilation V15.9.8");
    const c = r.byName("Balanced Annihilation V15.9.8-coilbox3do");
    const d = r.byName("Balanced Annihilation V14.0");
    expect(new Set([a.key, b.key, c.key, d.key]).size).toBe(1);
    expect(a.title).toBe("Balanced Annihilation");
    expect(a.installed).toBe(true);
  });

  it("groups two versions of one game that is not installed", () => {
    const r = createGameResolver([]);
    const a = r.byName("SplinterFaction 0.1.78");
    const b = r.byName("SplinterFaction 0.1.84");
    const c = r.byName("SplinterFaction $VERSION");
    expect(a.key).toBe(b.key);
    expect(a.key).toBe(c.key);
    expect(a.title).toBe("SplinterFaction");
    expect(a.installed).toBe(false);
  });

  it("does not claim a game is missing when the installed games are unknown", () => {
    const r = createGameResolver(null);
    expect(r.byName("Zero-K v1.12.3").installed).toBeNull();
    expect(r.byShortname("zk").installed).toBeNull();
  });

  it("does not take another game for an installed one because it starts with its name", () => {
    const r = createGameResolver([BA]);
    const remix = r.byName("Balanced Annihilation Remix 1.0");
    expect(remix.key).not.toBe(r.byName("Balanced Annihilation V15.9.8").key);
    expect(remix.installed).toBe(false);
  });

  it("keeps a name with no version, and a year that is not one", () => {
    expect(stripVersion("Coilbox unit test scratch")).toBe(
      "Coilbox unit test scratch",
    );
    expect(stripVersion("Spring 1944 2.31")).toBe("Spring 1944");
    expect(stripVersion("Beyond All Reason test-30018-d71d659")).toBe(
      "Beyond All Reason",
    );
    expect(stripVersion("Beyond All Reason pr-8942-30929-09be885")).toBe(
      "Beyond All Reason",
    );
  });

  it("keeps a game apart from another that shares its shortname", () => {
    const zk = installed("Zero-K v1.14.10.3", "ZK", "v1.14.10.3");
    const bench = installed("Zero-K Benchmark v3", "ZK", "v3");
    const r = createGameResolver([bench, zk]);
    expect(r.byName(zk.name).key).not.toBe(r.byName(bench.name).key);
    expect(r.byName(zk.name).title).toBe("Zero-K");
    expect(r.byName(bench.name).title).toBe("Zero-K Benchmark");
    expect(r.byShortname("zk")).toMatchObject({
      key: "zk",
      title: "Zero-K",
    });
    expect(r.byName("Zero-K v1.15.0.0").key).toBe("zk");
    expect(r.byName("Zero-K Benchmark v4").key).toBe(r.byName(bench.name).key);
  });

  it("groups versions joined to the name by an underscore", () => {
    const geo = (v: string, version: string) =>
      installed(`UltimateAI_GEOFlip_${v}`, "", version);
    const r = createGameResolver([geo("5.5", "5.5"), geo("5.6", "v5.6")]);
    const a = r.byName("UltimateAI_GEOFlip_5.5");
    expect(r.byName("UltimateAI_GEOFlip_5.6").key).toBe(a.key);
    expect(a.title).toBe("UltimateAI_GEOFlip");
  });

  it("groups versions whose shortname carries the release", () => {
    const r = createGameResolver([
      installed("wallmap_1.1", "wallmap_1.1", "1.1"),
      installed("wallmap_1.3", "wallmap_1.3", "1.3"),
    ]);
    expect(r.byName("wallmap_1.1").key).toBe(r.byName("wallmap_1.3").key);
    expect(r.byShortname("wallmap").title).toBe("wallmap");
  });

  it("cuts the version from a name that writes it with or without its v", () => {
    const r = createGameResolver([
      installed("Zero-K v1.14.10.3", "", "1.14.10.3"),
      installed("Spring 1944 2.31", "s44", "2.31"),
    ]);
    expect(r.byName("Zero-K v1.14.10.3").title).toBe("Zero-K");
    expect(r.byName("Spring 1944 2.31").title).toBe("Spring 1944");
    expect(r.byShortname("s44").installed).toBe(true);
  });

  it("puts a blank name under one unknown game", () => {
    const r = createGameResolver([]);
    expect(r.byName("").key).toBe(r.byName(undefined).key);
    expect(r.byName("").title).toBe("Game not named");
  });
});

describe("buildCareer", () => {
  it("shows one game across all four stores as one entry", () => {
    const career = buildCareer({
      installed: [BA],
      campaigns: {
        campaigns: [
          campaign("c1", "Ridge", [
            "Balanced Annihilation V15.9.8",
            "Balanced Annihilation V15.9.8",
          ]),
        ],
        progress: progressOf({
          c1: {
            completedMissionIds: ["c1-m0"],
            lastPlayedMissionId: "c1-m0",
          },
        }),
      },
      conquest: {
        galaxies: [
          { galaxy: { id: "g1", game: { shortname: "BA" } } },
          { galaxy: { id: "g2", game: { shortname: "ba" } } },
        ],
        state: {
          conquests: { g1: { status: "active" }, g2: { status: "won" } },
        },
        unlocks: { ba: { threatLevel: 2, finished: 3, won: 2, seen: [] } },
      },
      ai: {
        records: [
          duel("Balanced Annihilation V15.9.8", true),
          duel("Balanced Annihilation V15.9.8-coilbox3do", false),
          duel("Balanced Annihilation V15.9.8", undefined),
        ],
        player: "me",
        refights: new Set(),
        scripted: new Set(),
      },
      warpath: null,
    });

    expect(career.isEmpty).toBe(false);
    expect(career.games).toHaveLength(1);
    const [game] = career.games;
    expect(game.title).toBe("Balanced Annihilation");
    expect(game.campaigns).toEqual([
      {
        id: "c1",
        title: "Ridge",
        missions: 2,
        completed: 1,
        finished: false,
        nextMission: "Mission 2",
      },
    ]);
    expect(game.conquest).toEqual({
      finished: 3,
      won: 2,
      lost: 1,
      threatLevel: 2,
      inProgress: 1,
    });
    expect(game.ai).toMatchObject({
      games: 3,
      wins: 1,
      losses: 1,
      undecided: 1,
    });
    expect(game.ai?.topAi?.ai).toBe("BARb");
  });

  it("shows a game that is in one store only, with only that section", () => {
    const career = buildCareer({
      ...none,
      installed: [SF],
      conquest: {
        galaxies: [],
        state: { conquests: {} },
        unlocks: { sf: { threatLevel: 1, finished: 1, won: 1, seen: ["x"] } },
      },
    });
    expect(career.games).toHaveLength(1);
    expect(career.games[0].title).toBe("SplinterFaction");
    expect(career.games[0].conquest?.won).toBe(1);
    expect(career.games[0].campaigns).toEqual([]);
    expect(career.games[0].ai).toBeNull();
  });

  it("groups two versions of one game in replays, however many are installed", () => {
    const career = buildCareer({
      ...none,
      installed: null,
      ai: {
        records: [
          duel("SplinterFaction 0.1.78", true),
          duel("SplinterFaction 0.1.84", true),
          duel("SplinterFaction $VERSION", false),
        ],
        player: "me",
        refights: new Set(),
        scripted: new Set(),
      },
    });
    expect(career.games).toHaveLength(1);
    expect(career.games[0].ai).toMatchObject({ games: 3, wins: 2, losses: 1 });
    expect(career.games[0].installed).toBeNull();
  });

  it("counts a conquest in progress on a hand-made map under its game", () => {
    const career = buildCareer({
      ...none,
      installed: [BA],
      conquest: {
        galaxies: listedHandmadeMaps([
          { id: "m", title: "M", game: { shortname: "BA" } },
        ]),
        state: { conquests: { m: { status: "active" } } },
        unlocks: {},
      },
    });
    expect(career.games[0].title).toBe("Balanced Annihilation");
    expect(career.games[0].conquest).toMatchObject({ inProgress: 1 });
  });

  it("keeps a store's game that matches nothing, under the name the store has", () => {
    const career = buildCareer({
      ...none,
      installed: [BA],
      conquest: {
        galaxies: [{ galaxy: { id: "g", game: { shortname: "Mystery" } } }],
        state: { conquests: { g: { status: "active" } } },
        unlocks: {},
      },
      ai: {
        records: [duel("Beyond All Reason test-30018-d71d659", true)],
        player: "me",
        refights: new Set(),
        scripted: new Set(),
      },
    });
    expect(career.games.map((g) => g.title).sort()).toEqual([
      "Beyond All Reason",
      "Mystery",
    ]);
    const mystery = career.games.find((g) => g.title === "Mystery");
    expect(mystery?.installed).toBe(false);
    expect(mystery?.conquest).toMatchObject({ inProgress: 1, finished: 0 });
  });

  it("joins a galaxy to its replays through the archive it is pinned to", () => {
    const career = buildCareer({
      ...none,
      installed: [],
      conquest: {
        galaxies: [
          {
            galaxy: {
              id: "g",
              game: { shortname: "SF", pinnedName: "SplinterFaction 0.1.78" },
            },
          },
        ],
        state: { conquests: { g: { status: "active" } } },
        unlocks: {},
      },
      ai: {
        records: [duel("SplinterFaction 0.1.84", true)],
        player: "me",
        refights: new Set(),
        scripted: new Set(),
      },
    });
    expect(career.games).toHaveLength(1);
  });

  it("is empty when no store has anything", () => {
    const career = buildCareer({
      installed: [BA],
      campaigns: {
        campaigns: [campaign("c", "Unplayed", ["x"])],
        progress: progressOf({}),
      },
      conquest: { galaxies: [], state: { conquests: {} }, unlocks: {} },
      ai: { records: [], player: "", refights: new Set(), scripted: new Set() },
      warpath: emptyMeta,
    });
    expect(career).toEqual({
      games: [],
      legacyWarpath: null,
      isEmpty: true,
    });
  });

  it("is empty when every store is unavailable", () => {
    expect(buildCareer({ ...none, installed: null }).isEmpty).toBe(true);
  });

  describe("Warpath", () => {
    /** The user's real file, as the legacy record: 1 run, 1 win, column 8. */
    const legacy: RogueliteMeta["legacy"] = {
      ...emptyRecord,
      loadouts: ["vanguard"],
      ascensionTier: 1,
      stats: { runs: 1, wins: 1, deepest: 8 },
    };
    const baRecord = {
      ...emptyRecord,
      loadouts: ["air"],
      eventPools: ["anomalies"],
      ascensionTier: 2,
      stats: { runs: 4, wins: 2, deepest: 6 },
      seen: ["a", "b", "c", "d"],
    };

    it("summarises the legacy record on its own, with no game card", () => {
      const career = buildCareer({
        ...none,
        warpath: { ...emptyMeta, legacy },
      });
      expect(career.isEmpty).toBe(false);
      expect(career.games).toEqual([]);
      expect(career.legacyWarpath).toEqual({
        runs: 1,
        wins: 1,
        deepest: 8,
        ascensionTier: 1,
        maxAscension: 5,
        loadouts: ["Armoured vanguard"],
        eventPools: [],
      });
    });

    it("puts a game's own runs in its card, with what it offers there", () => {
      const career = buildCareer({
        ...none,
        installed: [BA, SF],
        warpath: { ...emptyMeta, legacy, games: { ba: baRecord } },
      });
      expect(career.games.map((g) => g.title)).toEqual([
        "Balanced Annihilation",
      ]);
      // Its own totals, and the union of legacy and its own for the rest.
      expect(career.games[0].warpath).toEqual({
        runs: 4,
        wins: 2,
        deepest: 6,
        ascensionTier: 2,
        maxAscension: 5,
        loadouts: ["Armoured vanguard", "Air superiority"],
        eventPools: ["anomalies"],
      });
      // The legacy block keeps its own totals, unmixed.
      expect(career.legacyWarpath?.runs).toBe(1);
      expect(career.legacyWarpath?.loadouts).toEqual(["Armoured vanguard"]);
    });

    it("gives each game its own numbers", () => {
      const career = buildCareer({
        ...none,
        installed: [BA, SF],
        warpath: {
          ...emptyMeta,
          games: {
            ba: baRecord,
            sf: { ...emptyRecord, stats: { runs: 1, wins: 0, deepest: 2 } },
          },
        },
      });
      const byTitle = Object.fromEntries(
        career.games.map((g) => [g.title, g.warpath]),
      );
      expect(byTitle["Balanced Annihilation"]?.wins).toBe(2);
      expect(byTitle.SplinterFaction?.wins).toBe(0);
      expect(byTitle.SplinterFaction?.loadouts).toEqual([]);
      expect(career.legacyWarpath).toBeNull();
    });

    it("shows nothing when there is no legacy record and no game record", () => {
      const career = buildCareer({ ...none, warpath: emptyMeta });
      expect(career.legacyWarpath).toBeNull();
      expect(career.games).toEqual([]);
      expect(career.isEmpty).toBe(true);
    });

    it("shows nothing for a game record with no runs", () => {
      const career = buildCareer({
        ...none,
        warpath: { ...emptyMeta, games: { ba: emptyRecord } },
      });
      expect(career.isEmpty).toBe(true);
    });

    it("adds a game's Warpath to a card that has other progress", () => {
      const career = buildCareer({
        ...none,
        installed: [BA],
        campaigns: {
          campaigns: [
            campaign("c", "Ridge", ["Balanced Annihilation V15.9.8"]),
          ],
          progress: progressOf({ c: { completedMissionIds: ["c-m0"] } }),
        },
        warpath: { ...emptyMeta, games: { ba: baRecord } },
      });
      expect(career.games).toHaveLength(1);
      expect(career.games[0].campaigns).toHaveLength(1);
      expect(career.games[0].warpath?.runs).toBe(4);
    });
  });

  it("files a campaign under the game most of its missions name", () => {
    const career = buildCareer({
      ...none,
      installed: [BA, SF],
      campaigns: {
        campaigns: [
          campaign("c", "Mixed", [
            "SplinterFaction 0.1.86",
            "Balanced Annihilation V15.9.8",
            "Balanced Annihilation V15.9.8",
          ]),
        ],
        progress: progressOf({ c: { completedMissionIds: ["c-m0", "gone"] } }),
      },
    });
    expect(career.games).toHaveLength(1);
    expect(career.games[0].title).toBe("Balanced Annihilation");
    // A completed id the campaign no longer has is not counted.
    expect(career.games[0].campaigns[0].completed).toBe(1);
  });

  it("marks a campaign with every mission done as finished, with nothing next", () => {
    const career = buildCareer({
      ...none,
      campaigns: {
        campaigns: [campaign("c", "Short", ["Zero-K v1.0"])],
        progress: progressOf({ c: { completedMissionIds: ["c-m0"] } }),
      },
    });
    expect(career.games[0].campaigns[0]).toMatchObject({
      finished: true,
      nextMission: undefined,
    });
  });

  it("files a campaign naming no game under the unknown game", () => {
    const career = buildCareer({
      ...none,
      campaigns: {
        campaigns: [campaign("c", "Bare", [undefined])],
        progress: progressOf({ c: { completedMissionIds: ["c-m0"] } }),
      },
    });
    expect(career.games[0].title).toBe("Game not named");
  });

  it("leaves out games against AI that are not skirmishes, and other players' games", () => {
    const refight = duel("Zero-K v1.0", true);
    const career = buildCareer({
      ...none,
      ai: {
        records: [refight, duel("Zero-K v1.0", true)],
        player: "someone else",
        refights: new Set(),
        scripted: new Set([refight.filename]),
      },
    });
    expect(career.isEmpty).toBe(true);
  });
});

describe("campaignRows with a mission that is not Ready", () => {
  it("counts only the Ready ones", () => {
    const listed = campaign("c", "C", ["BAR", "BAR", "Zero-K", "Zero-K"]);
    const release = { status: "soon", players: "locked" } as const;
    const missions = listed.campaign.missions.map((m, i) =>
      i > 1 ? { ...m, release } : m,
    );
    const [{ gameName, row }] = campaignRows({
      campaigns: [{ campaign: { ...listed.campaign, missions } }],
      progress: progressOf({
        c: { completedMissionIds: ["c-m0", "c-m1", "c-m2"], updatedAt: "" },
      }),
    });
    expect(gameName).toBe("BAR");
    expect(row).toMatchObject({ missions: 2, completed: 2, finished: true });
    expect(row.nextMission).toBeUndefined();
  });
});

describe("careerTotals", () => {
  const game = (over: Partial<CareerGame>): CareerGame => ({
    key: "g",
    title: "G",
    installed: true,
    campaigns: [],
    conquest: null,
    ai: null,
    warpath: null,
    ...over,
  });
  const row = (id: string, finished: boolean) => ({
    id,
    title: id,
    missions: 3,
    completed: finished ? 3 : 1,
    finished,
    nextMission: undefined,
  });

  it("adds each game's results together and counts finished campaigns", () => {
    const career: Career = {
      isEmpty: false,
      legacyWarpath: {
        runs: 5,
        wins: 2,
        deepest: 4,
        ascensionTier: 0,
        maxAscension: 5,
        loadouts: [],
        eventPools: [],
      },
      games: [
        game({
          campaigns: [row("a", true), row("b", false)],
          conquest: {
            finished: 3,
            won: 2,
            lost: 1,
            threatLevel: 1,
            inProgress: 0,
          },
          ai: { games: 10, wins: 6, losses: 3, undecided: 1, topAi: null },
          warpath: {
            runs: 3,
            wins: 1,
            deepest: 6,
            ascensionTier: 1,
            maxAscension: 5,
            loadouts: [],
            eventPools: [],
          },
        }),
        game({
          key: "h",
          campaigns: [row("c", true)],
          ai: { games: 4, wins: 1, losses: 3, undecided: 0, topAi: null },
        }),
      ],
    };
    expect(careerTotals(career)).toEqual({
      aiGames: 14,
      aiWins: 7,
      conquestsFinished: 3,
      conquestsWon: 2,
      warpathRuns: 8,
      warpathWins: 3,
      campaignsFinished: 2,
      campaignsStarted: 3,
    });
  });

  it("is all zeros for a career with nothing in it", () => {
    expect(
      careerTotals({ isEmpty: true, legacyWarpath: null, games: [] }),
    ).toEqual({
      aiGames: 0,
      aiWins: 0,
      conquestsFinished: 0,
      conquestsWon: 0,
      warpathRuns: 0,
      warpathWins: 0,
      campaignsFinished: 0,
      campaignsStarted: 0,
    });
  });
});

describe("achievementDigest", () => {
  const result = (
    id: string,
    earned: boolean,
    earnedAtMs?: number,
  ): AchievementResult => ({
    id,
    name: id,
    description: id,
    category: "Milestones",
    target: 1,
    current: earned ? 1 : 0,
    earned,
    earnedAtMs,
  });

  it("shows the most recently earned first, up to the limit, and counts them all", () => {
    const digest = achievementDigest(
      [
        result("old", true, 100),
        result("locked", false),
        result("new", true, 300),
        result("mid", true, 200),
      ],
      2,
    );
    expect(digest.shown.map((r) => r.id)).toEqual(["new", "mid"]);
    expect(digest.earned).toBe(3);
    expect(digest.total).toBe(4);
  });

  it("shows nothing when nothing is earned", () => {
    const digest = achievementDigest([result("a", false)], 6);
    expect(digest).toEqual({ shown: [], earned: 0, total: 1 });
  });
});
