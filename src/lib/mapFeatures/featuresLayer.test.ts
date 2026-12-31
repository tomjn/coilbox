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

  it("tells a vent from a type with no def or no model", () => {
    const groups = groupFeatures(
      set([placed("geovent"), placed("GeoVent_big"), placed("nosuch")]),
    );
    expect(groups.vents.map((f) => f.type)).toEqual(["geovent", "GeoVent_big"]);
    expect(groups.unmodelled.map((f) => f.type)).toEqual(["nosuch"]);
  });
});

describe("turning what is drawn", () => {
  const ground = {
    groundAt: () => 30,
    worldWidth: 1000,
    worldHeight: 1000,
  };
  const facing = (layer: { root: THREE.Object3D }) =>
    layer.root.children.flatMap((child) => {
      const mesh = child as THREE.InstancedMesh;
      return Array.from({ length: mesh.count }, (_, k) => {
        const at = new THREE.Matrix4();
        mesh.getMatrixAt(k, at);
        const out = new THREE.Vector3(0, 0, 1).transformDirection(at);
        const height = new THREE.Vector3().setFromMatrixPosition(at).y;
        return [Math.round(out.x), Math.round(out.z), height];
      });
    });
  const handle = () =>
    ({
      scene: new THREE.Scene(),
      scale: 1,
      render: vi.fn(),
    }) as unknown as MapScene3D;

  it("turns each feature on the ground and builds nothing again", async () => {
    const layer = createFeaturesLayer(handle(), ground, { posts: true });
    await layer.draw(set([placed("rock"), placed("rock", 100)]));
    const before = [...layer.root.children];
    expect(facing(layer)).toEqual([
      [0, 1, 30],
      [0, 1, 30],
    ]);
    layer.turn([Math.PI / 2, Math.PI]);
    expect(facing(layer)).toEqual([
      [1, 0, 30],
      [0, -1, 30],
    ]);
    expect(layer.root.children).toEqual(before);
    layer.dispose();
  });

  it("stands each feature on another ground and builds nothing again", async () => {
    const layer = createFeaturesLayer(handle(), ground, { posts: true });
    const other = { ...ground, groundAt: () => 50 };
    await layer.draw(set([placed("rock"), placed("rock", 100)]));
    const before = [...layer.root.children];
    layer.stand(other);
    expect(facing(layer).map(([, , height]) => height)).toEqual([50, 50]);
    expect(layer.root.children).toEqual(before);
    // One that is still being built comes on the ground that is there by then.
    const drawing = layer.draw(set([placed("rock")]));
    layer.stand(ground);
    expect(facing(layer)).toHaveLength(2);
    await drawing;
    expect(facing(layer)).toEqual([[0, 1, 30]]);
    layer.dispose();
  });

  it("turns a set that is still being built", async () => {
    const layer = createFeaturesLayer(handle(), ground, { posts: true });
    const drawing = layer.draw(set([placed("rock")]));
    layer.turn([Math.PI / 2]);
    await drawing;
    expect(facing(layer)).toEqual([[1, 0, 30]]);
    layer.dispose();
  });
});

describe("posts for features with no model", () => {
  const flat: FeatureGround = {
    field: FLAT_FIELD,
    minHeight: 0,
    maxHeight: 0,
    worldWidth: 1000,
    worldHeight: 1000,
  };
  const handle = () =>
    ({
      scene: new THREE.Scene(),
      scale: 1,
      render: vi.fn(),
    }) as unknown as MapScene3D;

  /** The colour and the number of copies of each mesh the layer drew. */
  function drawn(root: THREE.Object3D) {
    return root.children.map((child) => {
      const mesh = child as THREE.InstancedMesh;
      const material = mesh.material as THREE.MeshStandardMaterial;
      return { colour: material.color.getHex(), count: mesh.count };
    });
  }

  it("gives a vent and an unknown type each a post, in their own colours", async () => {
    const layer = createFeaturesLayer(handle(), flat, { posts: true });
    const result = await layer.draw(
      set([placed("geovent", 100), placed("nosuch", 200), placed("nosuch2")]),
    );
    expect(result).toMatchObject({ posts: 3, skipped: 0, modelled: 0 });
    const colours = drawn(layer.root).map((m) => m.colour);
    expect(colours).toEqual([0xe8743b, 0xc03fa5]);
    expect(drawn(layer.root).map((m) => m.count)).toEqual([1, 2]);
    layer.dispose();
  });

  it("stands a post on the ground with a flat top", async () => {
    const layer = createFeaturesLayer(handle(), flat, { posts: true });
    await layer.draw(set([placed("geovent")]));
    const mesh = layer.root.children[0] as THREE.InstancedMesh;
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox as THREE.Box3;
    expect(box.min.y).toBe(0);
    expect(box.max.y).toBeGreaterThan(0);
    // A box has one top face at a single height.
    const tops = new Set<number>();
    const positions = mesh.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i++) {
      if (positions.getY(i) > 0) tops.add(positions.getY(i));
    }
    expect([...tops]).toHaveLength(1);
    layer.dispose();
  });

  it("draws nothing for them unless asked, as before", async () => {
    const layer = createFeaturesLayer(handle(), flat);
    const result = await layer.draw(set([placed("geovent"), placed("nosuch")]));
    expect(result).toMatchObject({ posts: 0, skipped: 2 });
    expect(layer.root.children).toHaveLength(0);
    layer.dispose();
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
