import { describe, expect, it } from "vitest";
import { MAP_SKINS } from "../../conquest/model";
import { type CampaignMap, parseCampaignMap } from "./source";

const generated = {
  source: "generated",
  style: "theatre",
  seed: 7,
  nodeCount: 12,
} as const;

describe("parseCampaignMap", () => {
  it.each<CampaignMap>([
    {
      source: {
        ...generated,
        layout: "realstars",
        planet: "ice",
        radiusLy: 12.5,
      },
      names: { n1: "Home" },
    },
    {
      source: {
        source: "handmade",
        id: "isles",
        fingerprint: "abc",
        title: "The Isles",
      },
      names: { n2: "Harbour" },
    },
  ])("round trips a $source.source map", (map) => {
    expect(parseCampaignMap(JSON.parse(JSON.stringify(map)))).toEqual(map);
  });

  it.each(MAP_SKINS)("accepts the %s style", (style) => {
    const source = { ...generated, style };
    expect(parseCampaignMap({ source })).toStrictEqual({ source });
  });

  it("reads a handmade source with the hand-made reference parser", () => {
    const source = { source: "handmade", id: "isles", title: 4, extra: 1 };
    expect(parseCampaignMap({ source })).toStrictEqual({
      source: { source: "handmade", id: "isles" },
    });
  });

  it.each([
    ["an unknown style", { ...generated, style: "ocean" }],
    ["a missing seed", { ...generated, seed: undefined }],
    ["an infinite seed", { ...generated, seed: Number.POSITIVE_INFINITY }],
    ["a node count of zero", { ...generated, nodeCount: 0 }],
    ["a fractional node count", { ...generated, nodeCount: 2.5 }],
    ["a handmade map with no id", { source: "handmade" }],
    ["an unknown source", { ...generated, source: "drawn" }],
    ["no source", undefined],
  ])("drops a map with %s", (_, source) => {
    expect(parseCampaignMap({ source })).toBeUndefined();
  });

  it.each([undefined, null, "map", 3, []])("drops a map that is %j", (map) => {
    expect(parseCampaignMap(map)).toBeUndefined();
  });

  it.each([
    ["layout", 5],
    ["planet", "pluto"],
    ["radiusLy", 0],
    ["radiusLy", "10"],
  ])("leaves out a bad %s and keeps the map", (key, value) => {
    const source = { ...generated, [key]: value };
    expect(parseCampaignMap({ source })).toStrictEqual({ source: generated });
  });

  it("leaves out names that are not text or are blank", () => {
    const names = { a: "Keep", b: 3, c: "  ", d: "" };
    expect(parseCampaignMap({ source: generated, names })).toStrictEqual({
      source: generated,
      names: { a: "Keep" },
    });
    expect(
      parseCampaignMap({ source: generated, names: { b: 3 } }),
    ).toStrictEqual({ source: generated });
  });
});
