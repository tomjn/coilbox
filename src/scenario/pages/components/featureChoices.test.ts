import { describe, expect, it } from "vitest";
import type { FeatureType } from "@/content/bindings";
import { featureChoices, isUnitRemains } from "./featureChoices";

const type = (name: string, object?: string): FeatureType => ({
  name,
  object,
  footprintX: 1,
  footprintZ: 1,
  metal: 0,
  energy: 0,
  reclaimable: true,
  blocking: true,
});

describe("isUnitRemains", () => {
  const units = new Set(["armcom", "core_tank"]);

  it("knows a unit's corpse and heap by the unit's name", () => {
    expect(isUnitRemains("armcom_dead", units)).toBe(true);
    expect(isUnitRemains("armcom_heap", units)).toBe(true);
  });

  it("finds a unit whose own name holds an underscore", () => {
    expect(isUnitRemains("core_tank_dead", units)).toBe(true);
  });

  it("leaves scenery that only looks like one alone", () => {
    expect(isUnitRemains("rock_dead", units)).toBe(false);
    expect(isUnitRemains("tree1", units)).toBe(false);
    expect(isUnitRemains("_armcom", units)).toBe(false);
  });
});

describe("featureChoices", () => {
  it("lists the pieces of indoor maps by themselves, and finds them by their label", () => {
    const door = {
      ...type("cbi_door_96_open", "cbi_door_96_open.s3o"),
      piece: "Door 96, open",
      thisMap: {},
    };
    const all = [door, type("rock1")];
    expect(featureChoices(all, new Set())).toEqual({
      pieces: [door],
      thisMap: [],
      scenery: [all[1]],
      remains: [],
    });
    expect(featureChoices(all, new Set(), "96, OPEN").pieces).toEqual([door]);
  });

  const features = [
    type("armcom_dead", "armcom_dead.s3o"),
    type("geovent"),
    type("rock1", "Rocks/rock1.s3o"),
    type("tree3", "pine.s3o"),
  ];
  const units = new Set(["armcom"]);

  it("puts a unit's remains apart from the scenery", () => {
    const { scenery, remains } = featureChoices(features, units);
    expect(scenery.map((f) => f.name)).toEqual(["geovent", "rock1", "tree3"]);
    expect(remains.map((f) => f.name)).toEqual(["armcom_dead"]);
  });

  it("searches the name and the model, ignoring case", () => {
    expect(
      featureChoices(features, units, "ROCK").scenery.map((f) => f.name),
    ).toEqual(["rock1"]);
    expect(
      featureChoices(features, units, "pine").scenery.map((f) => f.name),
    ).toEqual(["tree3"]);
  });

  it("finds nothing for a query nothing matches", () => {
    const { scenery, remains } = featureChoices(features, units, "zzz");
    expect(scenery).toEqual([]);
    expect(remains).toEqual([]);
  });
});
