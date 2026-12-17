import { describe, expect, it } from "vitest";
import type { Campaign, CampaignMission, ProgressFile } from "./model";
import {
  deletePlaythrough,
  missionAttempt,
  startPlaythrough,
  switchPlaythrough,
} from "./playthroughs";
import {
  activePlaythrough,
  campaignPlaythroughs,
  emptyProgressFile,
} from "./progress";

const NOW = "2026-12-17T12:00:00.000Z";

const campaign = {
  id: "c",
  missions: [
    { id: "m1" },
    { id: "side", skippable: true },
  ] as CampaignMission[],
} as Campaign;

/** Runs of campaign `c`: id, when last played, and the missions won. */
function fileOf(
  activeId: string,
  ...runs: [string, string, string[]?][]
): ProgressFile {
  return {
    ...emptyProgressFile(),
    campaigns: {
      c: {
        activeId,
        playthroughs: runs.map(([id, updatedAt, won]) => ({
          id,
          startedAt: updatedAt,
          updatedAt,
          completedMissionIds: won ?? [],
        })),
      },
    },
  };
}

const ids = (file: ProgressFile) =>
  campaignPlaythroughs(file, "c").map((p) => p.id);

describe("startPlaythrough", () => {
  it("adds one with no wins and makes it active", () => {
    const before = fileOf("a", ["a", "2026-01-01", ["m1"]]);
    const after = startPlaythrough(before, "c", "hard", NOW);

    expect(campaignPlaythroughs(after, "c")).toHaveLength(2);
    expect(activePlaythrough(after, "c")).toEqual({
      id: expect.any(String),
      startedAt: NOW,
      updatedAt: NOW,
      completedMissionIds: [],
      difficulty: "hard",
    });
    expect(ids(before)).toEqual(["a"]);
  });

  it("starts an unplayed campaign, with no difficulty when none was chosen", () => {
    const after = startPlaythrough(emptyProgressFile(), "c", undefined, NOW);

    expect(campaignPlaythroughs(after, "c")).toHaveLength(1);
    expect(activePlaythrough(after, "c")).not.toHaveProperty("difficulty");
  });
});

describe("switchPlaythrough", () => {
  const file = fileOf("a", ["a", "2026-01-01"], ["b", "2025-01-01"]);

  it("makes it active without changing when either was last played", () => {
    const after = switchPlaythrough(file, "c", "b");

    expect(activePlaythrough(after, "c")?.id).toBe("b");
    expect(campaignPlaythroughs(after, "c")).toEqual(
      campaignPlaythroughs(file, "c"),
    );
  });

  it("changes nothing for a playthrough the campaign does not have", () => {
    expect(switchPlaythrough(file, "c", "gone")).toBe(file);
    expect(switchPlaythrough(file, "other", "a")).toBe(file);
  });
});

describe("deletePlaythrough", () => {
  const three = fileOf(
    "a",
    ["a", "2026-03-01"],
    ["b", "2026-01-01"],
    ["d", "2026-02-01"],
  );

  it("removes one and leaves the active one alone", () => {
    const after = deletePlaythrough(three, campaign, "b", NOW);

    expect(ids(after)).toEqual(["a", "d"]);
    expect(activePlaythrough(after, "c")?.id).toBe("a");
  });

  it("makes the most recently played one active when the active one goes", () => {
    const after = deletePlaythrough(three, campaign, "a", NOW);

    expect(activePlaythrough(after, "c")?.id).toBe("d");
  });

  it("removes the campaign's entry with the last one", () => {
    const after = deletePlaythrough(
      fileOf("a", ["a", "2026-01-01"]),
      campaign,
      "a",
      NOW,
    );

    expect(after.campaigns).toEqual({});
    expect(after.finished).toEqual({});
  });

  it("changes nothing for a playthrough the campaign does not have", () => {
    expect(deletePlaythrough(three, campaign, "gone", NOW)).toBe(three);
  });

  it("leaves finished alone", () => {
    const file = {
      ...fileOf("a", ["a", "2026-01-01", ["m1"]]),
      finished: { c: "earlier" },
    };

    expect(deletePlaythrough(file, campaign, "a", NOW).finished).toEqual({
      c: "earlier",
    });
  });

  // Finished before `finished` existed, so nothing else records it.
  it("records a finish that only the deleted playthrough shows", () => {
    const file = fileOf("a", ["a", "2026-01-01"], ["b", "2025-01-01", ["m1"]]);

    expect(deletePlaythrough(file, campaign, "b", NOW).finished).toEqual({
      c: NOW,
    });
    expect(deletePlaythrough(file, campaign, "a", NOW).finished).toEqual({});
  });
});

describe("missionAttempt", () => {
  const attempt = (playthroughId?: string) => ({
    mode: "campaign" as const,
    campaignId: "c",
    missionId: "m1",
    ...(playthroughId ? { playthroughId } : {}),
  });
  const match = missionAttempt("c", "m1", "a");

  it("keeps the active playthrough's and those with no id", () => {
    expect(match(attempt("a"))).toBe(true);
    expect(match(attempt())).toBe(true);
    expect(match(attempt("b"))).toBe(false);
  });

  it("keeps only those with no id when there is no playthrough", () => {
    const none = missionAttempt("c", "m1", undefined);

    expect(none(attempt())).toBe(true);
    expect(none(attempt("a"))).toBe(false);
  });

  it("drops another mission, campaign or mode", () => {
    expect(match({ ...attempt("a"), missionId: "m2" })).toBe(false);
    expect(match({ ...attempt("a"), campaignId: "other" })).toBe(false);
    expect(match({ ...attempt("a"), mode: "skirmish" })).toBe(false);
  });
});
