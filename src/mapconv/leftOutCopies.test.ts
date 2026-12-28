import { describe, expect, it } from "vitest";
import { addBox } from "./boxEdits";
import { placeFeature } from "./featureEdits";
import { leftOutCopies } from "./leftOutCopies";
import { emptyMapDoc, type MapDoc } from "./mapDoc";
import { type MirrorRule, placeSpot } from "./metalEdits";
import { addPatch } from "./patchEdits";

const RING: MirrorRule = {
  ...{ symmetry: "ring5", on: true },
  ...{ worldWidth: 2048, worldHeight: 2048 },
};
const CORNER = { x: 40, z: 40 };
const MIDDLE = { x: 1000, z: 500 };
const spots = (...places: { x: number; z: number }[]): MapDoc => ({
  ...emptyMapDoc(),
  metalSpots: places.reduce(
    (list, at) => placeSpot(list, at, 2, RING).spots,
    [] as MapDoc["metalSpots"],
  ),
});

describe("the copies that are left out", () => {
  it("are those outside the map, each place once", () => {
    expect(leftOutCopies(spots(MIDDLE), RING)).toBe(0);
    const { metalSpots } = spots(CORNER);
    // The copies on the map have their missing copies in the same places.
    const missing = 5 - metalSpots.length;
    expect(missing).toBeGreaterThan(0);
    expect(leftOutCopies(spots(CORNER), RING)).toBe(missing);
    expect(leftOutCopies(spots(CORNER, MIDDLE, { x: 60, z: 40 }), RING)).toBe(
      2 * missing,
    );
  });

  it("are of every kind of thing that gets copies", () => {
    const features = (name: string) =>
      placeFeature([], { name, at: CORNER, rot: 0 }, RING).features;
    const one = leftOutCopies(spots(CORNER), RING);
    const count = (doc: Partial<MapDoc>) =>
      leftOutCopies({ ...emptyMapDoc(), ...doc }, RING);
    const point = { ...CORNER, rot: 0 };
    const overlay = { key: "a", color: "#fff", kinds: [], points: [point] };
    expect(count({ features: features("tree") })).toBe(one);
    expect(
      count({ features: [...features("tree"), ...features("rock")] }),
    ).toBe(2 * one);
    expect(count({ overlays: [overlay, { ...overlay, key: "b" }] })).toBe(
      2 * one,
    );
    const photo = { name: "a", picture: "a.png", width: 50, height: 50 };
    const sides = { width: 2048, height: 2048, symmetry: RING.symmetry };
    expect(count(addPatch(emptyMapDoc(), photo, CORNER, sides).doc)).toBe(one);
    const shape = [CORNER, { x: 90, z: 40 }, { x: 90, z: 90 }];
    const { boxes } = addBox([], shape, RING);
    expect(count({ startBoxes: boxes })).toBe(5 - boxes.length);
    expect(boxes.length).toBeLessThan(5);
  });

  it("are not counted for features that came with a tile", () => {
    const tree = { name: "tree", ...CORNER, rot: 0, tile: "t1" };
    expect(leftOutCopies({ ...emptyMapDoc(), features: [tree] }, RING)).toBe(0);
  });

  it("are none for the other kinds", () => {
    expect(
      leftOutCopies(spots(CORNER), { ...RING, symmetry: "quarterTurn" }),
    ).toBe(0);
  });
});
