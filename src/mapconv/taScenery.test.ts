import { describe, expect, it } from "vitest";
import type { TaScenery } from "./bindings";
import { firstSwaps, ownKinds, placeScenery, type Swap } from "./taScenery";

const kind = (name: string, footprint = 1) => ({
  name,
  count: 1,
  footprint: [footprint, footprint] as [number, number],
  picture: null,
});

const scenery: TaScenery = {
  kinds: [kind("trees"), kind("rocks"), kind("foliage")],
  places: [
    ...Array.from({ length: 200 }, (_, i) => ({
      kind: i % 2,
      x: 8 + 16 * i,
      z: 24,
      own: null,
    })),
    { kind: 2, x: 40, z: 40, own: null },
    { kind: 2, x: 56, z: 56, own: null },
    { kind: 2, x: 72, z: 40, own: null },
  ],
  dropped: 0,
};

const features = (types: string[], share = 100): Swap => ({
  to: "features",
  types,
  share,
});
const swaps = {
  trees: features(["oak", "fir"]),
  rocks: features(["rock"]),
};
const placed = (changes: Record<string, Swap> = {}) =>
  placeScenery(scenery, { ...swaps, ...changes }).features;
const rocks = (list: { name: string }[]) =>
  list.filter((f) => f.name === "rock");

describe("placeScenery", () => {
  it("gives the same features every time, in any order of the places", () => {
    expect(placed()).toEqual(placed());
    const reversed = placeScenery(
      { ...scenery, places: [...scenery.places].reverse() },
      swaps,
    ).features;
    expect(reversed.reverse()).toEqual(placed());
    expect(new Set(placed().map((f) => f.name))).toEqual(
      new Set(["oak", "fir", "rock"]),
    );
    expect(new Set(placed().map((f) => f.rot)).size).toBeGreaterThan(50);
  });

  it("keeps a subset for a lower share", () => {
    const all = placed({ rocks: features([]) });
    const most = placed({
      rocks: features([]),
      trees: features(["oak", "fir"], 70),
    });
    const few = placed({
      rocks: features([]),
      trees: features(["oak", "fir"], 30),
    });
    expect(all).toHaveLength(100);
    expect(most.length).toBeLessThan(100);
    expect(few.length).toBeLessThan(most.length);
    expect(all).toEqual(expect.arrayContaining(most));
    expect(most).toEqual(expect.arrayContaining(few));
    expect(placed({ trees: features(["oak"], 0) })).toEqual(rocks(placed()));
  });

  it("leaves the other kinds as they were when one changes", () => {
    const changed = placed({ trees: features(["pine"], 40) });
    expect(rocks(changed)).toEqual(rocks(placed()));
  });

  it("places nothing for None", () => {
    expect(
      placed({ trees: { to: "none", types: ["oak"], share: 100 } }),
    ).toEqual(rocks(placed()));
  });

  it("turns foliage into grass, once for each cell", () => {
    const made = placeScenery(scenery, {
      foliage: { to: "grass", types: [], share: 100 },
    });
    expect(made.features).toEqual([]);
    expect(made.grass).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });
});

describe("a kind named for a part of every object", () => {
  it.each(["constructor", "__proto__"])("is nothing special: %s", (name) => {
    const odd: TaScenery = {
      kinds: [kind(name)],
      places: [{ kind: 0, x: 8, z: 8, own: null }],
      dropped: 0,
    };
    const nothing = { features: [], grass: [], models: [] };
    expect(placeScenery(odd, {})).toEqual(nothing);
    expect(placeScenery(odd, firstSwaps(odd))).toEqual(nothing);
  });
});

describe("first choices", () => {
  it("starts foliage as grass and every other kind as None", () => {
    const none = { to: "none", types: [], share: 100 };
    expect(firstSwaps(scenery)).toEqual({
      trees: none,
      rocks: none,
      foliage: { to: "grass", types: [], share: 100 },
    });
  });

  it("starts a kind that TA has models of as those models", () => {
    const wrecks: TaScenery = {
      kinds: [kind("arm_corpses"), kind("trees")],
      places: [
        { kind: 0, x: 24, z: 40, own: "ta_armrl_dead" },
        { kind: 0, x: 56, z: 40, own: "ta_armrl_dead" },
        { kind: 0, x: 88, z: 40, own: null },
        { kind: 1, x: 8, z: 8, own: null },
      ],
      dropped: 0,
    };
    expect([...ownKinds(wrecks)]).toEqual(["arm_corpses"]);
    const swaps = firstSwaps(wrecks);
    expect(swaps.arm_corpses.to).toBe("own");
    expect(swaps.trees.to).toBe("none");
    // As TA has them: at its places, and none turned.
    expect(placeScenery(wrecks, swaps)).toEqual({
      features: [
        { name: "ta_armrl_dead", x: 24, z: 40, rot: 0 },
        { name: "ta_armrl_dead", x: 56, z: 40, rot: 0 },
      ],
      grass: [],
      models: ["ta_armrl_dead"],
    });
  });
});
