/**
 * What a metal spot earns with a game's extractor (issue #7369).
 *
 * The engine adds up `extractsMetal * maxMetal * byte` under the extractor and
 * pays that each second (`CExtractorBuilding::SetExtractionRangeAndDepth`), and
 * a spot's amount is that sum for `extractsMetal` 0.001 (`EXTRACTS_METAL`).
 * A game's scripts can change the income, which is not counted here.
 */

import { slopeTolerance, type TerrainLimits } from "@/blueprint/buildable";
import type { Footprint } from "@/blueprint/footprint";
import type { UnitDatasetEntry } from "@/content/bindings";
import { field, flag } from "@/workshop/moveClasses";
import { textRedirect, unitDisplayName } from "@/workshop/unitName";

import { EXTRACTS_METAL } from "./metalSpots";
import { floatsOnWater, num } from "./playability";

export interface Extractor {
  /** The unit's key in the game's definitions. */
  id: string;
  name: string;
  extractsMetal: number;
}

/** Whether a unit extracts metal, which takes one that stands still
 *  (`UnitDef::IsImmobileUnit`). A movement class alone does not make it move. */
function extracts(def: Record<string, unknown>): boolean {
  const speed = num(field(def, "speed"), num(field(def, "maxvelocity"), 0));
  const moves = flag(field(def, "canmove")) && speed !== 0;
  return (
    num(field(def, "extractsmetal"), 0) > 0 &&
    !moves &&
    !flag(field(def, "canfly"))
  );
}

/** What decides where an extractor can stand. */
export interface Footing {
  /** In build squares, 16 elmos a side. */
  footprint: Footprint;
  limits: TerrainLimits;
}

/** The footings of a game's extractors, each once, with the engine's own default
 *  for each field that a def leaves out (`UnitDef.cpp`). The numbers are the 32 bit
 *  ones that the engine keeps, so that ground exactly at a limit is within it. */
export function extractorFootings(
  units: Record<string, Record<string, unknown>>,
): Footing[] {
  const found = new Map<string, Footing>();
  for (const id of Object.keys(units).sort()) {
    const def = units[id];
    if (!extracts(def)) continue;
    const read = (key: string, fallback: number) =>
      Math.fround(num(field(def, key), fallback));
    const side = (key: string) =>
      Math.max(1, Math.trunc(num(field(def, key), 1)));
    const footing: Footing = {
      footprint: { x: side("footprintx"), z: side("footprintz") },
      limits: {
        tolerance: Math.fround(slopeTolerance(read("maxslope", 0))),
        floats: floatsOnWater(def),
        waterline: read("waterline", 0),
        minWaterDepth: read("minwaterdepth", -10e6),
        maxWaterDepth: read("maxwaterdepth", 10e6),
        levelGround: flag(field(def, "levelground") ?? true),
      },
    };
    const same = JSON.stringify(footing);
    if (!found.has(same)) found.set(same, footing);
  }
  return [...found.values()];
}

/**
 * The units that stand still and extract metal, the lowest first and then by
 * name. Those with one name and one `extractsMetal`, often one for each faction,
 * are one entry.
 */
export function extractorsOf(
  units: Record<string, Record<string, unknown>>,
  dataset: readonly UnitDatasetEntry[] = [],
): Extractor[] {
  const entries = new Map(dataset.map((e) => [e.name.toLowerCase(), e]));
  const found = new Map<string, Extractor>();
  for (const id of Object.keys(units).sort()) {
    const def = units[id];
    if (!extracts(def)) continue;
    const extractsMetal = num(field(def, "extractsmetal"), 0);
    const redirect = textRedirect(def);
    const name = unitDisplayName(
      id,
      def,
      entries.get(id.toLowerCase()),
      redirect ? entries.get(redirect) : undefined,
    );
    const same = JSON.stringify([name, extractsMetal]);
    if (!found.has(same)) found.set(same, { id, name, extractsMetal });
  }
  return [...found.values()].sort(
    (a, b) => a.extractsMetal - b.extractsMetal || a.name.localeCompare(b.name),
  );
}

/** The metal a second an extractor takes on a spot of `metal`. */
export const incomeOf = (metal: number, extractsMetal: number): number =>
  (metal * extractsMetal) / EXTRACTS_METAL;

/** The amount a spot needs for an extractor to take `income` a second, rounded
 *  to nine places as `docSpots` rounds. */
export const amountFor = (income: number, extractsMetal: number): number =>
  Math.round(((income * EXTRACTS_METAL) / extractsMetal) * 1e9) / 1e9;
