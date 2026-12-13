import { describe, expect, it } from "vitest";
import { type GalaxyDoc, NEUTRAL } from "../../conquest/model";
import { TYPE_COLOR } from "../../runlite/galaxyAdapter";
import type { Campaign } from "../model";
import { missionStates } from "../progress";
import {
  CAMPAIGN_ENEMY,
  CAMPAIGN_PLAYER,
  type CampaignMapMode,
  campaignMapDoc,
  campaignOverlay,
} from "./overlay";

const doc = {
  playerFactionId: "red",
  playableFactionIds: ["red"],
  rules: { fogOfWar: true },
  factions: [{ id: "red", name: "Red", color: "#ff0000" }],
  nodes: ["a", "b", "c", "d"].map((id) => ({ id, owner: "red" })),
  links: [
    ["a", "b"],
    ["b", "c"],
    ["c", "d"],
  ],
} as GalaxyDoc;

/** Missions `m0`, `m1`, ... on these locations, the first `done` complete. */
function overlay(
  locations: (string | undefined)[],
  done = 0,
  mode: CampaignMapMode = "play",
) {
  const campaign = {
    missions: locations.map((location, i) => ({ id: `m${i}`, location })),
  } as Campaign;
  const completedMissionIds = campaign.missions.slice(0, done).map((m) => m.id);
  const states = missionStates(campaign, {
    completedMissionIds,
    updatedAt: "",
  });
  return campaignOverlay(doc, campaign, states, mode);
}

describe("campaignOverlay", () => {
  it("draws each kind of location", () => {
    const view = overlay(["a", "b", "c"], 1);
    expect(view.owners).toEqual({
      a: CAMPAIGN_PLAYER,
      b: CAMPAIGN_ENEMY,
      c: CAMPAIGN_ENEMY,
      d: NEUTRAL,
    });
    expect(view.choiceIds).toEqual(new Set(["b"]));
    expect(view.inertIds).toEqual(new Set(["c", "d"]));
  });

  it("lights a shared location with an available mission", () => {
    const view = overlay(["a", "a", "a"], 1);
    expect(view.owners.a).toBe(CAMPAIGN_ENEMY);
    expect(view.choiceIds).toEqual(new Set(["a"]));
  });

  it("closes a shared location with only complete and locked missions", () => {
    const view = overlay(["a", "b", "a"], 1);
    expect(view.owners.a).toBe(CAMPAIGN_ENEMY);
    expect(view.choiceIds).toEqual(new Set(["b"]));
    expect(view.inertIds).toContain("a");
  });

  it("gives the player a shared location once every mission there is complete", () => {
    expect(overlay(["a", "a"], 2).owners.a).toBe(CAMPAIGN_PLAYER);
  });

  it("runs the path from the first placed mission to the last complete one", () => {
    const placed = [undefined, "a", "b", "c", "d"];
    expect(overlay(placed, 0).pathLinks).toEqual(new Set());
    expect(overlay(placed, 2).pathLinks).toEqual(new Set());
    expect(overlay(placed, 4).pathLinks).toEqual(new Set(["a b", "b c"]));
  });

  it("lights only a link from a complete location to an available one", () => {
    // `b` to `c` leads to a locked location and `c` to `d` to scenery.
    expect(overlay(["a", "b", "c"], 1).closedLinks).toEqual(
      new Set(["b c", "c d"]),
    );
    expect(overlay(["a", "b"], 2).closedLinks).toEqual(
      new Set(["a b", "b c", "c d"]),
    );
    expect(overlay(["a", "c"], 0, "edit").closedLinks).toEqual(
      new Set(["a b", "b c", "c d"]),
    );
  });

  it("lets every location be picked in edit mode, and shows the whole route", () => {
    const view = overlay(["a", "c"], 0, "edit");
    expect(view.owners).toEqual({
      a: CAMPAIGN_PLAYER,
      b: NEUTRAL,
      c: CAMPAIGN_PLAYER,
      d: NEUTRAL,
    });
    expect(view.pathLinks).toEqual(new Set(["a b", "b c"]));
    expect(view.choiceIds).toEqual(new Set());
    expect(view.inertIds).toEqual(new Set());
  });
});

describe("campaignMapDoc", () => {
  const colors = (accent?: string) =>
    campaignMapDoc(doc, accent).factions.map((f) => [f.id, f.color]);

  it("replaces the map's factions, owners and fog", () => {
    const dressed = campaignMapDoc(doc, undefined);
    expect(dressed.factions.map((f) => f.id)).toEqual([
      CAMPAIGN_PLAYER,
      CAMPAIGN_ENEMY,
    ]);
    expect(dressed.playerFactionId).toBe(CAMPAIGN_PLAYER);
    expect(dressed.playableFactionIds).toBeUndefined();
    expect(dressed.rules).toBeUndefined();
    expect(dressed.nodes.map((n) => n.owner)).toEqual(Array(4).fill(NEUTRAL));
  });

  it("colours the player with the campaign's accent", () => {
    expect(colors("120 100% 50%")).toEqual([
      [CAMPAIGN_PLAYER, "#00ff00"],
      [CAMPAIGN_ENEMY, TYPE_COLOR.battle],
    ]);
  });

  it("uses Warpath's start colour with no accent, or one it cannot read", () => {
    expect(colors(undefined)[0][1]).toBe(TYPE_COLOR.start);
    expect(colors("teal")[0][1]).toBe(TYPE_COLOR.start);
  });
});
