import { describe, expect, it } from "vitest";
import {
  currentLine,
  missionBriefingFacts,
  missionBriefingLayout,
  scriptIsTimed,
} from "./briefing";
import type { BriefingLine, Campaign, CampaignMission } from "./model";

const mission = (over: Partial<CampaignMission> = {}): CampaignMission =>
  ({
    id: "m1",
    title: "Beachhead",
    briefing: "",
    objectives: [],
    disabledUnits: [],
    skippable: false,
    ...over,
  }) as CampaignMission;

const campaign = (over: Partial<Campaign> = {}): Campaign =>
  ({ schemaVersion: 1, id: "c1", missions: [], ...over }) as Campaign;

const line = (id: string, over: Partial<BriefingLine> = {}): BriefingLine => ({
  id,
  text: `line ${id}`,
  ...over,
});

describe("missionBriefingLayout", () => {
  it("uses the mission's layout first", () => {
    expect(
      missionBriefingLayout(
        campaign({ briefingLayout: "tactical" }),
        mission({ briefingLayout: "dossier" }),
      ),
    ).toBe("dossier");
  });

  it("uses the campaign's layout when the mission has none", () => {
    expect(
      missionBriefingLayout(
        campaign({ briefingLayout: "tactical" }),
        mission(),
      ),
    ).toBe("tactical");
  });

  it("is dossier when neither has one", () => {
    expect(missionBriefingLayout(campaign(), mission())).toBe("dossier");
  });

  it("falls back to dossier for a transmission with no script", () => {
    expect(
      missionBriefingLayout(
        campaign({ briefingLayout: "transmission" }),
        mission(),
      ),
    ).toBe("dossier");
  });

  it("falls back to dossier when every line is empty or only spaces", () => {
    expect(
      missionBriefingLayout(
        campaign(),
        mission({
          briefingLayout: "transmission",
          script: [line("a", { text: "" }), line("b", { text: "  " })],
        }),
      ),
    ).toBe("dossier");
  });

  it("keeps transmission when a line has text", () => {
    expect(
      missionBriefingLayout(
        campaign(),
        mission({
          briefingLayout: "transmission",
          script: [line("a", { text: "" }), line("b")],
        }),
      ),
    ).toBe("transmission");
  });
});

describe("missionBriefingFacts", () => {
  it("uses the campaign's list when the mission has none", () => {
    expect(
      missionBriefingFacts(campaign({ briefingFacts: ["map"] }), mission()),
    ).toEqual(["map"]);
  });

  it("uses the mission's list when it has one", () => {
    expect(
      missionBriefingFacts(
        campaign({ briefingFacts: ["map"] }),
        mission({ briefingFacts: ["side"] }),
      ),
    ).toEqual(["side"]);
  });

  it("lets an empty mission list replace the campaign's", () => {
    expect(
      missionBriefingFacts(
        campaign({ briefingFacts: ["map"] }),
        mission({ briefingFacts: [] }),
      ),
    ).toEqual([]);
  });

  it("is empty when neither has one", () => {
    expect(missionBriefingFacts(campaign(), mission())).toEqual([]);
  });
});

describe("scriptIsTimed", () => {
  it("is true when every line has a start and the starts never go down", () => {
    expect(
      scriptIsTimed([
        line("a", { start: 0 }),
        line("b", { start: 3 }),
        line("c", { start: 3 }),
      ]),
    ).toBe(true);
  });

  it("is false when a line with text has no start", () => {
    expect(scriptIsTimed([line("a", { start: 0 }), line("b")])).toBe(false);
  });

  it("is false when the starts go down", () => {
    expect(
      scriptIsTimed([line("a", { start: 5 }), line("b", { start: 2 })]),
    ).toBe(false);
  });

  it("ignores an empty line, and a line of spaces, with no start", () => {
    expect(
      scriptIsTimed([
        line("a", { start: 0 }),
        line("b", { text: "" }),
        line("c", { text: "  " }),
        line("d", { start: 4 }),
      ]),
    ).toBe(true);
  });

  it("is false for an empty script and one with no text", () => {
    expect(scriptIsTimed([])).toBe(false);
    expect(scriptIsTimed([line("a", { text: "" })])).toBe(false);
  });
});

describe("currentLine", () => {
  const script = [
    line("a", { start: 2, end: 4 }),
    line("b", { start: 6 }),
    line("c", { start: 10 }),
  ];

  it("returns the line exactly at its start", () => {
    expect(currentLine(script, 2)?.id).toBe("a");
    expect(currentLine(script, 6)?.id).toBe("b");
  });

  it("returns the line while inside it", () => {
    expect(currentLine(script, 3.5)?.id).toBe("a");
  });

  it("returns nothing at or after an end, until the next start", () => {
    expect(currentLine(script, 4)).toBeUndefined();
    expect(currentLine(script, 5)).toBeUndefined();
  });

  it("ends a line with no end at the next start", () => {
    expect(currentLine(script, 9.9)?.id).toBe("b");
    expect(currentLine(script, 10)?.id).toBe("c");
  });

  it("never ends the last line when it has no end", () => {
    expect(currentLine(script, 9999)?.id).toBe("c");
  });

  it("returns nothing before the first start", () => {
    expect(currentLine(script, 1)).toBeUndefined();
  });

  it("skips lines with no text or no start", () => {
    expect(
      currentLine(
        [
          line("a", { start: 0 }),
          line("blank", { text: " ", start: 3 }),
          line("untimed"),
          line("b", { start: 8 }),
        ],
        5,
      )?.id,
    ).toBe("a");
  });

  it("returns nothing for an empty script", () => {
    expect(currentLine([], 3)).toBeUndefined();
  });
});
