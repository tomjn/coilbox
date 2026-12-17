import { describe, expect, it } from "vitest";
import type { Campaign, CampaignMission, ProgressFile } from "./model";
import {
  activePlaythrough,
  campaignPlaythroughs,
  emptyProgressFile,
  readProgressFile,
} from "./progress";
import {
  applyDefeat,
  applyVictory,
  campaignFinished,
  chooseDifficulty,
  nextAvailableMission,
  recordEarlierFinishes,
  recordFinished,
  runDifficulty,
} from "./results";
import { campaignLock } from "./unlock";

function mission(id: string, skippable = false): CampaignMission {
  return {
    id,
    title: id,
    briefing: "",
    objectives: [],
    snapshot: {} as CampaignMission["snapshot"],
    disabledUnits: [],
    skippable,
  };
}

function campaign(missions: CampaignMission[]): Campaign {
  return {
    schemaVersion: 1,
    id: "c",
    type: "ta",
    title: "C",
    description: "",
    missions,
    createdAt: "",
    updatedAt: "",
  };
}

const empty = emptyProgressFile();
const NOW = "2026-07-04T00:00:00.000Z";

/** A file whose campaign `c` has one playthrough holding `record`. */
function played(record: object): ProgressFile {
  return readProgressFile(JSON.stringify({ campaigns: { c: record } }));
}

const active = (file: ProgressFile) => activePlaythrough(file, "c");

/** The fields a playthrough the transitions started carries. */
const started = { id: expect.any(String), startedAt: NOW };

describe("applyVictory", () => {
  it("adds the mission to a fresh campaign entry and marks it last-played", () => {
    const next = applyVictory(empty, "c", "a", NOW);
    expect(active(next)).toEqual({
      ...started,
      completedMissionIds: ["a"],
      lastPlayedMissionId: "a",
      updatedAt: NOW,
    });
  });

  it("dedupes an already-completed mission", () => {
    const file = played({ completedMissionIds: ["a"], updatedAt: "" });
    const next = applyVictory(file, "c", "a", NOW);
    expect(active(next)?.completedMissionIds).toEqual(["a"]);
    expect(active(next)?.lastPlayedMissionId).toBe("a");
  });

  it("appends a new win without touching earlier completions", () => {
    const file = played({ completedMissionIds: ["a"], updatedAt: "" });
    const next = applyVictory(file, "c", "b", NOW);
    expect(active(next)?.completedMissionIds).toEqual(["a", "b"]);
  });

  // Issue #5294.
  it("saves a won mission's vars over the saved ones, keeping the rest", () => {
    const file = played({
      completedMissionIds: [],
      updatedAt: "",
      vars: { a: 1, b: 2 },
    });
    const next = applyVictory(file, "c", "m", NOW, { b: 5, c: 3 });
    expect(active(next)?.vars).toEqual({ a: 1, b: 5, c: 3 });
  });

  it("adds no vars key to a run that carries none", () => {
    expect(active(applyVictory(empty, "c", "a", NOW, {}))).not.toHaveProperty(
      "vars",
    );
  });

  it("does not mutate the input document", () => {
    const file = played({ completedMissionIds: ["a"], updatedAt: "" });
    applyVictory(file, "c", "b", NOW);
    expect(active(file)?.completedMissionIds).toEqual(["a"]);
  });
});

describe("writing to a campaign with several playthroughs", () => {
  const playthrough = (id: string) => ({
    id,
    startedAt: "",
    completedMissionIds: [],
    updatedAt: "",
  });
  const file: ProgressFile = {
    ...empty,
    campaigns: {
      c: { activeId: "y", playthroughs: ["x", "y"].map(playthrough) },
    },
  };

  it.each([
    ["a win", applyVictory(file, "c", "a", NOW)],
    ["a loss", applyDefeat(file, "c", "a", NOW)],
    ["a difficulty", chooseDifficulty(file, "c", "hard", NOW)],
  ])("records %s on the active one only", (_, next) => {
    expect(next.campaigns.c.activeId).toBe("y");
    expect(next.campaigns.c.playthroughs[0]).toEqual(playthrough("x"));
    expect(next.campaigns.c.playthroughs[1].updatedAt).toBe(NOW);
  });
});

describe("applyDefeat", () => {
  it("records last-played without changing completions", () => {
    const file = played({ completedMissionIds: ["a"], updatedAt: "" });
    const next = applyDefeat(file, "c", "b", NOW);
    expect(active(next)).toEqual({
      id: "c",
      startedAt: "",
      completedMissionIds: ["a"],
      lastPlayedMissionId: "b",
      updatedAt: NOW,
    });
  });

  it("creates an empty entry for a never-played campaign", () => {
    const next = applyDefeat(empty, "c", "a", NOW);
    expect(active(next)).toEqual({
      ...started,
      completedMissionIds: [],
      lastPlayedMissionId: "a",
      updatedAt: NOW,
    });
  });
});

/** Issue #2220. The difficulty belongs to the run, so progress is where it lives. */
describe("the run's difficulty", () => {
  const easyRun = played({
    completedMissionIds: ["a"],
    difficulty: "easy",
    updatedAt: "",
  });

  it("is nothing for a run nobody has set one on", () => {
    expect(runDifficulty(empty, "c")).toBeUndefined();
    expect(
      runDifficulty(applyVictory(empty, "c", "a", NOW), "c"),
    ).toBeUndefined();
  });

  it("is the level the run recorded", () => {
    expect(runDifficulty(easyRun, "c")).toBe("easy");
  });

  // Progress is opaque JSON read back without validation, so a level this build
  // cannot rank has to read as no choice rather than reach the engine.
  it("is nothing for a level this build cannot rank", () => {
    const file = played({
      completedMissionIds: [],
      difficulty: "nightmare",
      updatedAt: "",
    });

    expect(runDifficulty(file, "c")).toBeUndefined();
  });

  it("records a choice on a campaign that has never been played", () => {
    const next = chooseDifficulty(empty, "c", "hard", NOW);

    expect(active(next)).toEqual({
      ...started,
      completedMissionIds: [],
      difficulty: "hard",
      updatedAt: NOW,
    });
  });

  // A player who finds mission 4 too hard drops the level mid-run. What they
  // already beat, they beat.
  it("changes the level without disturbing what was already won", () => {
    const next = chooseDifficulty(easyRun, "c", "hard", NOW);

    expect(active(next)?.difficulty).toBe("hard");
    expect(active(next)?.completedMissionIds).toEqual(["a"]);
  });

  it("survives a win and a loss", () => {
    expect(active(applyVictory(easyRun, "c", "b", NOW))?.difficulty).toBe(
      "easy",
    );
    expect(active(applyDefeat(easyRun, "c", "b", NOW))?.difficulty).toBe(
      "easy",
    );
  });

  it("does not mutate the input document", () => {
    chooseDifficulty(easyRun, "c", "hard", NOW);

    expect(active(easyRun)?.difficulty).toBe("easy");
  });
});

describe("nextAvailableMission", () => {
  it("returns the mission unlocked by a win", () => {
    const c = campaign([mission("a"), mission("b"), mission("c")]);
    const after = active(applyVictory(empty, "c", "a", NOW));
    const next = nextAvailableMission(c, after, "a");
    expect(next?.id).toBe("b");
  });

  it("returns null after the last mission (campaign complete)", () => {
    const c = campaign([mission("a"), mission("b")]);
    const after = active(
      applyVictory(applyVictory(empty, "c", "a", NOW), "c", "b", NOW),
    );
    expect(nextAvailableMission(c, after, "b")).toBeNull();
  });

  it("only looks forward in play order", () => {
    // b is skippable so it stays available; after winning c, the next available
    // mission later in order is none (b is earlier), so campaign continues past c.
    const c = campaign([mission("a"), mission("b", true), mission("c", true)]);
    const after = active(applyVictory(empty, "c", "c", NOW));
    // Nothing after index 2 -> null.
    expect(nextAvailableMission(c, after, "c")).toBeNull();
  });
});

describe("a result for a playthrough that is not the active one", () => {
  const file: ProgressFile = {
    ...emptyProgressFile(),
    campaigns: {
      c: {
        activeId: "new",
        playthroughs: ["old", "new"].map((id) => ({
          id,
          startedAt: "",
          updatedAt: "",
          completedMissionIds: [],
        })),
      },
    },
  };
  const completed = (next: ProgressFile) =>
    campaignPlaythroughs(next, "c").map((p) => p.completedMissionIds);

  it("goes to the named one and leaves the active one active", () => {
    const next = applyVictory(file, "c", "m1", NOW, undefined, "old");

    expect(completed(next)).toEqual([["m1"], []]);
    expect(activePlaythrough(next, "c")?.id).toBe("new");
    expect(
      activePlaythrough(applyDefeat(file, "c", "m1", NOW, "old"), "c")?.id,
    ).toBe("new");
  });

  it("can finish the campaign", () => {
    const story = {
      id: "c",
      missions: [{ id: "m1" }],
    } as Campaign;
    const next = applyVictory(file, "c", "m1", NOW, undefined, "old");

    expect(recordFinished(next, story, NOW).finished).toEqual({});
    expect(recordFinished(next, story, NOW, "old").finished).toEqual({
      c: NOW,
    });
  });
});

describe("recordFinished", () => {
  const story = campaign([mission("a"), mission("b"), mission("side", true)]);

  it("is written on the win that finishes the campaign, by lineage", () => {
    const won = applyVictory(applyVictory(empty, "c", "a", NOW), "c", "b", NOW);
    expect(recordFinished(won, story, NOW).finished).toEqual({ c: NOW });
    expect(
      recordFinished(won, { ...story, lineageId: "first" }, NOW).finished,
    ).toEqual({ first: NOW });
  });

  it("is written when only a skippable mission is left", () => {
    const won = applyVictory(applyVictory(empty, "c", "a", NOW), "c", "b", NOW);
    expect(campaignFinished(story, active(won))).toBe(true);
    expect(recordFinished(won, story, NOW).finished).toEqual({ c: NOW });
  });

  it("is not written while a mission that is not skippable is left", () => {
    const won = applyVictory(empty, "c", "a", NOW);
    expect(recordFinished(won, story, NOW).finished).toEqual({});
  });

  it("is written once and never changed", () => {
    const file: ProgressFile = {
      ...played({ completedMissionIds: ["a", "b"], updatedAt: "" }),
      finished: { c: "earlier" },
    };
    expect(recordFinished(file, story, NOW).finished).toEqual({ c: "earlier" });
  });

  it("survives every other transition", () => {
    const file: ProgressFile = { ...empty, finished: { c: "earlier" } };
    expect(applyVictory(file, "c", "a", NOW).finished).toEqual(file.finished);
    expect(applyDefeat(file, "c", "a", NOW).finished).toEqual(file.finished);
    expect(chooseDifficulty(file, "c", "hard", NOW).finished).toEqual(
      file.finished,
    );
  });

  it("never counts a campaign with no missions as finished", () => {
    expect(campaignFinished(campaign([]), undefined)).toBe(false);
  });
});

describe("a finished campaign that gains a Ready mission (issue #6214)", () => {
  const coming: CampaignMission = {
    ...mission("b"),
    release: { status: "soon", players: "locked" },
  };
  const before = campaign([mission("a"), coming]);
  const after = campaign([mission("a"), mission("b")]);
  const sequel: Campaign = {
    ...campaign([mission("s")]),
    id: "d",
    requires: [{ id: "c", title: "C" }],
  };
  const lockAfter = (file: ProgressFile) =>
    campaignLock(
      sequel,
      [
        { campaign: after, source: "local" },
        { campaign: sequel, source: "local" },
      ],
      file,
    );
  const won = played({ completedMissionIds: ["a"], updatedAt: "" });

  it("offers the new mission and keeps what it unlocked", () => {
    const file = recordFinished(won, before, NOW);
    expect(campaignFinished(after, active(file))).toBe(false);
    expect(nextAvailableMission(after, active(file), "a")?.id).toBe("b");
    expect(lockAfter(file)).toBeNull();
  });

  it("does the same for a finish saved before `finished` existed", () => {
    expect(lockAfter(won)).not.toBeNull();
    const file = recordEarlierFinishes(won, [before, sequel], NOW);
    expect(file.finished).toEqual({ c: NOW });
    expect(lockAfter(file)).toBeNull();
  });

  it("returns the same file when there is nothing to record", () => {
    expect(recordEarlierFinishes(won, [after, sequel], NOW)).toBe(won);
    const recorded = recordEarlierFinishes(won, [before], NOW);
    expect(recordEarlierFinishes(recorded, [before], NOW)).toBe(recorded);
  });

  it("looks at every playthrough, not only the active one", () => {
    const run = (id: string, completedMissionIds: string[]) => ({
      id,
      startedAt: "",
      completedMissionIds,
      updatedAt: "",
    });
    const playthroughs = [run("old", ["a"]), run("new", [])];
    const file: ProgressFile = {
      ...empty,
      campaigns: { c: { activeId: "new", playthroughs } },
    };
    expect(recordEarlierFinishes(file, [before], NOW).finished).toEqual({
      c: NOW,
    });
  });
});
