import { describe, expect, it } from "vitest";
import type { Campaign, CampaignMission, CampaignProgress } from "./model";
import {
  activePlaythrough,
  emptyProgressFile,
  missionStates,
  readProgressFile,
  resumeMissionId,
} from "./progress";
import { campaignFinished } from "./results";

/** Build a minimal mission with only the fields `missionStates` reads. */
function mission(id: string, skippable = false): CampaignMission {
  return {
    id,
    title: id,
    briefing: "",
    objectives: [],
    // The snapshot shape is irrelevant to progress derivation.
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

function progress(
  completed: string[],
  lastPlayedMissionId?: string,
): CampaignProgress {
  return { completedMissionIds: completed, lastPlayedMissionId, updatedAt: "" };
}

describe("missionStates", () => {
  it("with empty progress unlocks only the first mission", () => {
    const c = campaign([mission("a"), mission("b"), mission("c")]);
    const states = missionStates(c, undefined);
    expect(states.get("a")).toBe("available");
    expect(states.get("b")).toBe("locked");
    expect(states.get("c")).toBe("locked");
  });

  it("unlocks the next mission once the previous is complete", () => {
    const c = campaign([mission("a"), mission("b"), mission("c")]);
    const states = missionStates(c, progress(["a"]));
    expect(states.get("a")).toBe("complete");
    expect(states.get("b")).toBe("available");
    expect(states.get("c")).toBe("locked");
  });

  it("marks every mission complete when all are done", () => {
    const c = campaign([mission("a"), mission("b"), mission("c")]);
    const states = missionStates(c, progress(["a", "b", "c"]));
    expect([...states.values()]).toEqual(["complete", "complete", "complete"]);
  });

  it("lets a skippable mission carry availability past an unfinished one", () => {
    // a available -> b skippable is available -> c skippable is available too.
    const c = campaign([mission("a"), mission("b", true), mission("c", true)]);
    const states = missionStates(c, undefined);
    expect(states.get("a")).toBe("available");
    expect(states.get("b")).toBe("available");
    expect(states.get("c")).toBe("available");
  });

  it("does not unlock a non-skippable mission after a skipped-over one", () => {
    // a available, b skippable available, c NOT skippable -> locked (b unbeaten).
    const c = campaign([mission("a"), mission("b", true), mission("c")]);
    const states = missionStates(c, undefined);
    expect(states.get("a")).toBe("available");
    expect(states.get("b")).toBe("available");
    expect(states.get("c")).toBe("locked");
  });

  it("stops the chain at a locked non-skippable gap", () => {
    // a available, b locked (non-skippable, a unbeaten), c skippable but prev is
    // locked -> also locked.
    const c = campaign([mission("a"), mission("b"), mission("c", true)]);
    const states = missionStates(c, undefined);
    expect(states.get("a")).toBe("available");
    expect(states.get("b")).toBe("locked");
    expect(states.get("c")).toBe("locked");
  });
});

describe("resumeMissionId", () => {
  it("is undefined with no progress", () => {
    const c = campaign([mission("a"), mission("b")]);
    expect(resumeMissionId(c, undefined)).toBeUndefined();
  });

  it("resumes the last-played mission when it isn't completed", () => {
    const c = campaign([mission("a"), mission("b")]);
    expect(resumeMissionId(c, progress([], "a"))).toBe("a");
  });

  it("is undefined once the last-played mission is completed", () => {
    const c = campaign([mission("a"), mission("b")]);
    expect(resumeMissionId(c, progress(["a"], "a"))).toBeUndefined();
  });

  it("is undefined when the last-played mission no longer exists", () => {
    const c = campaign([mission("a"), mission("b")]);
    expect(resumeMissionId(c, progress([], "deleted"))).toBeUndefined();
  });
});

describe("readProgressFile", () => {
  const record = {
    completedMissionIds: ["a"],
    lastPlayedMissionId: "a",
    difficulty: "hard",
    vars: { rescued: 2 },
    updatedAt: "2026-08-01T09:32:25.999Z",
  };
  const run = (id: string, updatedAt: string) => ({
    id,
    startedAt: "",
    completedMissionIds: [],
    updatedAt,
  });
  const read = (file: unknown) => readProgressFile(JSON.stringify(file));

  it("reads a version 1 entry as one active playthrough", () => {
    expect(read({ schemaVersion: 1, campaigns: { c: record } })).toEqual({
      schemaVersion: 2,
      campaigns: {
        c: {
          activeId: "c",
          playthroughs: [{ ...record, id: "c", startedAt: record.updatedAt }],
        },
      },
      finished: {},
    });
  });

  it("reads an entry with playthroughs as version 2, whatever the file says", () => {
    const runs = { activeId: "x", playthroughs: [run("x", "")] };
    const file = read({
      schemaVersion: 1,
      // An older build writes its own fields beside the playthroughs.
      campaigns: { c: { ...runs, ...record } },
      finished: { c: "then" },
    });
    expect(file.campaigns.c).toEqual(runs);
    expect(file.finished).toEqual({ c: "then" });
  });

  it("falls back to the most recently played when activeId names nothing", () => {
    const file = read({
      schemaVersion: 2,
      campaigns: {
        c: {
          activeId: "gone",
          playthroughs: [
            run("old", "2026-01-01T00:00:00.000Z"),
            run("new", "2026-02-01T00:00:00.000Z"),
            run("never", ""),
          ],
        },
      },
    });
    expect(file.campaigns.c.activeId).toBe("new");
  });

  it("drops an entry with no playthrough left", () => {
    expect(
      read({ campaigns: { c: { activeId: "x", playthroughs: [] } } }).campaigns,
    ).toEqual({});
  });

  it("reads an object holding nothing as empty", () => {
    expect(readProgressFile("{}")).toEqual(emptyProgressFile());
  });

  it.each([
    "",
    '{"campaigns":{"c":{"completedMissionIds":["a"',
    "not json",
    "null",
    "[]",
    '{"campaigns":[]}',
    '{"finished":"c"}',
    '{"campaigns":{"c":null}}',
    '{"campaigns":{"c":{"activeId":"x","playthroughs":[null]}}}',
  ])("refuses the damaged file %s", (json) => {
    expect(() => readProgressFile(json)).toThrow(/progress\.json/);
  });
});

describe("activePlaythrough", () => {
  const playthrough = (id: string) => ({
    id,
    startedAt: "",
    completedMissionIds: [id],
    updatedAt: "",
  });

  it("is the one activeId names, or nothing for an unplayed campaign", () => {
    const file = {
      ...emptyProgressFile(),
      campaigns: {
        c: { activeId: "y", playthroughs: ["x", "y"].map(playthrough) },
      },
    };
    expect(activePlaythrough(file, "c")?.id).toBe("y");
    expect(activePlaythrough(file, "other")).toBeUndefined();
  });
});

describe("a mission that is not Ready (issue #6214)", () => {
  const soon = (id: string): CampaignMission => ({
    ...mission(id),
    release: { status: "soon", players: "locked" },
  });

  it.each([
    ["first", [soon("x"), mission("a"), mission("b")]],
    ["in the middle", [mission("a"), soon("x"), mission("b")]],
    ["last", [mission("a"), mission("b"), soon("x")]],
  ])("blocks nothing when it is %s", (_, missions) => {
    const c = campaign(missions);
    const at = (...won: string[]) =>
      Object.fromEntries(missionStates(c, progress(won)));
    expect(at()).toEqual({ a: "available", b: "locked", x: "locked" });
    expect(at("a")).toEqual({ a: "complete", b: "available", x: "locked" });
    expect(campaignFinished(c, progress(["a"]))).toBe(false);
    expect(campaignFinished(c, progress(["a", "b"]))).toBe(true);
  });

  it("is locked and not resumed even when it was won before", () => {
    const c = campaign([mission("a"), soon("x"), mission("b")]);
    const states = missionStates(c, progress(["a", "x"]));
    expect(states.get("x")).toBe("locked");
    expect(states.get("b")).toBe("available");
    expect(resumeMissionId(c, progress([], "x"))).toBeUndefined();
  });
});
