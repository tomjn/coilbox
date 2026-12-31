/**
 * The placed features that a map file cannot hold as they are (issue #7489). The engine makes
 * every feature of a map file with a facing of south (`CFeatureHandler::LoadFeaturesFromMap`),
 * so the ground a long one blocks does not turn with its model. `Spring.CreateFeature` takes
 * the facing from the heading, so coilbox places those with Lua and leaves the rest in the file.
 *
 * The pieces of indoor maps go with Lua as well (issue #7495), because a map file holds whole
 * elmos and a wall at 45 degrees would show gaps.
 *
 * Vents can not stay in the file either once the map has a `LuaGaia/main.lua` (issue #7520).
 */

import { t } from "@lingui/core/macro";
import { INDOOR_PREFIX } from "@/lego/indoorPieces";
import { errorText } from "@/lib/helpers";
import { isGeovent } from "@/lib/mapFeatures/featuresLayer";
import { mcResizeLeft } from "./bindings";
import { isVent } from "./featureEdits";
import type { MapFeature } from "./mapDoc";

/** What a feature type's definition says of the ground it blocks, and of vents. */
export interface Footprint {
  name: string;
  footprintX: number;
  footprintZ: number;
  blocking: boolean;
  /** Whether it is a geothermal vent. */
  geoThermal?: boolean;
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

/** The geothermal vents, which the engine knows by their definition, and those of no definition
 *  by their name. */
export function ventsOf(
  features: readonly MapFeature[],
  types: ReadonlyMap<string, Footprint>,
): MapFeature[] {
  return features.filter(({ name }) => {
    const type = types.get(name.toLowerCase());
    return type ? type.geoThermal === true : isGeovent(name);
  });
}

/** What the map's folder says of its Lua. */
export interface MapLua {
  /** What keeps coilbox's list out of the map, or out of the game: the author's own list, or the
   *  author's own start of LuaGaia, which may not run coilbox's gadget. Null when nothing does.
   *  Where that cannot be told the features stay in the map file. */
  why: string | null;
  /** Whether the map starts LuaGaia without coilbox's list too. Then the game's own gadgets for
   *  it run, and Splinter Faction has one that deletes the vents of the map file. */
  runsGaia: boolean;
}

export async function readMapLua(
  outDir: string,
  folder: string,
): Promise<MapLua> {
  try {
    const { places, scripts, runsGaia } = await mcResizeLeft({
      outDir,
      folder,
    });
    const file =
      places.find((path) => path.includes("featureplacer/")) ??
      scripts.find((path) => /^luagaia\/(main|draw)\.lua$/i.test(path));
    return {
      why: file === undefined ? null : t`the map has its own ${file}`,
      runsGaia,
    };
  } catch (e) {
    return { why: errorText(e), runsGaia: false };
  }
}

/** How the features go into a map whose features are written in the map file. */
export interface FeatureSplit {
  /** Those the map file holds. */
  inFile: MapFeature[];
  /** Those Lua places. */
  withLua: MapFeature[];
  /** The vents of `inFile`, which Lua places instead where the map starts LuaGaia. That is known
   *  only once Compile has written the map's other gadgets. */
  vents: MapFeature[];
  /** Whether it does before that. */
  runsGaia: boolean;
  /** Those that block the wrong ground, because Lua cannot place them. */
  wrong: MapFeature[];
  /** Why it cannot. */
  why: string | null;
}

/** Splits `features` in two. The types are read only where they can matter. */
export async function splitFeatures(
  features: MapFeature[],
  outDir: string,
  folder: string,
  readTypes: () => Promise<ReadonlyMap<string, Footprint>>,
): Promise<FeatureSplit> {
  const whole: FeatureSplit = {
    ...{ inFile: features, withLua: [], vents: [], runsGaia: false },
    ...{ wrong: [], why: null },
  };
  // Any type but the engine's own vent can be one of the author's.
  const types = features.some((f) => facesSideways(f.rot) || !isVent(f.name))
    ? await readTypes()
    : new Map<string, Footprint>();
  const turned = blocksWrongGround(features, types);
  const vents = ventsOf(features, types);
  const pieces = features.filter((f) =>
    f.name.toLowerCase().startsWith(INDOOR_PREFIX),
  );
  if (turned.length + vents.length + pieces.length === 0) return whole;
  const { why, runsGaia } = await readMapLua(outDir, folder);
  if (why !== null) return { ...whole, runsGaia, wrong: turned, why };
  if (turned.length + pieces.length === 0) return { ...whole, runsGaia, vents };
  // The list starts LuaGaia, so the vents go in it as well.
  const apart = new Set([...turned, ...vents, ...pieces]);
  return {
    ...whole,
    inFile: features.filter((f) => !apart.has(f)),
    withLua: features.filter((f) => apart.has(f)),
    runsGaia,
  };
}
