import { describe, expect, it, vi } from "vitest";
import * as mapStyle from "../../conquest/mapStyle";
import type { GalaxyDoc } from "../../conquest/model";
import { resolveCampaignMap } from "./resolve";
import type { CampaignMap, GeneratedMapSource } from "./source";

vi.mock("../../conquest/mapStyle", async (original) => {
  const actual = await original<typeof import("../../conquest/mapStyle")>();
  return { ...actual, generateMap: vi.fn(actual.generateMap) };
});

const CAMPAIGN = { id: "c1", title: "The long march" };
const none = () => null;

const generated = (
  settings: Omit<GeneratedMapSource, "source" | "seed">,
): CampaignMap => ({
  source: { source: "generated", seed: 7, ...settings },
});

/** A campaign stores location ids, so these settings must keep giving them. */
const CASES: [string, CampaignMap, string[]][] = [
  [
    "galaxy",
    generated({ style: "galaxy", nodeCount: 8, layout: "spiral" }),
    [
      "Spica",
      "Mizar",
      "Achernar",
      "Aldebaran",
      "Avior",
      "Nunki",
      "Sargas",
      "Altair",
    ],
  ],
  [
    "theatre",
    generated({ style: "theatre", nodeCount: 8 }),
    [
      "Dubhe",
      "Suhail",
      "Capella",
      "Mizar",
      "Vega",
      "Regulus",
      "Arcturus",
      "Kochab",
    ],
  ],
  [
    "cities",
    generated({
      style: "cities",
      nodeCount: 8,
      layout: "coast",
      planet: "red",
    }),
    [
      "Aonia Montes",
      "Eridania Planitia",
      "Solis Montes",
      "Aeolis Rupes",
      "Claritas Planitia",
      "Aeolis Chasma",
      "Melas Cavi",
      "Utopia Fossae",
    ],
  ],
  [
    "territories",
    generated({ style: "territories", nodeCount: 8, layout: "continents" }),
    [
      "Bluefjord",
      "Longberg",
      "Stormfjord",
      "Bearskerry",
      "Hailberg",
      "Aukhaven",
      "Sealstrand",
      "Winterhold",
    ],
  ],
  [
    "real stars",
    generated({
      style: "galaxy",
      nodeCount: 8,
      layout: "realstars",
      radiusLy: 8,
    }),
    [
      "Sol",
      "Alpha Centauri",
      "Barnard's Star",
      "Luhman 16",
      "WISE 0855-0714",
      "Wolf 359",
    ],
  ],
];

const locations = (doc: GalaxyDoc | null) =>
  doc?.nodes.map((n) => [n.id, n.name]);

describe("resolveCampaignMap, generated", () => {
  it.each(CASES)("builds the same %s map each time", (_, map, names) => {
    const doc = resolveCampaignMap(map, CAMPAIGN, none);
    expect(locations(doc)).toEqual(names.map((name, i) => [`node-${i}`, name]));
    expect(resolveCampaignMap(map, CAMPAIGN, none)).toEqual(doc);
  });

  it("names the document after the campaign", () => {
    const doc = resolveCampaignMap(CASES[0][1], CAMPAIGN, none);
    expect(doc).toMatchObject({
      id: "campaign-c1",
      title: "The long march",
      game: { shortname: "" },
      createdAt: new Date(0).toISOString(),
    });
  });

  it("leaves out a layout this version does not know", () => {
    const map = (layout?: string) =>
      generated({
        style: "cities",
        nodeCount: 8,
        ...(layout ? { layout } : {}),
      });
    expect(resolveCampaignMap(map("from-the-future"), CAMPAIGN, none)).toEqual(
      resolveCampaignMap(map(), CAMPAIGN, none),
    );
  });

  it.each(["cities", "territories"] as const)(
    "picks a planet from the seed for a %s map that stores none",
    (style) => {
      resolveCampaignMap(
        generated({ style, nodeCount: 8, layout: "random" }),
        CAMPAIGN,
        none,
      );
      expect(vi.mocked(mapStyle.generateMap).mock.lastCall?.[0]).toMatchObject({
        planet: "random",
        layout: "random",
      });
    },
  );

  it("is null when the generator throws", () => {
    vi.mocked(mapStyle.generateMap).mockImplementationOnce(() => {
      throw new Error("no room");
    });
    expect(resolveCampaignMap(CASES[0][1], CAMPAIGN, none)).toBeNull();
  });
});

describe("resolveCampaignMap, hand-made", () => {
  const doc = {
    id: "isles",
    nodes: [
      { id: "a", name: "Alder" },
      { id: "b", name: "Birch" },
    ],
  } as GalaxyDoc;
  const map: CampaignMap = { source: { source: "handmade", id: "isles" } };

  it("returns the library's map", () => {
    const handmade = vi.fn(() => doc);
    expect(resolveCampaignMap(map, CAMPAIGN, handmade)).toEqual(doc);
    expect(handmade).toHaveBeenCalledWith("isles");
  });

  it("is null for an id the library does not have", () => {
    expect(resolveCampaignMap(map, CAMPAIGN, none)).toBeNull();
  });

  it("lays the author's names over the locations the map has", () => {
    const named = resolveCampaignMap(
      { ...map, names: { b: "Fort Birch", z: "Nowhere" } },
      CAMPAIGN,
      () => doc,
    );
    expect(locations(named)).toEqual([
      ["a", "Alder"],
      ["b", "Fort Birch"],
    ]);
    expect(doc.nodes[1].name).toBe("Birch");
  });
});
