import { describe, expect, it } from "vitest";
import { castLineCount, removeCastMember } from "./cast";
import type { BriefingLine, Campaign, CampaignMission } from "./model";

function line(id: string, text: string, speaker?: string): BriefingLine {
  return { id, text, ...(speaker ? { speaker } : {}) };
}

function mission(
  id: string,
  extra: Partial<CampaignMission> = {},
): CampaignMission {
  return {
    id,
    title: id,
    briefing: "",
    objectives: [],
    snapshot: {
      participants: [],
      gameName: "",
      mapName: "",
      startPosType: 0,
      modOptionValues: {},
    },
    disabledUnits: [],
    skippable: false,
    ...extra,
  };
}

function campaign(missions: CampaignMission[]): Campaign {
  return {
    schemaVersion: 1,
    id: "c1",
    type: "ta",
    title: "Landfall",
    description: "",
    missions,
    cast: [
      { id: "fleet", name: "Fleet Control" },
      { id: "scout", name: "Scout" },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("castLineCount", () => {
  it("counts the lines in both scripts of every mission", () => {
    const c = campaign([
      mission("a", {
        script: [line("1", "One", "fleet"), line("2", "Two", "scout")],
        cutsceneScript: [line("3", "Three", "fleet")],
      }),
      mission("b", { script: [line("4", "Four", "fleet")] }),
      mission("c"),
    ]);
    expect(castLineCount(c, "fleet")).toBe(3);
    expect(castLineCount(c, "scout")).toBe(1);
    expect(castLineCount(c, "nobody")).toBe(0);
  });
});

describe("removeCastMember", () => {
  it("takes the speaker off their lines and leaves every other line as it was", () => {
    const scoutLine = line("2", "Two", "scout");
    const unspoken = line("5", "Five");
    const c = campaign([
      mission("a", {
        script: [line("1", "One", "fleet"), scoutLine],
        cutsceneScript: [line("3", "Three", "fleet")],
      }),
      mission("b", { script: [unspoken] }),
    ]);

    const next = removeCastMember(c, "fleet");

    expect(next.cast).toEqual([{ id: "scout", name: "Scout" }]);
    expect(next.missions[0].script).toEqual([
      { id: "1", text: "One" },
      scoutLine,
    ]);
    expect(next.missions[0].script?.[1]).toBe(scoutLine);
    expect(next.missions[0].cutsceneScript).toEqual([
      { id: "3", text: "Three" },
    ]);
    // A mission that never named them is the same object.
    expect(next.missions[1]).toBe(c.missions[1]);
  });

  it("leaves a script with nobody to rewrite as it was", () => {
    const c = campaign([mission("a", { script: [line("2", "Two", "scout")] })]);
    expect(removeCastMember(c, "fleet").missions[0]).toBe(c.missions[0]);
  });

  it("drops the cast when the last member goes", () => {
    const c = {
      ...campaign([]),
      cast: [{ id: "fleet", name: "Fleet Control" }],
    };
    expect(removeCastMember(c, "fleet").cast).toBeUndefined();
  });
});
