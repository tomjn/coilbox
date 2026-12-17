import { describe, expect, it } from "vitest";
import type { Campaign, CampaignMission } from "../campaign/model";
import {
  campaignsUsingScenario,
  isSetUp,
  playableScenarios,
  scenarioContents,
  scenarioCounts,
  scenarioIsListed,
} from "./listing";
import { parseScenario, type Scenario } from "./model";

function build(overrides: Record<string, unknown> = {}): Scenario {
  const scenario = parseScenario({
    id: "s1",
    name: "Scenario",
    runtimeVersion: 1,
    setup: {
      gameName: "Splinter Faction test",
      mapName: "Comet Catcher Redux",
      startPosType: 0,
      modOptionValues: {},
      participants: [],
    },
    teams: {},
    ...overrides,
  });
  if (!scenario) throw new Error("fixture is not a valid scenario");
  return scenario;
}

const actor = (id: string) => ({
  id,
  unitDef: "armcom",
  team: "you",
  pos: { x: 0, z: 0 },
  facing: 0,
});

describe("scenarioContents", () => {
  it("counts nothing in the singular the way it counts something", () => {
    expect(scenarioContents(build())).toBe(
      "0 unit placements · 0 zones · 0 triggers · 0 objectives",
    );
  });

  it("counts actors and groups as one number, because both are placements", () => {
    const scenario = build({
      actors: [actor("a1"), actor("a2")],
      groups: [
        {
          id: "g1",
          team: "you",
          units: [{ def: "armpw", count: 4 }],
          pos: { x: 0, z: 0 },
          orders: [],
          dormant: false,
        },
      ],
    });

    expect(scenarioContents(scenario)).toContain("3 unit placements");
  });

  it("drops the plural on a count of one", () => {
    const scenario = build({
      actors: [actor("a1")],
      zones: [
        {
          id: "z1",
          name: "Base",
          shape: "box",
          min: { x: 0, z: 0 },
          max: { x: 100, z: 100 },
        },
      ],
    });

    expect(scenarioContents(scenario)).toBe(
      "1 unit placement · 1 zone · 0 triggers · 0 objectives",
    );
  });
});

// The Scenario builder draws the same counts as chips (issue #2180), so it
// reads them as data. What it needs from here is that every kind is present
// whatever the count, and that the order matches the sentence the other screens
// print.
describe("scenarioCounts", () => {
  it("gives a count for every kind, in the order the sentence reads them", () => {
    expect(scenarioCounts(build())).toEqual([
      { key: "placements", count: 0, noun: "unit placement" },
      { key: "zones", count: 0, noun: "zone" },
      { key: "triggers", count: 0, noun: "trigger" },
      { key: "objectives", count: 0, noun: "objective" },
    ]);
  });

  it("counts actors and groups into the one placements number", () => {
    const scenario = build({
      actors: [actor("a1"), actor("a2")],
      groups: [
        {
          id: "g1",
          team: "you",
          units: [{ def: "armpw", count: 4 }],
          pos: { x: 0, z: 0 },
          orders: [],
          dormant: false,
        },
      ],
    });

    expect(scenarioCounts(scenario)[0]).toEqual({
      key: "placements",
      count: 3,
      noun: "unit placement",
    });
  });
});

describe("campaignsUsingScenario", () => {
  const mission = (scenarioId?: string) =>
    ({
      id: `m-${scenarioId ?? "none"}`,
      title: "Mission",
      briefing: "",
      objectives: [],
      snapshot: build().setup,
      scenario: scenarioId ? build({ id: scenarioId }) : undefined,
      disabledUnits: [],
      skippable: false,
    }) as CampaignMission;

  const campaign = (title: string, missions: CampaignMission[]) =>
    ({ title, missions }) as Campaign;

  it("names the campaign whose mission carries the scenario", () => {
    expect(
      campaignsUsingScenario(
        [campaign("Core Contingency", [mission(), mission("s1")])],
        "s1",
      ),
    ).toEqual(["Core Contingency"]);
  });

  it("names every campaign that carries it", () => {
    expect(
      campaignsUsingScenario(
        [
          campaign("Core Contingency", [mission("s1")]),
          campaign("Battle Tactics", [mission("s2")]),
          campaign("The Cold Place", [mission("s1")]),
        ],
        "s1",
      ),
    ).toEqual(["Core Contingency", "The Cold Place"]);
  });

  // A row counts campaigns, not attachments, so a campaign using the same
  // scenario twice is still one campaign to lose it from.
  it("counts a campaign once however many of its missions carry it", () => {
    expect(
      campaignsUsingScenario(
        [campaign("Core Contingency", [mission("s1"), mission("s1")])],
        "s1",
      ),
    ).toEqual(["Core Contingency"]);
  });

  it("finds nothing when no mission carries it", () => {
    expect(
      campaignsUsingScenario([campaign("Core Contingency", [mission()])], "s1"),
    ).toEqual([]);
  });
});

describe("playableScenarios", () => {
  it("keeps a scenario that names a game and a map", () => {
    expect(isSetUp(build())).toBe(true);
    expect(playableScenarios([build()])).toHaveLength(1);
  });

  it("drops a draft with no game or no map", () => {
    const noGame = build({
      id: "s2",
      setup: {
        gameName: "",
        mapName: "Comet Catcher Redux",
        startPosType: 0,
        modOptionValues: {},
        participants: [],
      },
    });
    const noMap = build({
      id: "s3",
      setup: {
        gameName: "Splinter Faction test",
        mapName: "",
        startPosType: 0,
        modOptionValues: {},
        participants: [],
      },
    });

    expect(isSetUp(noGame)).toBe(false);
    expect(isSetUp(noMap)).toBe(false);
    expect(playableScenarios([build(), noGame, noMap])).toEqual([build()]);
  });

  it("keeps the order it was given, which is newest edit first", () => {
    const first = build({ id: "a" });
    const second = build({ id: "b" });

    expect(playableScenarios([first, second]).map((s) => s.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("scenarioIsListed", () => {
  const noMap = { gameName: "", mapName: "", participants: [] };

  it("lists a Ready scenario only once it is set up", () => {
    expect(scenarioIsListed(build())).toBe(true);
    expect(scenarioIsListed(build({ setup: noMap }))).toBe(false);
  });

  it("lists no unreleased one to anyone but its author", () => {
    for (const players of ["locked", "hidden"]) {
      const release = { status: "soon", players };
      expect(scenarioIsListed(build({ release }))).toBe(false);
    }
  });

  it("lists a Locked one to its author, with or without a game and map", () => {
    const release = { status: "soon", players: "locked" };
    expect(scenarioIsListed(build({ release }), true)).toBe(true);
    expect(scenarioIsListed(build({ release, setup: noMap }), true)).toBe(true);
  });

  it("never lists a Hidden one", () => {
    const release = { status: "draft", players: "hidden" };
    expect(scenarioIsListed(build({ release }), true)).toBe(false);
  });
});
