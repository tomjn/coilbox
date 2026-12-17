import { describe, expect, it } from "vitest";
import type { GalaxyDoc } from "../../conquest/model";
import type { Campaign } from "../model";
import type { MissionState } from "../progress";
import { campaignRoute, missionAtLocation } from "./route";

const doc = (links: [string, string][]) =>
  ({
    nodes: ["a", "b", "c", "d", "island"].map((id) => ({ id })),
    links,
  }) as GalaxyDoc;

/** A campaign with a mission `m0`, `m1`, ... on each of these locations. */
const campaign = (...locations: (string | undefined)[]) =>
  ({
    missions: locations.map((location, i) => ({ id: `m${i}`, location })),
  }) as Campaign;

const links = (map: GalaxyDoc, c: Campaign) =>
  campaignRoute(map, c).map((step) => step.links);

describe("campaignRoute", () => {
  it("takes the shortest path, with each link as the map writes it", () => {
    const map = doc([
      ["b", "a"],
      ["b", "c"],
      ["c", "d"],
      ["d", "b"],
    ]);
    expect(links(map, campaign("a", "d"))).toEqual([
      [],
      [
        ["b", "a"],
        ["d", "b"],
      ],
    ]);
  });

  it("breaks a tie by the order of the links", () => {
    const viaB: [string, string][] = [
      ["a", "b"],
      ["b", "d"],
    ];
    const viaC: [string, string][] = [
      ["a", "c"],
      ["c", "d"],
    ];
    const ends = campaign("a", "d");
    expect(links(doc([...viaB, ...viaC]), ends)[1]).toEqual(viaB);
    expect(links(doc([...viaC, ...viaB]), ends)[1]).toEqual(viaC);
  });

  it("adds no links between two missions on one location", () => {
    expect(links(doc([["a", "b"]]), campaign("a", "a", "b"))).toEqual([
      [],
      [],
      [["a", "b"]],
    ]);
  });

  it("adds no links between two missions with no path between them", () => {
    expect(links(doc([["a", "b"]]), campaign("a", "island", "b"))).toEqual([
      [],
      [],
      [],
    ]);
  });

  it("leaves out a mission with no location, or one the map does not have", () => {
    const route = campaignRoute(
      doc([["a", "b"]]),
      campaign("a", undefined, "gone", "b"),
    );
    expect(route.map((step) => step.mission.id)).toEqual(["m0", "m3"]);
    expect(route[1].links).toEqual([["a", "b"]]);
  });
});

describe("missionAtLocation", () => {
  const c = campaign("a", "b", "a");
  const at = (location: string, ...complete: string[]) => {
    const states = new Map<string, MissionState>(
      complete.map((id) => [id, "complete"]),
    );
    return missionAtLocation(c, states, location)?.id;
  };

  it("answers the first mission there that is not complete", () => {
    expect(at("a")).toBe("m0");
    expect(at("a", "m0")).toBe("m2");
  });

  it("answers the last one there when all are complete", () => {
    expect(at("a", "m0", "m2")).toBe("m2");
  });

  it("answers nothing for a location with no mission", () => {
    expect(at("c")).toBeUndefined();
  });
});

describe("missionAtLocation with a mission that is not Ready", () => {
  const c = campaign("a", "a", "b");
  c.missions[0].release = { status: "soon", players: "locked" };
  c.missions[2].release = { status: "soon", players: "locked" };
  const at = (location: string) =>
    missionAtLocation(c, new Map(), location)?.id;

  it("passes over it for a Ready one", () => {
    expect(at("a")).toBe("m1");
  });

  it("answers it where there is no other", () => {
    expect(at("b")).toBe("m2");
  });
});
