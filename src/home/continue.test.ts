import { describe, expect, it, vi } from "vitest";

// The module exports the collector hook alongside the pure functions, so loading
// it pulls in picoframe's frame and plugin SDK (via the settings-backed preset
// store and the Tauri command bindings), whose published dists use extensionless
// relative imports Vitest's node resolver won't load from node_modules. Nothing
// here calls the hook, so stubbing the leaves is enough (same mocks as
// store.test.ts, same reason as layout.test.ts).
vi.mock("@picoframe/frame", () => ({
  useSetting: () => [{}, () => {}],
}));
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));
// The lobby store's audio cues attach window listeners at module top level, which
// the node environment has no window for. Nothing here rings or cues.
vi.mock("../multiplayer/ringEffect", () => ({ triggerRing: () => {} }));
vi.mock("../multiplayer/ingameCue", () => ({ triggerIngameCue: () => {} }));
vi.mock("../multiplayer/chat/mentionCue", () => ({
  triggerMentionCue: () => {},
}));

const filter = vi.hoisted(() => ({ allowed: null as string[] | null }));
vi.mock("../profile/profile", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGameMatcher: () => {
    const allowed = filter.allowed;
    return allowed ? (name: string) => allowed.includes(name) : null;
  },
}));

import type { Campaign, ProgressFile } from "../campaign/model";
import { readProgressFile } from "../campaign/progress";
import { listedHandmadeMaps } from "../conquest/handmade/conquest";
import type { ConquestStateFile, GalaxyNode } from "../conquest/model";
import type { SaveSide } from "../content/bindings";
import type { PlayTarget } from "../play/config";
import { defaultSkirmishDraft, type StoredSkirmishDraft } from "../play/drafts";
import type { SkirmishPreset } from "../play/presets";
import type { SaveResume } from "../play/saveResume";
import type { RunStatus } from "../runlite/model";
import type { Scenario } from "../scenario/model";
import {
  battleCandidate,
  campaignCandidate,
  collectCandidates,
  conquestCandidate,
  type LobbySnapshot,
  namesStartScenario,
  operationCandidate,
  type ResumeCandidate,
  type ResumeSources,
  type RunSummary,
  rankCandidates,
  saveCandidate,
  skirmishCandidate,
  startCandidate,
  startCopy,
  updateCandidate,
  warpathCandidate,
  withStart,
} from "./continue";

/** A progress file holding these records, one playthrough each. */
function progressOf(campaigns: object) {
  return readProgressFile(JSON.stringify({ campaigns }));
}

const NOW = Date.parse("2026-08-07T12:00:00.000Z");
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

/** A candidate that waits indefinitely, which is everything saved to disk. */
function waiting(id: string, touchedAt: number): ResumeCandidate {
  return {
    id,
    kind: "warpath",
    title: id,
    detail: "",
    to: `/${id}`,
    touchedAt,
  };
}

/** A candidate whose window closes at `expiresAt`. */
function closing(
  id: string,
  touchedAt: number,
  expiresAt: number | "soon",
): ResumeCandidate {
  return { ...waiting(id, touchedAt), kind: "battle", expiresAt };
}

const ids = (cs: readonly ResumeCandidate[]) => cs.map((c) => c.id);

describe("rankCandidates", () => {
  it("returns nothing for an empty set", () => {
    expect(rankCandidates([], NOW)).toEqual([]);
  });

  it("returns a lone candidate", () => {
    const only = waiting("run", NOW - 1000);
    expect(rankCandidates([only], NOW)).toEqual([only]);
  });

  it("puts the most recently touched first, whatever its type", () => {
    const run = waiting("run", NOW - 60_000);
    const campaign: ResumeCandidate = {
      ...waiting("campaign", NOW - 1000),
      kind: "campaign",
    };
    const conquest: ResumeCandidate = {
      ...waiting("conquest", NOW - 3_600_000),
      kind: "conquest",
    };
    expect(ids(rankCandidates([run, campaign, conquest], NOW))).toEqual([
      "campaign",
      "run",
      "conquest",
    ]);
  });

  it("lets a closing window beat a more recently touched run", () => {
    // The rejoin shuts and the run waits, so the run is still there afterwards
    // and the battle is not.
    const run = waiting("run", NOW - 1000);
    const battle = closing("battle", NOW - 3_600_000, "soon");
    expect(ids(rankCandidates([run, battle], NOW))).toEqual(["battle", "run"]);
  });

  it("keeps the input order when two candidates were touched at once", () => {
    // Ties must not shuffle between renders, so the collector's fixed order is
    // what decides them.
    const a = waiting("a", NOW - 5000);
    const b = waiting("b", NOW - 5000);
    expect(ids(rankCandidates([a, b], NOW))).toEqual(["a", "b"]);
    expect(ids(rankCandidates([b, a], NOW))).toEqual(["b", "a"]);
  });

  it("drops a window that has already closed rather than promoting it", () => {
    const run = waiting("run", NOW - 3_600_000);
    const shut = closing("shut", NOW - 1000, NOW - 1);
    expect(ids(rankCandidates([run, shut], NOW))).toEqual(["run"]);
  });

  it("keeps a window that closes in a moment", () => {
    const shut = closing("open", NOW - 1000, NOW + 1);
    expect(ids(rankCandidates([shut], NOW))).toEqual(["open"]);
  });

  it("orders two closing windows by recency", () => {
    // There is only ever one closing candidate today, so recency is enough and
    // soonest-deadline-first would be a third rule to explain.
    const older = closing("older", NOW - 60_000, NOW + 60_000);
    const newer = closing("newer", NOW - 1000, NOW + 60_000);
    expect(ids(rankCandidates([older, newer], NOW))).toEqual([
      "newer",
      "older",
    ]);
  });

  it("drops a candidate whose timestamp did not parse", () => {
    // Campaign progress can carry an empty `updatedAt`, and a NaN comparison
    // would leave the page in an arbitrary order.
    const broken = waiting("broken", Number.NaN);
    const run = waiting("run", NOW - 1000);
    expect(ids(rankCandidates([broken, run], NOW))).toEqual(["run"]);
  });

  it("does not mutate the array it was given", () => {
    const a = waiting("a", NOW - 1000);
    const b = waiting("b", NOW - 60_000);
    const input = [b, a];
    rankCandidates(input, NOW);
    expect(ids(input)).toEqual(["b", "a"]);
  });
});

// --- Sources -----------------------------------------------------------------

function run(
  name: string,
  updatedAt: string,
  status: RunStatus = "active",
): Record<string, RunSummary> {
  return {
    [name]: {
      name,
      updatedAt,
      settings: { game: { shortname: "BAR" } },
      progress: { status, hull: 8, maxHull: 10 },
    },
  };
}

describe("warpathCandidate", () => {
  it("finds nothing on a fresh install", () => {
    expect(warpathCandidate({})).toBeUndefined();
  });

  it("offers the most recently updated active run", () => {
    const runs = {
      ...run("old", minutesAgo(60)),
      ...run("new", minutesAgo(1)),
    };
    const c = warpathCandidate(runs);
    expect(c?.title).toBe("new");
    expect(c?.to).toBe("/operations/warpath/new");
    expect(c?.detail).toBe("BAR · health 8/10");
    expect(c?.touchedAt).toBe(Date.parse(minutesAgo(1)));
    expect(c?.expiresAt).toBeUndefined();
  });

  it("ignores a run that is already won or lost", () => {
    const runs = {
      ...run("won", minutesAgo(1), "won"),
      ...run("still going", minutesAgo(60)),
    };
    expect(warpathCandidate(runs)?.title).toBe("still going");
  });

  it("finds nothing when every run is finished", () => {
    expect(warpathCandidate(run("won", minutesAgo(1), "won"))).toBeUndefined();
  });
});

function mission(id: string, title: string): Campaign["missions"][number] {
  return {
    id,
    title,
    briefing: "",
    objectives: [],
    disabledUnits: [],
    skippable: false,
    snapshot: defaultSkirmishDraft,
  };
}

function campaign(id: string, title: string): { campaign: Campaign } {
  return {
    campaign: {
      schemaVersion: 1,
      id,
      type: "ta",
      title,
      description: "",
      missions: [mission("m1", "Landfall"), mission("m2", "The Ridge")],
      createdAt: minutesAgo(500),
      updatedAt: minutesAgo(500),
    },
  };
}

const noProgress: ProgressFile = progressOf({});

describe("campaignCandidate", () => {
  it("finds nothing on a fresh install", () => {
    expect(campaignCandidate([], noProgress)).toBeUndefined();
  });

  it("finds nothing when a campaign exists but was never played", () => {
    expect(
      campaignCandidate([campaign("c1", "Core War")], noProgress),
    ).toBeUndefined();
  });

  it("offers the mission left hanging mid-attempt", () => {
    const progress: ProgressFile = progressOf({
      c1: {
        completedMissionIds: ["m1"],
        lastPlayedMissionId: "m2",
        updatedAt: minutesAgo(5),
      },
    });
    const c = campaignCandidate([campaign("c1", "Core War")], progress);
    expect(c?.title).toBe("Core War");
    expect(c?.detail).toBe("The Ridge");
    expect(c?.to).toBe("/campaign/c1/m2");
  });

  it("finds nothing when the last-played mission is already complete", () => {
    const progress: ProgressFile = progressOf({
      c1: {
        completedMissionIds: ["m1", "m2"],
        lastPlayedMissionId: "m2",
        updatedAt: minutesAgo(5),
      },
    });
    expect(
      campaignCandidate([campaign("c1", "Core War")], progress),
    ).toBeUndefined();
  });

  it("skips a campaign whose progress has no readable timestamp", () => {
    // `applyDefeat` synthesises an entry with an empty `updatedAt` for a
    // campaign that was never played, which parses to NaN.
    const progress: ProgressFile = progressOf({
      c1: {
        completedMissionIds: [],
        lastPlayedMissionId: "m2",
        updatedAt: "",
      },
    });
    expect(
      campaignCandidate([campaign("c1", "Core War")], progress),
    ).toBeUndefined();
  });
});

const noConquests: ConquestStateFile = { schemaVersion: 1, conquests: {} };

function conquestFile(
  id: string,
  updatedAt: string,
  status: "active" | "won" | "lost" = "active",
): ConquestStateFile {
  return {
    schemaVersion: 1,
    conquests: {
      [id]: {
        seed: 1,
        turn: 7,
        playerFactionId: "arm",
        owners: {},
        incursions: [],
        status,
        history: [],
        updatedAt,
      },
    },
  };
}

describe("conquestCandidate", () => {
  it("finds nothing on a fresh install", () => {
    expect(conquestCandidate([], noConquests)).toBeUndefined();
  });

  it("finds nothing when a galaxy exists but was never started", () => {
    const galaxies = [{ galaxy: { id: "g1", title: "The Rim" } }];
    expect(conquestCandidate(galaxies, noConquests)).toBeUndefined();
  });

  it("offers the active run and says which turn it is on", () => {
    const galaxies = [{ galaxy: { id: "g1", title: "The Rim" } }];
    const c = conquestCandidate(galaxies, conquestFile("g1", minutesAgo(2)));
    expect(c?.title).toBe("The Rim");
    expect(c?.detail).toBe("Turn 7");
    expect(c?.to).toBe("/operations/conquest/g1");
  });

  it("titles a generated map with the capital of the faction being played", () => {
    const capital = (id: string, name: string, owner: string): GalaxyNode => ({
      id,
      name,
      pos: [0, 0],
      owner,
      kind: "capital",
      difficulty: 1,
      battle: { mapName: "Map" },
    });
    const galaxies = [
      {
        galaxy: {
          id: "g1",
          title: "TG Conquest",
          generated: { seed: 1 },
          playerFactionId: "core",
          nodes: [
            capital("n0", "Vega", "core"),
            capital("n1", "Altair", "arm"),
          ],
        },
      },
    ];
    // The run plays "arm", not the map's default "core".
    const c = conquestCandidate(galaxies, conquestFile("g1", minutesAgo(2)));
    expect(c?.title).toBe("Altair");
  });

  it("ignores a run that is already won", () => {
    const galaxies = [{ galaxy: { id: "g1", title: "The Rim" } }];
    const file = conquestFile("g1", minutesAgo(2), "won");
    expect(conquestCandidate(galaxies, file)).toBeUndefined();
  });

  it("offers a conquest on a hand-made map, titled with the map", () => {
    const maps = [
      { id: "two-shores", title: "Two Shores", game: { shortname: "TG" } },
    ];
    const file = conquestFile("two-shores", minutesAgo(2));
    const c = conquestCandidate(listedHandmadeMaps(maps), file);
    expect(c?.title).toBe("Two Shores");
    expect(c?.to).toBe("/operations/conquest/two-shores");
  });

  it("does not offer a conquest whose hand-made map has been removed", () => {
    const file = conquestFile("two-shores", minutesAgo(2));
    expect(conquestCandidate(listedHandmadeMaps([]), file)).toBeUndefined();
  });

  it("offers the conquest with its title pending while the galaxies are listed (#5080)", () => {
    // A game's own maps are listed only after every game has been read, one
    // unitsync run each. The rank and the turn are in the state file already.
    const file = conquestFile("two-shores", minutesAgo(2));
    const c = conquestCandidate([], file, true);
    expect(c?.titlePending).toBe(true);
    expect(c?.title).toBe("");
    expect(c?.detail).toBe("Turn 7");
    expect(c?.to).toBe("/operations/conquest/two-shores");
    expect(c?.touchedAt).toBe(Date.parse(minutesAgo(2)));
  });

  it("titles a conquest whose galaxy is already listed, even while pending", () => {
    const galaxies = [{ galaxy: { id: "g1", title: "The Rim" } }];
    const c = conquestCandidate(
      galaxies,
      conquestFile("g1", minutesAgo(2)),
      true,
    );
    expect(c?.title).toBe("The Rim");
    expect(c?.titlePending).toBeUndefined();
  });

  it("skips a missing galaxy for the next conquest once the list is complete", () => {
    // Most recent first: the newer conquest's galaxy is gone, so the older one
    // with a listed galaxy is offered, as before the list could be pending.
    const file: ConquestStateFile = {
      schemaVersion: 1,
      conquests: {
        ...conquestFile("gone", minutesAgo(1)).conquests,
        ...conquestFile("g1", minutesAgo(5)).conquests,
      },
    };
    const galaxies = [{ galaxy: { id: "g1", title: "The Rim" } }];
    expect(conquestCandidate(galaxies, file)?.title).toBe("The Rim");
    expect(conquestCandidate(galaxies, file, true)?.titlePending).toBe(true);
  });
});

describe("operationCandidate", () => {
  const galaxies = [{ galaxy: { id: "g1", title: "The Rim" } }];

  it("finds nothing with no conquest and no run", () => {
    expect(operationCandidate({}, galaxies, noConquests)).toBeUndefined();
  });

  it("offers the run alone, as a warpath card", () => {
    const c = operationCandidate(
      run("Kappa Reach", minutesAgo(5)),
      galaxies,
      noConquests,
    );
    expect(c?.kind).toBe("warpath");
    expect(c?.to).toBe("/operations/warpath/Kappa%20Reach");
  });

  it("offers the conquest alone, as a conquest card with its capital's name", () => {
    const c = operationCandidate(
      {},
      galaxies,
      conquestFile("g1", minutesAgo(5)),
    );
    expect(c?.kind).toBe("conquest");
    expect(c?.title).toBe("The Rim");
  });

  it("offers the conquest when it was played after the run", () => {
    const c = operationCandidate(
      run("Kappa Reach", minutesAgo(60)),
      galaxies,
      conquestFile("g1", minutesAgo(5)),
    );
    expect(c?.kind).toBe("conquest");
  });

  it("offers the run when it was played after the conquest", () => {
    const c = operationCandidate(
      run("Kappa Reach", minutesAgo(5)),
      galaxies,
      conquestFile("g1", minutesAgo(60)),
    );
    expect(c?.kind).toBe("warpath");
  });

  it("offers the run on a tie", () => {
    const c = operationCandidate(
      run("Kappa Reach", minutesAgo(5)),
      galaxies,
      conquestFile("g1", minutesAgo(5)),
    );
    expect(c?.kind).toBe("warpath");
  });

  it("leaves out a finished conquest, so a run in progress is offered", () => {
    const c = operationCandidate(
      run("Kappa Reach", minutesAgo(60)),
      galaxies,
      conquestFile("g1", minutesAgo(5), "won"),
    );
    expect(c?.kind).toBe("warpath");
  });
});

function lobby(over: Partial<LobbySnapshot> = {}): LobbySnapshot {
  return {
    myUsername: "Zephyr",
    currentBattle: 7,
    battles: {
      "7": { host: "Autohost", title: "[A] Team Game", engine: "spring" },
    },
    users: { Autohost: { status: { ingame: true } } },
    ...over,
  };
}

describe("battleCandidate", () => {
  it("offers nothing for an Open Annihilation battle, which has no room", () => {
    const state = lobby();
    const id = String(state.currentBattle);
    state.battles[id] = { ...state.battles[id], engine: "Open Annihilation" };
    expect(battleCandidate(state, NOW)).toBeUndefined();
  });

  it("finds nothing when logged out", () => {
    expect(battleCandidate(null, NOW)).toBeUndefined();
  });

  it("finds nothing when connected but not in a battle", () => {
    expect(
      battleCandidate(lobby({ currentBattle: null }), NOW),
    ).toBeUndefined();
  });

  it("finds nothing while the host is still in the lobby", () => {
    const state = lobby({ users: { Autohost: { status: { ingame: false } } } });
    expect(battleCandidate(state, NOW)).toBeUndefined();
  });

  it("finds nothing when we are the host", () => {
    // Hosting means we start the match from the battle room, not rejoin it.
    const state = lobby({
      myUsername: "Autohost",
      users: { Autohost: { status: { ingame: true } } },
    });
    expect(battleCandidate(state, NOW)).toBeUndefined();
  });

  it("offers the match the host is already in, as a closing window", () => {
    const c = battleCandidate(lobby(), NOW);
    expect(c?.title).toBe("[A] Team Game");
    expect(c?.detail).toBe("Match in progress · hosted by Autohost");
    expect(c?.to).toBe("/battle");
    expect(c?.touchedAt).toBe(NOW);
    expect(c?.expiresAt).toBe("soon");
  });
});

function preset(over: Partial<SkirmishPreset>): SkirmishPreset {
  return {
    id: "p1",
    name: "Duel",
    gameName: "Beyond All Reason",
    mapName: "Comet Catcher",
    participants: [],
    startPosType: 2,
    modOptionValues: {},
    createdAt: minutesAgo(500),
    lastUsedAt: minutesAgo(500),
    ...over,
  };
}

function draft(over: Partial<StoredSkirmishDraft> = {}): StoredSkirmishDraft {
  return {
    ...defaultSkirmishDraft,
    gameName: "Beyond All Reason",
    mapName: "Supreme Isthmus",
    ...over,
  };
}

/** The draft as an install that predates the stamp holds it: set up, unstamped. */
const unstamped = draft();

describe("skirmishCandidate", () => {
  it("finds nothing on a fresh install", () => {
    expect(skirmishCandidate(defaultSkirmishDraft, [])).toBeUndefined();
  });

  it("offers the working draft, named by its map and game", () => {
    const c = skirmishCandidate(draft({ touchedAt: NOW - 60_000 }), []);
    expect(c?.title).toBe("Supreme Isthmus");
    expect(c?.detail).toBe("Beyond All Reason");
    expect(c?.to).toBe("/play/skirmish");
    expect(c?.touchedAt).toBe(NOW - 60_000);
  });

  it("prefers the draft to the preset you last loaded", () => {
    // The point of the whole change: ten minutes of tweaking beats the name of
    // whatever preset the setup started from, even a preset used since.
    const c = skirmishCandidate(draft({ touchedAt: NOW - 5_400_000 }), [
      preset({ name: "Duel", lastUsedAt: minutesAgo(9) }),
    ]);
    expect(c?.title).toBe("Supreme Isthmus");
  });

  it("offers the most recently used preset when the draft is unstamped", () => {
    // An install upgraded into the stamp has a draft with no `touchedAt`, and it
    // must not rank as epoch zero or as now. It is not offered at all until the
    // setup screen next writes, so the old preset answer stands for one visit.
    const c = skirmishCandidate(unstamped, [
      preset({ id: "old", name: "Old", lastUsedAt: minutesAgo(90) }),
      preset({ id: "new", name: "New", lastUsedAt: minutesAgo(9) }),
    ]);
    expect(c?.title).toBe("New");
    expect(c?.detail).toBe("Beyond All Reason on Comet Catcher");
    expect(c?.to).toBe("/play/skirmish");
  });

  it("finds nothing when an unstamped draft is all there is", () => {
    expect(skirmishCandidate(unstamped, [])).toBeUndefined();
  });

  it("skips a draft whose stamp is not a number", () => {
    // Settings are JSON on disk, so a null or a string can arrive here, and a
    // NaN would be dropped silently by the ranking rather than falling back.
    const broken = draft({ touchedAt: Number.NaN });
    expect(skirmishCandidate(broken, [preset({})])?.title).toBe("Duel");
  });

  it("skips a stamped draft that names no map yet", () => {
    // The map and game are the whole card, so a stamped but empty draft is worse
    // than the preset it would displace.
    const empty = draft({ mapName: "", touchedAt: NOW - 1000 });
    expect(skirmishCandidate(empty, [preset({})])?.title).toBe("Duel");
  });

  it("names the game without its version (#5080)", () => {
    // The archive's name, version and all, is what the draft holds. A pull
    // request build's hash was longer than the game's own name.
    const c = skirmishCandidate(
      draft({
        gameName: "Beyond All Reason pr-8942-30929-09be885",
        touchedAt: NOW - 1000,
      }),
      [],
    );
    expect(c?.detail).toBe("Beyond All Reason");
    const p = skirmishCandidate(unstamped, [
      preset({ gameName: "Beyond All Reason test-30018-d71d659" }),
    ]);
    expect(p?.detail).toBe("Beyond All Reason on Comet Catcher");
  });

  it("carries the map, for the hero to draw its minimap", () => {
    expect(
      skirmishCandidate(draft({ touchedAt: NOW - 1000 }), [])?.mapName,
    ).toBe("Supreme Isthmus");
    expect(skirmishCandidate(unstamped, [preset({})])?.mapName).toBe(
      "Comet Catcher",
    );
  });

  it("skips a preset whose timestamp did not parse", () => {
    expect(
      skirmishCandidate(unstamped, [preset({ lastUsedAt: "" })]),
    ).toBeUndefined();
  });
});

describe("updateCandidate", () => {
  it("offers the available update, naming both versions", () => {
    const c = updateCandidate(
      { version: "1.12.0", date: minutesAgo(60) },
      "1.11.1",
    );
    expect(c?.title).toBe("Coilbox 1.12.0");
    expect(c?.detail).toBe("You have 1.11.1");
    expect(c?.to).toBe("/settings/updates");
  });

  it("offers nothing when there is no update", () => {
    expect(updateCandidate(null, "1.11.1")).toBeUndefined();
  });

  it("ranks on the release date, not on when the check found it", () => {
    // The whole reason the date is read off the manifest. Detection time is
    // always this session, which would pin the card to the top of the page
    // every launch until it was installed.
    const c = updateCandidate(
      { version: "1.12.0", date: minutesAgo(60) },
      "1.11.1",
    );
    expect(c?.touchedAt).toBe(NOW - 60 * 60_000);
  });

  it("waits indefinitely, so it never pre-empts a rejoinable battle", () => {
    expect(
      updateCandidate({ version: "1.12.0", date: minutesAgo(1) }, "1.11.1")
        ?.expiresAt,
    ).toBeUndefined();
  });

  it("offers nothing when the manifest carried no date", () => {
    // Nothing to rank on. The topbar badge is the surface that always shows an
    // update, so there is no need to invent a timestamp for this one.
    expect(updateCandidate({ version: "1.12.0" }, "1.11.1")).toBeUndefined();
  });

  it("offers nothing when the date did not parse", () => {
    expect(
      updateCandidate({ version: "1.12.0", date: "soon" }, "1.11.1"),
    ).toBeUndefined();
  });

  it("still offers when the running version is not known yet", () => {
    const c = updateCandidate(
      { version: "1.12.0", date: minutesAgo(60) },
      null,
    );
    expect(c?.detail).toBe("Ready to install");
  });
});

// --- Collection --------------------------------------------------------------

const emptySources: ResumeSources = {
  runs: {},
  campaigns: [],
  progress: noProgress,
  galaxies: [],
  conquests: noConquests,
  lobby: null,
  draft: defaultSkirmishDraft,
  presets: [],
  update: null,
  installedVersion: null,
};

describe("startCandidate", () => {
  const { campaign: coreWar } = campaign("c1", "Core War");
  const named = (missionAt: number) =>
    ({
      status: "ok",
      campaign: coreWar,
      mission: coreWar.missions[missionAt],
    }) as const;
  const completed = (ids: string[]): ProgressFile =>
    progressOf({
      c1: { completedMissionIds: ids, updatedAt: minutesAgo(5) },
    });

  it("is nothing for a profile with no start key", () => {
    expect(startCandidate({ status: "none" }, noProgress, NOW)).toBeUndefined();
  });

  it("is nothing when the profile names something that is not bundled", () => {
    // The health panel says why. The home page just draws what it always drew.
    expect(
      startCandidate({ status: "problem", issue: "nope" }, noProgress, NOW),
    ).toBeUndefined();
  });

  it("is nothing when the progress file cannot be read", () => {
    // Nothing says the mission is unfinished, so the card does not claim it.
    expect(startCandidate(named(0), null, NOW)).toBeUndefined();
  });

  it("offers the mission on a fresh install", () => {
    const c = startCandidate(named(0), noProgress, NOW);
    expect(c?.kind).toBe("start");
    expect(c?.title).toBe("Core War");
    expect(c?.detail).toBe("Landfall");
    expect(c?.to).toBe("/campaign/c1/m1");
    expect(c?.start?.mission.id).toBe("m1");
  });

  it("stays while the mission has been tried and not finished", () => {
    const progress: ProgressFile = progressOf({
      c1: {
        completedMissionIds: [],
        lastPlayedMissionId: "m1",
        updatedAt: minutesAgo(5),
      },
    });
    expect(startCandidate(named(0), progress, NOW)).toBeDefined();
  });

  it("goes once the mission is finished", () => {
    expect(startCandidate(named(0), completed(["m1"]), NOW)).toBeUndefined();
  });

  it("waits on the named mission, not on the campaign's first", () => {
    expect(startCandidate(named(1), completed(["m1"]), NOW)).toBeDefined();
    expect(
      startCandidate(named(1), completed(["m1", "m2"]), NOW),
    ).toBeUndefined();
  });
});

describe("startCandidate, for a scenario", () => {
  const scenario = {
    id: "s1",
    name: "First Steps",
    setup: { gameName: "Ironhold 1.2", mapName: "Red Comet" },
  } as Scenario;
  const named = { status: "scenario", scenario } as const;

  it("offers the scenario on a fresh install", () => {
    const c = startCandidate(named, noProgress, NOW);
    expect(c?.kind).toBe("start");
    expect(c?.title).toBe("First Steps");
    expect(c?.detail).toBe("Ironhold 1.2 · Red Comet");
    // The Campaigns page, with this scenario selected.
    expect(c?.to).toBe("/campaign?scenario=s1");
    expect(c?.startScenario).toBe(scenario);
    expect(c?.start).toBeUndefined();
  });

  it("stays while some other scenario has been won", () => {
    expect(
      startCandidate(named, noProgress, NOW, { other: minutesAgo(5) }),
    ).toBeDefined();
  });

  it("goes once the scenario is won", () => {
    expect(
      startCandidate(named, noProgress, NOW, { s1: minutesAgo(5) }),
    ).toBeUndefined();
  });

  it("leaves a campaign start alone, whatever has been won", () => {
    // The unchanged case: the wins record is not read for a campaign mission.
    const { campaign: coreWar } = campaign("c1", "Core War");
    const mission = {
      status: "ok",
      campaign: coreWar,
      mission: coreWar.missions[0],
    } as const;
    expect(
      startCandidate(mission, noProgress, NOW, { c1: "x", m1: "x" }),
    ).toEqual(startCandidate(mission, noProgress, NOW));
  });
});

describe("namesStartScenario", () => {
  it("is false with no start, and with a campaign start", () => {
    // Neither reads the scenario list, so the home page loads what it did.
    expect(namesStartScenario(undefined)).toBe(false);
    expect(namesStartScenario(null)).toBe(false);
    expect(namesStartScenario({ campaign: "c1", mission: "m1" })).toBe(false);
    expect(namesStartScenario("s1")).toBe(false);
  });

  it("is true once a scenario is named, even a badly written one", () => {
    // A bad id still has to reach the resolver to be reported.
    expect(namesStartScenario({ scenario: "s1" })).toBe(true);
    expect(namesStartScenario({ scenario: 3 })).toBe(true);
  });
});

describe("withStart", () => {
  const start: ResumeCandidate = {
    ...waiting("start", NOW),
    kind: "start",
    to: "/campaign/c1/m1",
  };

  it("hands the ranked list back untouched when there is no start card", () => {
    // What keeps a profile with no `start` key, and plain coilbox, exactly as
    // they were: the same array, not an equal one.
    const ranked = [waiting("a", NOW), waiting("b", NOW - 1)];
    expect(withStart(ranked, undefined)).toBe(ranked);
  });

  it("puts the start card ahead of everything, however recent", () => {
    const ranked = [closing("battle", NOW, "soon"), waiting("a", NOW)];
    expect(ids(withStart(ranked, start))).toEqual(["start", "battle", "a"]);
  });

  it("drops a campaign card for the same mission", () => {
    const same = { ...waiting("campaign:c1", NOW), to: "/campaign/c1/m1" };
    const other = { ...waiting("campaign:c2", NOW), to: "/campaign/c2/m1" };
    expect(ids(withStart([same, other], start))).toEqual([
      "start",
      "campaign:c2",
    ]);
  });
});

describe("startCopy", () => {
  it("keeps the card's own words when nothing is missing", () => {
    expect(startCopy([])).toEqual({ action: "Start mission", detail: null });
  });

  it("names the one thing to download", () => {
    expect(startCopy([{ kind: "map", name: "Red Comet" }])).toEqual({
      action: "Download and start",
      detail: "Download Red Comet first",
    });
  });

  it("names the game and the map together", () => {
    expect(
      startCopy([
        { kind: "game", name: "Ironhold 1.2" },
        { kind: "map", name: "Red Comet" },
      ]).detail,
    ).toBe("Download Ironhold 1.2 and Red Comet first");
  });

  it("says the engine in words, since a campaign does not name one", () => {
    expect(startCopy([{ kind: "engine", name: "" }]).detail).toBe(
      "Download the engine first",
    );
  });
});

/** A save card with the fields `saveCandidate` reads. */
function saveCard(
  key: string,
  over: {
    modifiedMs?: number;
    title?: string;
    mapName?: string;
    seconds?: number;
    sides?: SaveSide[];
    youTeam?: number;
  } = {},
) {
  const {
    modifiedMs = NOW,
    title = "Tumult",
    mapName = "Tumult",
    seconds,
    sides = [{ name: "Tom", ai: false, team: 0, allyTeam: 0, side: "Loz" }],
    youTeam = 0,
  } = over;
  const entry = {
    save: {
      filename: `${key}.ssf`,
      path: `/saves/${key}.ssf`,
      sizeBytes: 10,
      modifiedMs,
      mapName,
      sides,
      youTeam,
    },
    folder: "/saves",
    ...(seconds !== undefined && {
      record: {
        path: `/saves/${key}.ssf`,
        sizeBytes: 10,
        modifiedMs,
        seconds,
        matchId: key,
        kind: "skirmish" as const,
        screen: "/play/skirmish",
        engineVersion: "2025.06.1",
      },
    }),
  };
  return { key, title, newest: entry, saves: [entry] };
}

/** What Resume does for each key: start it now. */
function ready(...keys: string[]): ReadonlyMap<string, SaveResume> {
  const engine = { executable: "/e", dataDir: "/saves" } as PlayTarget;
  return new Map(keys.map((k) => [k, { kind: "ready", engine }]));
}

describe("saveCandidate", () => {
  it("is nothing with no saves", () => {
    expect(saveCandidate([], new Map())).toBeUndefined();
  });

  it("offers a lone save that can resume", () => {
    const c = saveCandidate(
      [
        saveCard("a", {
          modifiedMs: NOW - 5 * 60_000,
          seconds: 2400,
          mapName: "Tumult",
        }),
      ],
      ready("a"),
    );
    expect(c).toMatchObject({
      id: "save:a",
      kind: "save",
      title: "Tumult",
      detail: "Loz · 40 min",
      mapName: "Tumult",
      touchedAt: NOW - 5 * 60_000,
      to: "/play/savegames?save=a",
    });
  });

  it("links to the save by its key, encoded", () => {
    const c = saveCandidate([saveCard("match:abc 1")], ready("match:abc 1"));
    expect(c?.to).toBe("/play/savegames?save=match%3Aabc+1");
  });

  it("takes the title a campaign save's card has", () => {
    const c = saveCandidate(
      [saveCard("a", { title: "Landfall", mapName: "Tumult" })],
      ready("a"),
    );
    expect(c?.title).toBe("Landfall");
    expect(c?.mapName).toBe("Tumult");
  });

  it("passes over a newest save that needs a download for the next newest", () => {
    const resumes = new Map<string, SaveResume>([
      ...ready("older"),
      ["newest", { kind: "needs", needs: [], canDownload: true }],
    ]);
    const c = saveCandidate(
      [
        saveCard("newest", { modifiedMs: NOW }),
        saveCard("older", { modifiedMs: NOW - 60_000 }),
      ],
      resumes,
    );
    expect(c?.id).toBe("save:older");
  });

  it("is nothing when every save needs a download", () => {
    const resumes = new Map<string, SaveResume>([
      ["a", { kind: "needs", needs: [], canDownload: true }],
    ]);
    expect(saveCandidate([saveCard("a")], resumes)).toBeUndefined();
  });

  it("is nothing for a save whose engine is still being checked", () => {
    const resumes = new Map<string, SaveResume>([["a", { kind: "checking" }]]);
    expect(saveCandidate([saveCard("a")], resumes)).toBeUndefined();
  });

  it("passes over a game the player only watched, which Resume cannot start", () => {
    // `decideResume` answers `watched` for these, so Home follows it rather than
    // offering a Resume that does nothing.
    const watched = saveCard("w", {
      youTeam: -1,
      sides: [{ name: "Bot", ai: true, team: 0, allyTeam: 0 }],
    });
    const resumes = new Map<string, SaveResume>([["w", { kind: "watched" }]]);
    expect(saveCandidate([watched], resumes)).toBeUndefined();
  });

  it("says Watching for a watched game, as the card on the page does", () => {
    const watched = saveCard("w", {
      youTeam: -1,
      seconds: 600,
      sides: [{ name: "Bot", ai: true, team: 0, allyTeam: 0 }],
    });
    expect(saveCandidate([watched], ready("w"))?.detail).toBe(
      "Watching · 10 min",
    );
  });

  it("skips a save whose file gives no time", () => {
    expect(
      saveCandidate([saveCard("a", { modifiedMs: 0 })], ready("a")),
    ).toBeUndefined();
  });

  it("goes first only when newer than everything else", () => {
    const sources = (savedMinutesAgo: number): ResumeSources => ({
      ...emptySources,
      campaigns: [campaign("c1", "Core War")],
      progress: progressOf({
        c1: {
          completedMissionIds: [],
          lastPlayedMissionId: "m1",
          updatedAt: minutesAgo(30),
        },
      }),
      saves: [saveCard("a", { modifiedMs: NOW - savedMinutesAgo * 60_000 })],
      saveResumes: ready("a"),
    });
    const kinds = (m: number) =>
      rankCandidates(collectCandidates(sources(m), NOW), NOW).map(
        (c) => c.kind,
      );
    // Newer than the campaign mission, so first.
    expect(kinds(5)).toEqual(["save", "campaign"]);
    // Older, so after it.
    expect(kinds(90)).toEqual(["campaign", "save"]);
  });
});

describe("collectCandidates", () => {
  it("finds nothing on a fresh install, with every source absent", () => {
    expect(collectCandidates(emptySources, NOW)).toEqual([]);
  });

  it("skips only the absent sources", () => {
    const sources: ResumeSources = {
      ...emptySources,
      runs: run("Kappa Reach", minutesAgo(30)),
      presets: [preset({ lastUsedAt: minutesAgo(120) })],
    };
    expect(collectCandidates(sources, NOW).map((c) => c.kind)).toEqual([
      "warpath",
      "skirmish",
    ]);
  });

  it("builds one candidate per source in a fixed order", () => {
    const sources: ResumeSources = {
      runs: run("Kappa Reach", minutesAgo(30)),
      campaigns: [campaign("c1", "Core War")],
      progress: progressOf({
        c1: {
          completedMissionIds: [],
          lastPlayedMissionId: "m1",
          updatedAt: minutesAgo(30),
        },
      }),
      galaxies: [{ galaxy: { id: "g1", title: "The Rim" } }],
      conquests: conquestFile("g1", minutesAgo(30)),
      lobby: lobby(),
      draft: draft({ touchedAt: NOW - 30 * 60_000 }),
      presets: [],
      saves: [saveCard("a", { modifiedMs: NOW - 30 * 60_000 })],
      saveResumes: ready("a"),
      update: { version: "1.12.0", date: minutesAgo(30) },
      installedVersion: "1.11.1",
    };
    // Every disk-backed source is touched at the same moment on purpose: this is
    // the order that decides a tie, so it is asserted rather than assumed.
    expect(collectCandidates(sources, NOW).map((c) => c.kind)).toEqual([
      "battle",
      "warpath",
      "campaign",
      "skirmish",
      "save",
      "update",
    ]);
  });

  it("offers one card for a conquest and a run both in progress (#6366)", () => {
    const sources: ResumeSources = {
      ...emptySources,
      runs: run("Kappa Reach", minutesAgo(60)),
      galaxies: [{ galaxy: { id: "g1", title: "The Rim" } }],
      conquests: conquestFile("g1", minutesAgo(5)),
    };
    const candidates = collectCandidates(sources, NOW);
    expect(candidates.map((c) => c.kind)).toEqual(["conquest"]);
    expect(candidates[0].title).toBe("The Rim");
  });

  it("lets a fresh release outrank a run you have not touched in a while", () => {
    const ranked = rankCandidates(
      collectCandidates(
        {
          ...emptySources,
          runs: run("Kappa Reach", minutesAgo(4000)),
          update: { version: "1.12.0", date: minutesAgo(60) },
          installedVersion: "1.11.1",
        },
        NOW,
      ),
      NOW,
    );
    expect(ranked.map((c) => c.kind)).toEqual(["update", "warpath"]);
  });

  it("lets a run you played yesterday push a week-old release down", () => {
    // What "competes as a normal candidate" buys, and its cost: an update can be
    // pushed off the row entirely. The topbar badge is the guaranteed surface.
    const ranked = rankCandidates(
      collectCandidates(
        {
          ...emptySources,
          runs: run("Kappa Reach", minutesAgo(60)),
          update: { version: "1.12.0", date: minutesAgo(10080) },
          installedVersion: "1.11.1",
        },
        NOW,
      ),
      NOW,
    );
    expect(ranked.map((c) => c.kind)).toEqual(["warpath", "update"]);
  });

  it("keeps a rejoinable battle above an update released minutes ago", () => {
    // The battle's window shuts and the update's does not, so rule 2 applies
    // to the update exactly as it does to everything else.
    const ranked = rankCandidates(
      collectCandidates(
        {
          ...emptySources,
          lobby: lobby(),
          update: { version: "1.12.0", date: minutesAgo(1) },
          installedVersion: "1.11.1",
        },
        NOW,
      ),
      NOW,
    );
    expect(ranked.map((c) => c.kind)).toEqual(["battle", "update"]);
  });

  it("ranks the live battle over everything, then recency", () => {
    const sources: ResumeSources = {
      ...emptySources,
      lobby: lobby(),
      runs: run("Kappa Reach", minutesAgo(90)),
      presets: [preset({ lastUsedAt: minutesAgo(1) })],
    };
    const ranked = rankCandidates(collectCandidates(sources, NOW), NOW);
    expect(ranked.map((c) => c.kind)).toEqual([
      "battle",
      "skirmish",
      "warpath",
    ]);
  });

  it("ranks the skirmish on the draft's stamp, not the preset's", () => {
    // Issue #1011: a setup tweaked a minute ago, from a preset last opened a week
    // back, used to rank behind an hour-old run because only the preset had a
    // timestamp.
    const sources: ResumeSources = {
      ...emptySources,
      runs: run("Kappa Reach", minutesAgo(60)),
      draft: draft({ touchedAt: NOW - 60_000 }),
      presets: [preset({ lastUsedAt: minutesAgo(10_080) })],
    };
    const ranked = rankCandidates(collectCandidates(sources, NOW), NOW);
    expect(ranked.map((c) => c.kind)).toEqual(["skirmish", "warpath"]);
    expect(ranked[0].title).toBe("Supreme Isthmus");
  });
});

describe("skirmishCandidate under a game filter", () => {
  const draft = {
    ...defaultSkirmishDraft,
    gameName: "Other 1.0",
    mapName: "Map A",
    touchedAt: 1,
  };

  it("does not name a game the filter excludes", () => {
    filter.allowed = ["Allowed 1.0"];
    expect(skirmishCandidate(draft, [])).toBeUndefined();
    filter.allowed = null;
    expect(skirmishCandidate(draft, [])?.detail).toBe("Other");
  });
});
