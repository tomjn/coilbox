/**
 * The track's features on the replay's 3D map as their own models (#5840):
 * the map's trees and rocks, and the wrecks the match left.
 *
 * They are drawn from the track's header rather than from the map's own list,
 * because the recorder lists every feature the engine had, with the frames it
 * was there from and to. So a tree reclaimed or burnt during the match goes
 * when it went, and a wreck stands as long as it lasted, at its rotation.
 */

import type {
  FeatureSpot,
  FeaturesLayer,
  MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import type { ReplayTrackHeader } from "../bindings";
import type { ModelFeatures } from "./unitDots3d";

type TrackFeatures = ReplayTrackHeader["features"];

/** Each of the header's features as the features layer draws it, in the
 *  header's order, so a feature's index is the same in both. */
export function trackFeatureSpots(
  header: Pick<ReplayTrackHeader, "featureDefs" | "features">,
): FeatureSpot[] {
  const { def, x, z, rotation } = header.features;
  return def.map((d, i) => ({
    type: (header.featureDefs[d] ?? "").toLowerCase(),
    x: x[i],
    z: z[i],
    rotation: rotation[i] ?? 0,
  }));
}

/** Whether feature `i` is hidden at `frame`: not made yet, already gone, or
 *  part of the map's scenery while `scenery` is off. */
export function featureHidden(
  features: TrackFeatures,
  i: number,
  frame: number,
  scenery: boolean,
): boolean {
  if (frame < features.first[i] || frame > features.last[i]) return true;
  return !scenery && !features.wreck[i];
}

/** The track's features on `layer`, which has drawn `set` made from
 *  `trackFeatureSpots` of the same header. */
export function modelFeatures(
  layer: FeaturesLayer,
  features: TrackFeatures,
  set: MapFeatureSet,
  scenery: boolean,
): ModelFeatures {
  // A feature whose type names a model is drawn as it or, when the model would
  // not read, as the layer's marker box.
  const drawn = Uint8Array.from(set.placed, (f) =>
    set.types.get(f.type)?.object ? 1 : 0,
  );
  return {
    showAt(frame) {
      layer.setHidden((i) => featureHidden(features, i, frame, scenery));
    },
    drawn: (feature) => drawn[feature] === 1,
  };
}
