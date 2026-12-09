import { describe, expect, it, vi } from "vitest";

import type { FeatureType } from "@/content/bindings";
import type { FeaturesLayer } from "@/lib/mapFeatures/featuresLayer";
import { featureHidden, modelFeatures, trackFeatureSpots } from "./features3d";
import { fixtureHeader } from "./testTrack";

const features = {
  def: [0, 1],
  team: [255, 1],
  x: [100, 200],
  z: [300, 400],
  rotation: [0, Math.PI / 2],
  first: [0, 40],
  last: [150, 90],
  metal: [0, 325],
  // A tree from the start, and a wreck made at frame 40 and gone at 90.
  wreck: [false, true],
};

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

describe("trackFeatureSpots", () => {
  it("names each feature by its lowercased def, in the header's order, at its place and rotation", () => {
    const spots = trackFeatureSpots({
      featureDefs: ["TreeA", "armmex_dead"],
      features,
    });
    expect(spots).toEqual([
      { type: "treea", x: 100, z: 300, rotation: 0 },
      { type: "armmex_dead", x: 200, z: 400, rotation: Math.PI / 2 },
    ]);
  });

  it("reads the rotation the header command gives", () => {
    const spots = trackFeatureSpots(fixtureHeader);
    // The fixture's wreck is turned a quarter turn, toward +x.
    expect(spots[0].rotation).toBeCloseTo(Math.PI / 2, 3);
    expect(spots[1].rotation).toBe(0);
  });
});

describe("featureHidden", () => {
  it("hides a feature before it was made and after it went", () => {
    expect(featureHidden(features, 1, 39, true)).toBe(true);
    expect(featureHidden(features, 1, 40, true)).toBe(false);
    expect(featureHidden(features, 1, 90, true)).toBe(false);
    expect(featureHidden(features, 1, 91, true)).toBe(true);
  });

  it("hides the map's scenery with the switch off and keeps the wrecks", () => {
    expect(featureHidden(features, 0, 50, false)).toBe(true);
    expect(featureHidden(features, 1, 50, false)).toBe(false);
  });
});

describe("modelFeatures", () => {
  it("hides on the layer what is not there at the frame, and says which features have a model", () => {
    const setHidden = vi.fn();
    const layer = { setHidden } as unknown as FeaturesLayer;
    const placed = trackFeatureSpots({
      featureDefs: ["geovent", "armmex_dead"],
      features,
    });
    const shown = modelFeatures(
      layer,
      features,
      {
        placed,
        types: new Map([
          ["geovent", type("geovent")],
          ["armmex_dead", type("armmex_dead", "armmex_dead.s3o")],
        ]),
        models: new Map(),
      },
      true,
    );
    // A geovent has no model, so nothing stands for it.
    expect(shown.drawn(0)).toBe(false);
    expect(shown.drawn(1)).toBe(true);

    shown.showAt(100);
    const hidden = setHidden.mock.calls[0][0] as (i: number) => boolean;
    expect(hidden(0)).toBe(false);
    expect(hidden(1)).toBe(true);
  });
});
