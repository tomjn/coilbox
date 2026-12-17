import { describe, expect, it } from "vitest";
import type { LoadedCampaign } from "./campaigns";
import type {
  Campaign,
  CampaignMission,
  CampaignRequirement,
  ProgressFile,
} from "./model";
import { emptyProgressFile } from "./progress";
import { campaignLock, canBypassLock } from "./unlock";

function mission(id: string): CampaignMission {
  return {
    id,
    title: id,
    briefing: "",
    objectives: [],
    snapshot: {} as CampaignMission["snapshot"],
    disabledUnits: [],
    skippable: false,
  };
}

function campaign(
  id: string,
  requires?: CampaignRequirement[],
  extra: Partial<Campaign> = {},
): Campaign {
  return {
    schemaVersion: 1,
    id,
    type: "ta",
    title: id,
    description: "",
    missions: [mission(`${id}-m1`)],
    ...(requires ? { requires } : {}),
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

const local = (c: Campaign): LoadedCampaign => ({
  campaign: c,
  source: "local",
});

const empty = emptyProgressFile();

const playthrough = (id: string, completedMissionIds: string[]) => ({
  id,
  startedAt: "",
  completedMissionIds,
  updatedAt: "",
});
const one: CampaignRequirement = { id: "one", title: "Chapter one" };

describe("campaignLock", () => {
  const first = campaign("one");
  const second = campaign("two", [one]);

  it("leaves a campaign with no requirements open", () => {
    expect(campaignLock(first, [local(first)], empty)).toBeNull();
  });

  it("locks a campaign whose requirement is not finished", () => {
    expect(campaignLock(second, [local(first), local(second)], empty)).toEqual([
      one,
    ]);
  });

  it("opens once every requirement is met by the finished record", () => {
    const file: ProgressFile = { ...empty, finished: { one: "t" } };
    expect(
      campaignLock(second, [local(first), local(second)], file),
    ).toBeNull();
  });

  it("opens when an installed campaign with that lineage is finished in its progress", () => {
    // Imported under a new id, finished before the finished record existed.
    const imported = campaign("new-id", undefined, { lineageId: "one" });
    const file: ProgressFile = {
      ...empty,
      campaigns: {
        "new-id": {
          // The active playthrough is a fresh one. Any playthrough counts.
          activeId: "again",
          playthroughs: [
            playthrough("first", ["new-id-m1"]),
            playthrough("again", []),
          ],
        },
      },
    };
    expect(
      campaignLock(second, [local(imported), local(second)], file),
    ).toBeNull();
  });

  it("locks on a required campaign that is not installed, with its stored title", () => {
    expect(campaignLock(second, [local(second)], empty)).toEqual([one]);
  });

  it("stays open after a required campaign is finished and then deleted", () => {
    const file: ProgressFile = { ...empty, finished: { one: "t" } };
    expect(campaignLock(second, [local(second)], file)).toBeNull();
  });

  it("opens two campaigns that require each other", () => {
    const a = campaign("a", [{ id: "b", title: "B" }]);
    const b = campaign("b", [{ id: "a", title: "A" }]);
    const loaded = [local(a), local(b)];
    expect(campaignLock(a, loaded, empty)).toBeNull();
    expect(campaignLock(b, loaded, empty)).toBeNull();
  });

  it("opens a loop through a third campaign, and still locks on the rest", () => {
    const a = campaign("a", [
      { id: "b", title: "B" },
      { id: "x", title: "X" },
    ]);
    const b = campaign("b", [{ id: "c", title: "C" }]);
    const c = campaign("c", [{ id: "a", title: "A" }]);
    const x = campaign("x");
    const loaded = [local(a), local(b), local(c), local(x)];
    expect(campaignLock(a, loaded, empty)).toEqual([{ id: "x", title: "X" }]);
  });
});

describe("a game's campaign required by the id in its file", () => {
  const shipped = (c: Campaign): LoadedCampaign => ({
    campaign: c,
    source: "game",
  });
  const first = campaign("act-one", undefined, { lineageId: "saga" });
  const requirement = { id: "act-one", title: "Act one" };
  const second = campaign("act-two", [requirement]);
  const loaded = [shipped(first), shipped(second)];

  it("is locked with no progress", () => {
    expect(campaignLock(second, loaded, empty)).toEqual([requirement]);
  });

  it("opens on the finished record, which is kept by lineage", () => {
    const file: ProgressFile = { ...empty, finished: { saga: "t" } };
    expect(campaignLock(second, loaded, file)).toBeNull();
  });

  it("opens on a finished playthrough", () => {
    const file: ProgressFile = {
      ...empty,
      campaigns: {
        "act-one": {
          activeId: "p",
          playthroughs: [playthrough("p", ["act-one-m1"])],
        },
      },
    };
    expect(campaignLock(second, loaded, file)).toBeNull();
  });

  it("opens a loop named by ids", () => {
    const a = campaign("a", [{ id: "b", title: "B" }], { lineageId: "la" });
    const b = campaign("b", [{ id: "a", title: "A" }], { lineageId: "lb" });
    const both = [shipped(a), shipped(b)];
    expect(campaignLock(a, both, empty)).toBeNull();
    expect(campaignLock(b, both, empty)).toBeNull();
  });

  it("does not answer to its id when it is not a game's", () => {
    const file: ProgressFile = { ...empty, finished: { saga: "t" } };
    expect(campaignLock(second, [local(first), local(second)], file)).toEqual([
      requirement,
    ]);
  });
});

describe("canBypassLock", () => {
  const c = campaign("two", [one]);

  it("lets an author open their own campaign while the builder is on", () => {
    expect(canBypassLock(local(c), true)).toBe(true);
  });

  it("does not while the builder is off", () => {
    expect(canBypassLock(local(c), false)).toBe(false);
  });

  it("never opens a bundled or a game's campaign early", () => {
    expect(canBypassLock({ campaign: c, source: "bundled" }, true)).toBe(false);
    expect(canBypassLock({ campaign: c, source: "game" }, true)).toBe(false);
  });
});
