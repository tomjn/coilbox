// @vitest-environment happy-dom
/**
 * The facts row on a mission's briefing (issue #6269): each fact the author
 * chose, read from the mission's setup, and the cases where one is left out.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type Participant, RANDOM_SIDE } from "../../../play/participants";
import type { BriefingFact, Campaign, CampaignMission } from "../../model";
import { BriefingFacts } from "./BriefingFacts";

afterEach(cleanup);

function person(over: Partial<Participant>): Participant {
  return {
    id: "p",
    kind: "ai",
    name: "AI",
    ai: { shortName: "BARb", kind: "native" },
    side: "",
    color: [1, 0, 0],
    allyTeam: 1,
    spectator: false,
    ...over,
  };
}

const you = (over: Partial<Participant> = {}) =>
  person({ id: "you", kind: "you", ai: undefined, allyTeam: 0, ...over });

function setup(
  participants: Participant[],
  extra: { disabledUnits?: string[]; briefingFacts?: BriefingFact[] } = {},
): { campaign: Campaign; mission: CampaignMission } {
  const campaign = { id: "c1", title: "Road", missions: [] } as unknown;
  const mission = {
    id: "m1",
    title: "First",
    objectives: [],
    snapshot: { gameName: "Game", mapName: "Tumult", participants },
    disabledUnits: extra.disabledUnits ?? [],
    briefingFacts: extra.briefingFacts,
  } as unknown;
  return {
    campaign: campaign as Campaign,
    mission: mission as CampaignMission,
  };
}

function show(
  participants: Participant[],
  facts: BriefingFact[] | undefined,
  extra: { disabledUnits?: string[] } = {},
) {
  const { campaign, mission } = setup(participants, {
    ...extra,
    briefingFacts: facts,
  });
  return render(<BriefingFacts campaign={campaign} mission={mission} />);
}

const row = () => screen.queryByTestId("briefing-facts");

describe("the facts a briefing lists", () => {
  it("draws no row when the author chose none", () => {
    show([you({ side: "Aven" })], undefined);
    expect(row()).toBeNull();
  });

  it("says which side the player has", () => {
    show([you({ side: "Aven" })], ["side"]);
    expect(row()?.textContent).toBe("You play Aven");
  });

  it("leaves the side out when it is empty", () => {
    show([you({ side: "" })], ["side"]);
    expect(row()).toBeNull();
  });

  it("leaves the side out when it is random", () => {
    show([you({ side: RANDOM_SIDE })], ["side"]);
    expect(row()).toBeNull();
  });

  it("names the sides the opponents play", () => {
    show(
      [
        you(),
        person({ id: "a", side: "Gear" }),
        person({ id: "b", side: "Claw" }),
        person({ id: "c", side: "Gear" }),
      ],
      ["opponents"],
    );
    expect(row()?.textContent).toBe("Against Gear and Claw");
  });

  it("counts the opponents when none names a side", () => {
    show(
      [
        you(),
        person({ id: "a", side: "" }),
        person({ id: "b", side: RANDOM_SIDE }),
      ],
      ["opponents"],
    );
    expect(row()?.textContent).toBe("Against 2 opponents");
  });

  it("says opponent, not opponents, for one", () => {
    show([you(), person({ id: "a" })], ["opponents"]);
    expect(row()?.textContent).toBe("Against 1 opponent");
  });

  it("does not count allies, spectators or empty slots as opponents", () => {
    show(
      [
        you(),
        person({ id: "ally", allyTeam: 0, side: "Aven" }),
        person({ id: "empty", ai: undefined, side: "Gear" }),
      ],
      ["opponents"],
    );
    expect(row()).toBeNull();
  });

  it("has no opponents when the player is a spectator", () => {
    show(
      [you({ spectator: true }), person({ id: "a", side: "Gear" })],
      ["opponents"],
    );
    expect(row()).toBeNull();
  });

  it("names the map", () => {
    show([you()], ["map"]);
    expect(row()?.textContent).toBe("Tumult");
  });

  it("counts the units withheld", () => {
    show([you()], ["restrictions"], { disabledUnits: ["a", "b", "c"] });
    expect(row()?.textContent).toBe("3 units withheld");
  });

  it("says unit, not units, for one", () => {
    show([you()], ["restrictions"], { disabledUnits: ["a"] });
    expect(row()?.textContent).toBe("1 unit withheld");
  });

  it("leaves the restrictions out when no unit is withheld", () => {
    show([you()], ["restrictions"]);
    expect(row()).toBeNull();
  });

  it("lists every fact the author chose, in the author's order", () => {
    show(
      [you({ side: "Aven" }), person({ id: "a", side: "Gear" })],
      ["restrictions", "map", "opponents", "side"],
      { disabledUnits: ["a", "b"] },
    );
    const items = [...(row()?.querySelectorAll("li") ?? [])].map(
      (li) => li.textContent,
    );
    expect(items).toEqual([
      "2 units withheld",
      "Tumult",
      "Against Gear",
      "You play Aven",
    ]);
  });

  it("draws no row when every fact chosen is left out", () => {
    show([you({ side: "" })], ["side", "restrictions"]);
    expect(row()).toBeNull();
  });
});

describe("whose list of facts is used", () => {
  it("uses the campaign's when the mission has none of its own", () => {
    const { campaign, mission } = setup([you()]);
    render(
      <BriefingFacts
        campaign={{ ...campaign, briefingFacts: ["map"] }}
        mission={mission}
      />,
    );
    expect(row()?.textContent).toBe("Tumult");
  });

  it("uses the mission's list instead of the campaign's", () => {
    const { campaign, mission } = setup([you({ side: "Aven" })], {
      briefingFacts: ["side"],
    });
    render(
      <BriefingFacts
        campaign={{ ...campaign, briefingFacts: ["map"] }}
        mission={mission}
      />,
    );
    expect(row()?.textContent).toBe("You play Aven");
  });

  it("hides a row the campaign turned on when the mission's list is empty", () => {
    const { campaign, mission } = setup([you()], { briefingFacts: [] });
    render(
      <BriefingFacts
        campaign={{ ...campaign, briefingFacts: ["map"] }}
        mission={mission}
      />,
    );
    expect(row()).toBeNull();
  });
});
