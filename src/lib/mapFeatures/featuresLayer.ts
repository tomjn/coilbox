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
  MIRRORS,
  prepareTextureAtlas,
} from "@/content/unitModel";
import type { MapScene3D } from "@/lib/mapScene";
import { UNOWNED_COLOR } from "@/placement/placements";
import { worldToScene } from "@/placement/scene";
import { groundHeight, type HeightField } from "@/placement/terrain";
import type { FeatureLight } from "./gameLight";

/** How wide the stand-in for a feature with no readable model is, in elmos.
 *  About a tree's trunk and crown, so a forest of them reads as a forest of
 *  something rather than as units. */
export const FEATURE_MARKER_ELMOS = 16;

/** The size of the post that stands for a feature the engine draws nothing
 *  for, in elmos: thin enough not to hide a forest, tall enough to see from
 *  across the map. */
export const FEATURE_POST_WIDTH_ELMOS = 12;
export const FEATURE_POST_HEIGHT_ELMOS = 96;

/** The colour of a geothermal vent's post, and of a post for a type with no
 *  model, as sRGB hex. */
export const VENT_POST_COLOUR = 0xe8743b;
export const UNKNOWN_POST_COLOUR = 0xc03fa5;

/** Whether a feature type is a geothermal vent. The engine turns any map
 *  feature whose name contains `geovent` into one, whatever the game defines. */
export function isGeovent(type: string): boolean {
  return type.toLowerCase().includes("geovent");
}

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
  /** How the game lights them, where that is known and wanted. */
  light?: FeatureLight;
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

/** The same for a caller that has the heights as a function. */
export interface FeatureHeights {
  /** The height of the ground in elmos. */
  groundAt: (pos: { x: number; z: number }) => number;
  worldWidth: number;
  worldHeight: number;
}

/** How a map's features divide up for drawing. */
export interface FeatureGroups {
  /** Features whose model read, by the model's `object`. */
  modelled: Map<string, FeatureSpot[]>;
  /** Features whose type names a model that did not read. */
  markers: FeatureSpot[];
  /** Geothermal vents, which have no model. */
  vents: FeatureSpot[];
  /** Features of a type the game does not define, or defines with no model,
   *  other than vents. */
  unmodelled: FeatureSpot[];
  /** Features drawn as nothing: the vents and the unmodelled. */
  skipped: number;
}

/** Sort a map's features into what draws as a model, what draws as a marker
 *  and what the engine would not draw at all. */
export function groupFeatures(set: MapFeatureSet): FeatureGroups {
  const modelled = new Map<string, FeatureSpot[]>();
  const markers: FeatureSpot[] = [];
  const vents: FeatureSpot[] = [];
  const unmodelled: FeatureSpot[] = [];
  for (const feature of set.placed) {
    const object = set.types.get(feature.type)?.object;
    if (!object) {
      (isGeovent(feature.type) ? vents : unmodelled).push(feature);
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
  return {
    modelled,
    markers,
    vents,
    unmodelled,
    skipped: vents.length + unmodelled.length,
  };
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
  ground: FeatureGround | FeatureHeights,
  scale: number,
  out: THREE.Matrix4 = new THREE.Matrix4(),
): THREE.Matrix4 {
  const at = worldToScene(
    feature,
    ground.worldWidth,
    ground.worldHeight,
    scale,
  );
  const height =
    "groundAt" in ground
      ? ground.groundAt(feature)
      : groundHeight(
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
  /** Features drawn as a post, because they have no model and the layer was
   *  asked to show them. */
  posts: number;
  /** Features drawn as nothing, as the engine would. */
  skipped: number;
}

export interface FeaturesLayerOptions {
  /**
   * Draw a feature that has no model as a small flat topped post, orange for a
   * geothermal vent and purple for any other type, rather than as nothing.
   * For a view of a map being made, where the author must see everything the
   * map places.
   */
  posts?: boolean;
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
  /**
   * Turn each feature to the rotation at its index in the set's `placed`,
   * without building anything again. It holds for the set being drawn too.
   */
  turn: (rotations: readonly number[]) => void;
  /**
   * Stand each feature on this ground in place of the last, without building
   * anything again. It holds for the set being drawn too.
   */
  stand: (on: FeatureGround | FeatureHeights) => void;
  dispose: () => void;
}

/** Put a map's features on a built map scene, standing on `ground`. */
export function createFeaturesLayer(
  handle: MapScene3D,
  ground: FeatureGround | FeatureHeights,
  options: FeaturesLayerOptions = {},
): FeaturesLayer {
  const root = new THREE.Group();
  root.name = "map-features";
  handle.scene.add(root);

  /** Built models and markers of the current pass, disposed with it. */
  let built: BuiltModel[] = [];
  let stopMirrors: (() => void) | undefined;
  let own: {
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
  }[] = [];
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
    /** Where the mesh is in its model. */
    local: THREE.Matrix4;
  }[] = [];
  /** The features of the set being drawn, and what `turn` last gave them. */
  let spots: readonly FeatureSpot[] = [];
  let rotations: readonly number[] | null = null;
  let standsOn = ground;
  /** The copies are not yet those of `spots`. */
  let isBuilding = false;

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
    stopMirrors?.();
    stopMirrors = undefined;
    for (const one of built) one.dispose();
    built = [];
    for (const one of own) {
      one.geometry.dispose();
      one.material.dispose();
    }
    own = [];
  };

  /** The matrices of a list of features, worked out once per list and shared
   *  by every mesh of their model. */
  const matricesOf = (features: readonly FeatureSpot[]): THREE.Matrix4[] =>
    features.map((f) => featureMatrix(f, standsOn, handle.scale));

  /** Put each copy where the last `turn` and the ground have it. */
  const moveAll = () => {
    const to = rotations;
    const at = matricesOf(
      to
        ? spots.map((spot, i) => ({
            ...spot,
            rotation: to[i] ?? spot.rotation,
          }))
        : spots,
    );
    const each = new THREE.Matrix4();
    for (const { owner, shown, local } of copies) {
      owner.forEach((feature, k) => {
        each.multiplyMatrices(at[feature], local).toArray(shown, k * 16);
      });
    }
    place(null);
    for (const { mesh } of copies) mesh.computeBoundingSphere();
  };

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
        local: node.matrixWorld.clone(),
      });
      root.add(mesh);
    });
  };

  const draw = async (set: MapFeatureSet): Promise<FeatureDrawResult> => {
    generation++;
    const mine = generation;
    isBuilding = true;
    hiddenNow = new Uint8Array(set.placed.length);
    spots = set.placed;
    rotations = null;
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
          model: buildModel(model, colour, {
            ...{ merge: true, atlas, light: set.light },
          }),
          features,
        });
      }),
    );
    if (disposed || mine !== generation) {
      for (const one of models) one.model.dispose();
      return { modelled: 0, markers: 0, posts: 0, skipped: 0 };
    }

    clear();
    isBuilding = false;
    let modelled = 0;
    for (const { model, features } of models) {
      built.push(model);
      instance(model.object, matricesOf(features), ownersOf(features));
      modelled += features.length;
    }
    const mirrors = new Set<THREE.MeshStandardMaterial>();
    for (const { mesh } of copies) {
      const { material } = mesh;
      if (
        material instanceof THREE.MeshStandardMaterial &&
        material.userData[MIRRORS]
      )
        mirrors.add(material);
    }
    stopMirrors = handle.reflections?.add([...mirrors]);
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
      own.push({ geometry, material });
      instance(
        new THREE.Mesh(geometry, material),
        matricesOf(groups.markers),
        ownersOf(groups.markers),
      );
    }
    if (options.posts) {
      for (const [features, colour] of [
        [groups.vents, VENT_POST_COLOUR],
        [groups.unmodelled, UNKNOWN_POST_COLOUR],
      ] as const) {
        if (features.length === 0) continue;
        const geometry = new THREE.BoxGeometry(
          FEATURE_POST_WIDTH_ELMOS,
          FEATURE_POST_HEIGHT_ELMOS,
          FEATURE_POST_WIDTH_ELMOS,
        );
        // Anchored at its base, as a model is, so it stands on the ground.
        geometry.translate(0, FEATURE_POST_HEIGHT_ELMOS / 2, 0);
        const material = new THREE.MeshStandardMaterial({
          color: colour,
          roughness: 1,
          metalness: 0,
        });
        own.push({ geometry, material });
        instance(
          new THREE.Mesh(geometry, material),
          matricesOf(features),
          ownersOf(features),
        );
      }
    }
    place(null);
    if (rotations) moveAll();
    handle.render();
    return {
      modelled,
      markers: groups.markers.length,
      posts: options.posts ? groups.skipped : 0,
      skipped: options.posts ? 0 : groups.skipped,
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
    turn: (next) => {
      rotations = next;
      moveAll();
      handle.render();
    },
    stand: (on) => {
      if (on === standsOn) return;
      standsOn = on;
      // A set that is still being built has other copies than those on the view.
      if (isBuilding) return;
      moveAll();
      handle.render();
    },
    dispose: () => {
      disposed = true;
      clear();
      root.removeFromParent();
    },
  };
}
