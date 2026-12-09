/**
 * The features a map places, such as its trees and rocks, drawn on a map scene
 * as the game's own models (issue #5838).
 *
 * Models are read the way the scenario editor reads units
 * (`placement/unitsLayer.ts`) and built by the same `buildModel`. What differs is
 * the count: a map can place thousands of trees of a dozen kinds. So each kind
 * is built once and drawn with instancing, one `InstancedMesh` per material of
 * its model, and Moor's twelve thousand features cost a draw call per material
 * of each kind rather than one per tree.
 *
 * Every feature stands on the ground at its `x` and `z`, as the engine stands
 * it, and turns by its own rotation. A feature whose model would not read is a
 * small marker box, as a unit is. A feature whose type the game does not
 * define, or whose type has no model at all, is not drawn, because the engine
 * draws nothing for either.
 *
 * Kept apart from any one view so the map detail page, the scenario editor's
 * map and the replay's map can all put it on their scenes.
 */

import * as THREE from "three";

import type {
  FeatureType,
  PlacedFeature,
  UnitModelResult,
} from "@/content/bindings";
import {
  type BuiltModel,
  buildModel,
  prepareTextureAtlas,
} from "@/content/unitModel";
import type { MapScene3D } from "@/lib/mapScene";
import { UNOWNED_COLOR } from "@/placement/placements";
import { worldToScene } from "@/placement/scene";
import { groundHeight, type HeightField } from "@/placement/terrain";

/** How wide the stand-in for a feature with no readable model is, in elmos.
 *  About a tree's trunk and crown, so a forest of them reads as a forest of
 *  something rather than as units. */
export const FEATURE_MARKER_ELMOS = 16;

/** What drawing a feature needs of it: its type, where it stands and which way
 *  it faces. A map's placed features have these, and so do a replay track's. */
export type FeatureSpot = Pick<PlacedFeature, "type" | "x" | "z" | "rotation">;

/** What a map's features are drawn from: where each stands, and what each
 *  kind looks like. */
export interface MapFeatureSet {
  placed: readonly FeatureSpot[];
  /** The game's feature types, by their lowercased `name`. */
  types: ReadonlyMap<string, FeatureType>;
  /** Models by the `object` a type names. Null for one that did not read. */
  models: ReadonlyMap<string, UnitModelResult | null>;
}

/** The ground the features stand on. */
export interface FeatureGround {
  field: HeightField;
  minHeight: number;
  maxHeight: number;
  /** Map extent in elmos. */
  worldWidth: number;
  worldHeight: number;
}

/** How a map's features divide up for drawing. */
export interface FeatureGroups {
  /** Features whose model read, by the model's `object`. */
  modelled: Map<string, FeatureSpot[]>;
  /** Features whose type names a model that did not read. */
  markers: FeatureSpot[];
  /** Features drawn as nothing: a type the game does not define, or one with
   *  no model. */
  skipped: number;
}

/** Sort a map's features into what draws as a model, what draws as a marker
 *  and what the engine would not draw at all. */
export function groupFeatures(set: MapFeatureSet): FeatureGroups {
  const modelled = new Map<string, FeatureSpot[]>();
  const markers: FeatureSpot[] = [];
  let skipped = 0;
  for (const feature of set.placed) {
    const object = set.types.get(feature.type)?.object;
    if (!object) {
      skipped++;
      continue;
    }
    if (!set.models.get(object)?.root) {
      markers.push(feature);
      continue;
    }
    const group = modelled.get(object);
    if (group) group.push(feature);
    else modelled.set(object, [feature]);
  }
  return { modelled, markers, skipped };
}

/**
 * Where one feature stands in scene space, as a matrix: on the ground at its
 * position, turned by its rotation, and scaled from elmos to scene units.
 *
 * The rotation is the worker's, which is 0 facing +z and positive toward +x.
 * That is the way three.js turns +z about +y, so it is the yaw as it is.
 */
export function featureMatrix(
  feature: FeatureSpot,
  ground: FeatureGround,
  scale: number,
  out: THREE.Matrix4 = new THREE.Matrix4(),
): THREE.Matrix4 {
  const at = worldToScene(
    feature,
    ground.worldWidth,
    ground.worldHeight,
    scale,
  );
  const height = groundHeight(
    ground.field,
    feature.x,
    feature.z,
    ground.worldWidth,
    ground.worldHeight,
    ground.minHeight,
    ground.maxHeight,
  );
  return out.compose(
    new THREE.Vector3(at.x, height * scale, at.z),
    new THREE.Quaternion().setFromAxisAngle(UP, feature.rotation),
    new THREE.Vector3(scale, scale, scale),
  );
}

const UP = new THREE.Vector3(0, 1, 0);

/** What a pass of drawing put on the map. */
export interface FeatureDrawResult {
  /** Features drawn as their own model. */
  modelled: number;
  /** Features drawn as a marker, because their model would not read. */
  markers: number;
  /** Features drawn as nothing, as the engine would. */
  skipped: number;
}

export interface FeaturesLayer {
  /** The group every feature hangs off. */
  root: THREE.Group;
  /** Draw this set, replacing whatever was drawn before. A later call
   *  abandons an earlier one that has not finished. */
  draw: (set: MapFeatureSet) => Promise<FeatureDrawResult>;
  /** Show or hide every feature without building anything again. */
  setVisible: (visible: boolean) => void;
  /**
   * Hide each feature `hidden` is true for, by its index in the set's
   * `placed`, and show the rest. It holds for the set being drawn too, so it
   * can be called before that set has built. It does not render, so a caller
   * that changes the features with the time renders once for both.
   */
  setHidden: (hidden: (index: number) => boolean) => void;
  dispose: () => void;
}

/** Put a map's features on a built map scene, standing on `ground`. */
export function createFeaturesLayer(
  handle: MapScene3D,
  ground: FeatureGround,
): FeaturesLayer {
  const root = new THREE.Group();
  root.name = "map-features";
  handle.scene.add(root);

  /** Built models and markers of the current pass, disposed with it. */
  let built: BuiltModel[] = [];
  let ownMarker: {
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
  } | null = null;
  let generation = 0;
  let disposed = false;
  /** 1 for each feature of the set being drawn that is hidden. */
  let hiddenNow = new Uint8Array(0);
  /** Which features the last `setHidden` changed, kept between calls. */
  let changed = new Uint8Array(0);
  /** Each mesh's copies: whose each is, and where each stands when shown. */
  let copies: {
    mesh: THREE.InstancedMesh;
    owner: Uint32Array;
    shown: Float32Array;
  }[] = [];

  /** Put each copy where it stands, or shrink it to nothing when its feature
   *  is hidden. Only features `only` marks are touched, or all for null. */
  const place = (only: Uint8Array | null) => {
    for (const { mesh, owner, shown } of copies) {
      const out = mesh.instanceMatrix.array as Float32Array;
      let touched = false;
      for (let k = 0; k < owner.length; k++) {
        const feature = owner[k];
        if (only && !only[feature]) continue;
        touched = true;
        const at = k * 16;
        if (hiddenNow[feature]) {
          out.fill(0, at, at + 15);
          out[at + 15] = 1;
        } else {
          out.set(shown.subarray(at, at + 16), at);
        }
      }
      if (touched) mesh.instanceMatrix.needsUpdate = true;
    }
  };

  const clear = () => {
    for (const child of [...root.children]) {
      if (child instanceof THREE.InstancedMesh) child.dispose();
    }
    root.clear();
    copies = [];
    for (const one of built) one.dispose();
    built = [];
    if (ownMarker) {
      ownMarker.geometry.dispose();
      ownMarker.material.dispose();
      ownMarker = null;
    }
  };

  /** The matrices of a list of features, worked out once per list and shared
   *  by every mesh of their model. */
  const matricesOf = (features: readonly FeatureSpot[]): THREE.Matrix4[] =>
    features.map((f) => featureMatrix(f, ground, handle.scale));

  /** One `InstancedMesh` per mesh in `object`, each copy placed by `at` and
   *  belonging to the feature `owner` gives by its index. */
  const instance = (
    object: THREE.Object3D,
    at: THREE.Matrix4[],
    owner: Uint32Array,
  ) => {
    object.updateMatrixWorld(true);
    const each = new THREE.Matrix4();
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mesh = new THREE.InstancedMesh(
        node.geometry,
        node.material,
        at.length,
      );
      for (let i = 0; i < at.length; i++) {
        mesh.setMatrixAt(i, each.multiplyMatrices(at[i], node.matrixWorld));
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      copies.push({
        mesh,
        owner,
        shown: (mesh.instanceMatrix.array as Float32Array).slice(),
      });
      root.add(mesh);
    });
  };

  const draw = async (set: MapFeatureSet): Promise<FeatureDrawResult> => {
    generation++;
    const mine = generation;
    hiddenNow = new Uint8Array(set.placed.length);
    const indexOf = new Map(set.placed.map((f, i) => [f, i]));
    const ownersOf = (features: readonly FeatureSpot[]) =>
      Uint32Array.from(features, (f) => indexOf.get(f) ?? 0);
    const groups = groupFeatures(set);
    const colour = new THREE.Color().setRGB(
      UNOWNED_COLOR[0],
      UNOWNED_COLOR[1],
      UNOWNED_COLOR[2],
      THREE.SRGBColorSpace,
    );

    // Built before anything is cleared, so a redraw swaps one complete set
    // for another rather than emptying the map while models build.
    const models: { model: BuiltModel; features: FeatureSpot[] }[] = [];
    await Promise.all(
      [...groups.modelled].map(async ([object, features]) => {
        const model = set.models.get(object);
        if (!model?.root) return;
        const atlas = await prepareTextureAtlas(model);
        models.push({
          model: buildModel(model, colour, { merge: true, atlas }),
          features,
        });
      }),
    );
    if (disposed || mine !== generation) {
      for (const one of models) one.model.dispose();
      return { modelled: 0, markers: 0, skipped: 0 };
    }

    clear();
    let modelled = 0;
    for (const { model, features } of models) {
      built.push(model);
      instance(model.object, matricesOf(features), ownersOf(features));
      modelled += features.length;
    }
    if (groups.markers.length > 0) {
      const size = FEATURE_MARKER_ELMOS;
      const geometry = new THREE.BoxGeometry(size, size, size);
      // Anchored at its base, as a model is, so it stands on the ground.
      geometry.translate(0, size / 2, 0);
      const material = new THREE.MeshStandardMaterial({
        color: 0xb0a080,
        roughness: 1,
        metalness: 0,
      });
      ownMarker = { geometry, material };
      instance(
        new THREE.Mesh(geometry, material),
        matricesOf(groups.markers),
        ownersOf(groups.markers),
      );
    }
    place(null);
    handle.render();
    return {
      modelled,
      markers: groups.markers.length,
      skipped: groups.skipped,
    };
  };

  return {
    root,
    draw,
    setVisible: (visible) => {
      if (root.visible === visible) return;
      root.visible = visible;
      handle.render();
    },
    setHidden: (hidden) => {
      if (changed.length !== hiddenNow.length) {
        changed = new Uint8Array(hiddenNow.length);
      } else {
        changed.fill(0);
      }
      let any = false;
      for (let i = 0; i < hiddenNow.length; i++) {
        const now = hidden(i) ? 1 : 0;
        if (now === hiddenNow[i]) continue;
        hiddenNow[i] = now;
        changed[i] = 1;
        any = true;
      }
      if (any) place(changed);
    },
    dispose: () => {
      disposed = true;
      clear();
      root.removeFromParent();
    },
  };
}
