/**
 * What `mcImportFeatures` read, as features the document can take (issue
 * #6086). Pure, so it tests without the page.
 */

import type { FeatureImport } from "./bindings";
import { randomRot } from "./featureEdits";
import type { MapFeature } from "./mapDoc";
import { normalRot } from "./symmetry";

/**
 * The read features that stand on the map, with an angle drawn for each that
 * asks for a random one, and how many were off the map and left out. `random`
 * is `Math.random`'s shape.
 */
export function importedFeatures(
  read: FeatureImport["features"],
  worldWidth: number,
  worldHeight: number,
  random: () => number = Math.random,
): { features: MapFeature[]; offMap: number } {
  const features: MapFeature[] = [];
  for (const { name, x, z, rot } of read) {
    if (x < 0 || z < 0 || x > worldWidth || z > worldHeight) continue;
    features.push({
      name,
      x,
      z,
      rot: rot === null ? randomRot(random) : normalRot(rot),
    });
  }
  return { features, offMap: read.length - features.length };
}
