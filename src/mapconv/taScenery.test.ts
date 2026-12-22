import { describe, expect, it } from "vitest";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import type { TaScenery } from "./bindings";
import { firstSwaps, matchTypes, placeScenery, type Swap } from "./taScenery";

const type = (
  name: string,
  footprint = 1,
  object: string | null = `${name}.s3o`,
): PickerFeature => ({
  name,
  object: object ?? undefined,
  footprintX: footprint,
  footprintZ: footprint,
  metal: 0,
  energy: 0,
  reclaimable: true,
  blocking: true,
});

const kind = (name: string, footprint = 1) => ({
  name,
  count: 1,
  footprint: [footprint, footprint] as [number, number],
});

const scenery: TaScenery = {
  kinds: [kind("trees"), kind("rocks"), kind("foliage")],
  places: [
    ...Array.from({ length: 200 }, (_, i) => ({
      kind: i % 2,
      x: 8 + 16 * i,
      z: 24,
    })),
    { kind: 2, x: 40, z: 40 },
    { kind: 2, x: 56, z: 56 },
    { kind: 2, x: 72, z: 40 },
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
      places: [{ kind: 0, x: 8, z: 8 }],
      dropped: 0,
    };
    expect(matchTypes(odd.kinds[0], [type("oak")], new Set())).toEqual([]);
    expect(placeScenery(odd, {})).toEqual({ features: [], grass: [] });
    const swaps = firstSwaps(odd.kinds, [], new Set());
    expect(placeScenery(odd, swaps)).toEqual({ features: [], grass: [] });
  });
});

describe("first choices", () => {
  const none = new Set<string>();

  it("matches whole words of the name or the model", () => {
    const game = [
      type("treetype0", 1, "fir_tree.s3o"),
      type("psp_street_lamp_e"),
      type("ad0_green_01", 1, "trees/pine01.s3o"),
      type("armclaw_rockteeth"),
      type("oak_dead"),
    ];
    expect(matchTypes(kind("trees"), game, none)).toEqual([
      "ad0_green_01",
      "treetype0",
    ]);
    expect(matchTypes(kind("rocks"), game, none)).toEqual([]);
  });

  it("never takes remains, a type with no model, a vent or a long name", () => {
    const game = [
      type("armcom_rock"),
      type("rock_flat", 1, null),
      type("geovent", 1, "rock.s3o"),
      type(`rock_${"a".repeat(30)}`),
    ];
    expect(matchTypes(kind("rocks"), game, new Set(["armcom"]))).toEqual([]);
  });

  it("takes the four nearest the kind's footprint", () => {
    const game = ["a", "b", "c", "d", "e"].map((n) => type(`rock_${n}`));
    game.push(type("rock_big", 4), type("rock_middle", 3));
    expect(matchTypes(kind("rocks", 4), game, none)).toEqual([
      "rock_big",
      "rock_middle",
      "rock_a",
      "rock_b",
    ]);
  });

  it("starts foliage as grass and a kind with no match as None", () => {
    expect(
      firstSwaps(
        [kind("trees"), kind("rocks"), kind("foliage"), kind("cars")],
        [type("oak")],
        none,
      ),
    ).toEqual({
      trees: { to: "features", types: ["oak"], share: 100 },
      rocks: { to: "none", types: [], share: 100 },
      foliage: { to: "grass", types: [], share: 100 },
      cars: { to: "none", types: [], share: 100 },
    });
  });
});
