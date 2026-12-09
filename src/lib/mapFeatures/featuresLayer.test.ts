import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import type {
  FeatureType,
  PlacedFeature,
  UnitModelResult,
} from "@/content/bindings";
import type { MapScene3D } from "@/lib/mapScene";
import { FLAT_FIELD } from "@/placement/terrain";
import {
  createFeaturesLayer,
  type FeatureGround,
  featureMatrix,
  groupFeatures,
  type MapFeatureSet,
} from "./featuresLayer";

const placed = (type: string, x = 0, z = 0, rotation = 0): PlacedFeature => ({
  type,
  x,
  y: 0,
  z,
  rotation,
  source: "featurePlacer",
});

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

const model = (withRoot: boolean): UnitModelResult => ({
  format: "s3o",
  path: "objects3d/tree.s3o",
  radius: 1,
  height: 1,
  mid: [0, 0, 0],
  root: withRoot
    ? { name: "base", offset: [0, 0, 0], groups: [], children: [] }
    : undefined,
  textures: [],
  paletteFaces: 0,
  errors: [],
});

function set(features: PlacedFeature[]): MapFeatureSet {
  return {
    placed: features,
    types: new Map([
      ["tree", type("tree", "tree.s3o")],
      ["pine", type("pine", "tree.s3o")],
      ["rock", type("rock", "rock.s3o")],
      ["geovent", type("geovent")],
    ]),
    models: new Map([
      ["tree.s3o", model(true)],
      ["rock.s3o", null],
    ]),
  };
}

describe("groupFeatures", () => {
  it("draws two types naming one model as one group", () => {
    const groups = groupFeatures(set([placed("tree"), placed("pine")]));
    expect([...groups.modelled.keys()]).toEqual(["tree.s3o"]);
    expect(groups.modelled.get("tree.s3o")).toHaveLength(2);
  });

  it("marks a feature whose model did not read", () => {
    const groups = groupFeatures(set([placed("rock")]));
    expect(groups.markers).toHaveLength(1);
    expect(groups.modelled.size).toBe(0);
  });

  it("draws nothing for a type with no model or no def, as the engine does", () => {
    const groups = groupFeatures(set([placed("geovent"), placed("nosuch")]));
    expect(groups.skipped).toBe(2);
    expect(groups.markers).toHaveLength(0);
  });
});

describe("featureMatrix", () => {
  const ground = (height: number): FeatureGround => ({
    field: { width: 1, height: 1, samples: Float32Array.of(1) },
    minHeight: 0,
    maxHeight: height,
    worldWidth: 1000,
    worldHeight: 500,
  });

  it("stands a feature on the ground at its place, in scene units", () => {
    const m = featureMatrix(placed("tree", 600, 100), ground(80), 0.1);
    const at = new THREE.Vector3().setFromMatrixPosition(m);
    expect(at.x).toBeCloseTo(10);
    expect(at.y).toBeCloseTo(8);
    expect(at.z).toBeCloseTo(-15);
  });

  it("turns a model's front from +z toward +x by its rotation", () => {
    const flat = { ...ground(0), field: FLAT_FIELD };
    const m = featureMatrix(placed("tree", 0, 0, Math.PI / 2), flat, 1);
    const front = new THREE.Vector3(0, 0, 1).transformDirection(m);
    expect(front.x).toBeCloseTo(1);
    expect(front.z).toBeCloseTo(0);
  });

  it("scales the model from elmos to scene units", () => {
    const m = featureMatrix(placed("tree"), ground(0), 0.25);
    const scale = new THREE.Vector3().setFromMatrixScale(m);
    expect(scale.toArray()).toEqual([0.25, 0.25, 0.25]);
  });
});

describe("setHidden", () => {
  const flat: FeatureGround = {
    field: FLAT_FIELD,
    minHeight: 0,
    maxHeight: 0,
    worldWidth: 1000,
    worldHeight: 1000,
  };

  /** Each copy's x in scene units, and whether it is shrunk to nothing. */
  function copies(root: THREE.Object3D) {
    const mesh = root.children[0] as THREE.InstancedMesh;
    const out: { x: number; hidden: boolean }[] = [];
    const m = new THREE.Matrix4();
    for (let k = 0; k < mesh.count; k++) {
      mesh.getMatrixAt(k, m);
      const scale = new THREE.Vector3().setFromMatrixScale(m);
      out.push({
        x: new THREE.Vector3().setFromMatrixPosition(m).x,
        hidden: scale.x === 0,
      });
    }
    return out;
  }

  it("shrinks a hidden feature to nothing and puts it back when shown, before and after it builds", async () => {
    const render = vi.fn();
    const handle = {
      scene: new THREE.Scene(),
      scale: 1,
      render,
    } as unknown as MapScene3D;
    const layer = createFeaturesLayer(handle, flat);
    // Rocks whose model did not read, so each is a copy of the marker box.
    const drawing = layer.draw(
      set([placed("rock", 100), placed("rock", 600), placed("rock", 900)]),
    );
    layer.setHidden((i) => i === 1);
    await drawing;
    expect(copies(layer.root).map((c) => c.hidden)).toEqual([
      false,
      true,
      false,
    ]);

    layer.setHidden((i) => i === 0);
    const now = copies(layer.root);
    expect(now.map((c) => c.hidden)).toEqual([true, false, false]);
    // Shown again where it stands.
    expect(now[1].x).toBeCloseTo(100);
    layer.dispose();
  });
});
