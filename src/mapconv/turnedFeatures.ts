/**
 * The placed features that a map file cannot hold as they are (issue #7489). The engine makes
 * every feature of a map file with a facing of south (`CFeatureHandler::LoadFeaturesFromMap`),
 * so the ground a long one blocks does not turn with its model. `Spring.CreateFeature` takes
 * the facing from the heading, so coilbox places those with Lua and leaves the rest in the file.
 */

import { t } from "@lingui/core/macro";
import { errorText } from "@/lib/helpers";
import { mcResizeLeft } from "./bindings";
import type { MapFeature } from "./mapDoc";

/** What a feature type's definition says of the ground it blocks. */
export interface Footprint {
  name: string;
  footprintX: number;
  footprintZ: number;
  blocking: boolean;
}

/** The engine's heading for an angle in degrees, as `heading` in `features.rs` has it. */
function headingOf(rot: number): number {
  const steps = (rot / 360) * 65536;
  // Rust rounds a half away from zero.
  return ((Math.sign(steps) * Math.round(Math.abs(steps))) << 16) >> 16;
}

/** Whether the engine's `GetFacingFromHeading` answers east or west, which swaps the two sides
 *  of a footprint. */
export function facesSideways(rot: number): boolean {
  const heading = headingOf(rot);
  return heading >= 0
    ? heading >= 8192 && heading < 24576
    : heading < -8192 && heading >= -24576;
}

/** A footprint's side as the engine reads it: a whole number, and at least 1. */
const side = (squares: number) => Math.max(1, Math.trunc(squares));

/** The features that would block the wrong ground from the map file. A type that is not in
 *  `types` is not one of them. */
export function blocksWrongGround(
  features: readonly MapFeature[],
  types: ReadonlyMap<string, Footprint>,
): MapFeature[] {
  return features.filter((f) => {
    const type = types.get(f.name.toLowerCase());
    return (
      type?.blocking &&
      side(type.footprintX) !== side(type.footprintZ) &&
      facesSideways(f.rot)
    );
  });
}

/** What keeps coilbox's list out of the map, or out of the game: the author's own list, or the
 *  author's own start of LuaGaia, which may not run coilbox's gadget. Null when nothing does.
 *  Where that cannot be told the features stay in the map file. */
export async function whyNoLua(
  outDir: string,
  folder: string,
): Promise<string | null> {
  try {
    const { places, scripts } = await mcResizeLeft({ outDir, folder });
    const file =
      places.find((path) => path.includes("featureplacer/")) ??
      scripts.find((path) => /^luagaia\/(main|draw)\.lua$/i.test(path));
    return file === undefined ? null : t`the map has its own ${file}`;
  } catch (e) {
    return errorText(e);
  }
}

/** How the features go into a map whose features are written in the map file. */
export interface FeatureSplit {
  /** Those the map file holds. */
  inFile: MapFeature[];
  /** Those Lua places. */
  withLua: MapFeature[];
  /** Those that block the wrong ground, because Lua cannot place them. */
  wrong: MapFeature[];
  /** Why it cannot. */
  why: string | null;
}

/** Splits `features` in two. The types are read only where one is turned sideways. */
export async function splitFeatures(
  features: MapFeature[],
  outDir: string,
  folder: string,
  readTypes: () => Promise<ReadonlyMap<string, Footprint>>,
): Promise<FeatureSplit> {
  const whole = { inFile: features, withLua: [], wrong: [], why: null };
  if (!features.some((f) => facesSideways(f.rot))) return whole;
  const turned = blocksWrongGround(features, await readTypes());
  if (turned.length === 0) return whole;
  const why = await whyNoLua(outDir, folder);
  if (why !== null) return { ...whole, wrong: turned, why };
  const apart = new Set(turned);
  return {
    inFile: features.filter((f) => !apart.has(f)),
    withLua: turned,
    wrong: [],
    why,
  };
}
