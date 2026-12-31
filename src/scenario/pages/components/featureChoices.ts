/**
 * What the feature picker lists (issue #5842): every feature type the game and
 * the map define, the ones that belong to a unit set apart, and a search over
 * both.
 *
 * Plain values only, so the grouping is tested without a picker on screen. The
 * picker itself is `FeaturePicker.tsx`.
 */

import type { FeatureType, UnitModelResult } from "@/content/bindings";

/** A feature type as the picker lists it. A map that carries its own marks each
 *  with `thisMap` (issue #6088), whose model no game archive holds. */
export type PickerFeature = FeatureType & {
  thisMap?: { object?: string; model?: UnitModelResult };
  /** What a piece of indoor maps is called on screen (issue #7495). */
  piece?: string;
};

/** The feature types, split the way the picker heads them. */
export interface FeatureChoices {
  /** The pieces of indoor maps. */
  pieces: PickerFeature[];
  /** The features the map being made carries itself. */
  thisMap: PickerFeature[];
  /** The game's and the map's own features: trees, rocks, geovents. */
  scenery: FeatureType[];
  /** The corpses and heaps a unit leaves, named `<unit>_<name>`. */
  remains: FeatureType[];
}

/**
 * Whether a feature type is one a unit leaves behind.
 *
 * The engine names a feature a unit carries `<unit>_<name>`, so a type is a
 * unit's when what comes before one of its underscores is the name of one of
 * the game's units. Every underscore is tried, because a unit's own name can
 * hold one.
 */
export function isUnitRemains(
  name: string,
  units: ReadonlySet<string>,
): boolean {
  for (let at = name.indexOf("_"); at > 0; at = name.indexOf("_", at + 1)) {
    if (units.has(name.slice(0, at))) return true;
  }
  return false;
}

/**
 * The types that match `query`, in their own order, split into scenery and a
 * unit's remains. A query matches a type's name or its model's, ignoring case,
 * so "rock" finds a type whose model is a rock under any name. It matches what a
 * piece is called on screen too.
 */
export function featureChoices(
  features: readonly PickerFeature[],
  units: ReadonlySet<string>,
  query = "",
): FeatureChoices {
  const q = query.trim().toLowerCase();
  const pieces: PickerFeature[] = [];
  const thisMap: PickerFeature[] = [];
  const scenery: FeatureType[] = [];
  const remains: FeatureType[] = [];
  for (const feature of features) {
    if (
      q &&
      !feature.name.toLowerCase().includes(q) &&
      !(feature.object ?? "").toLowerCase().includes(q) &&
      !(feature.piece ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    if (feature.piece) pieces.push(feature);
    else if (feature.thisMap) thisMap.push(feature);
    else (isUnitRemains(feature.name, units) ? remains : scenery).push(feature);
  }
  return { pieces, thisMap, scenery, remains };
}
