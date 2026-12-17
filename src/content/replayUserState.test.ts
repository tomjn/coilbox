import { describe, expect, it, vi } from "vitest";

vi.mock("@picoframe/frame", () => ({ useSetting: vi.fn() }));

import { moveReplayCampaign, type ReplayUserState } from "./replayUserState";

describe("moveReplayCampaign", () => {
  const state: Record<string, ReplayUserState> = {
    "this.sdfz": {
      note: "the ridge fight",
      tags: ["ridge"],
      favourite: true,
      watched: true,
      provenance: {
        mode: "campaign",
        campaignId: "old",
        missionId: "m1",
        playthroughId: "p1",
      },
    },
    "other-campaign.sdfz": {
      provenance: {
        mode: "campaign",
        campaignId: "elsewhere",
        missionId: "m1",
      },
    },
    "skirmish.sdfz": { provenance: { mode: "skirmish" } },
    "untagged.sdfz": { note: "no link" },
  };

  it("links every replay of the old campaign to the new id and nothing else", () => {
    const after = moveReplayCampaign(state, "old", "new");

    expect(after["this.sdfz"].provenance).toEqual({
      mode: "campaign",
      campaignId: "new",
      missionId: "m1",
      playthroughId: "p1",
    });
    expect(after["other-campaign.sdfz"]).toBe(state["other-campaign.sdfz"]);
    expect(after["skirmish.sdfz"]).toBe(state["skirmish.sdfz"]);
    expect(after["untagged.sdfz"]).toBe(state["untagged.sdfz"]);
  });

  it("keeps notes, tags, stars and the watched flag", () => {
    const moved = moveReplayCampaign(state, "old", "new")["this.sdfz"];

    expect(moved).toMatchObject({
      note: "the ridge fight",
      tags: ["ridge"],
      favourite: true,
      watched: true,
    });
  });

  it("does not change the state it was given", () => {
    moveReplayCampaign(state, "old", "new");

    expect(state["this.sdfz"].provenance?.campaignId).toBe("old");
  });

  it("returns the same state when no replay links to the old campaign", () => {
    expect(moveReplayCampaign(state, "nothing", "new")).toBe(state);
  });
});
