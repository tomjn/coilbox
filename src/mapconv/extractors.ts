/**
 * What a metal spot earns with a game's extractor (issue #7369).
 *
 * The engine adds up `extractsMetal * maxMetal * byte` under the extractor and
 * pays that each second (`CExtractorBuilding::SetExtractionRangeAndDepth`), and
 * a spot's amount is that sum for `extractsMetal` 0.001 (`EXTRACTS_METAL`).
 * A game's scripts can change the income, which is not counted here.
 */

import type { UnitDatasetEntry } from "@/content/bindings";
import { field } from "@/workshop/moveClasses";
import { textRedirect, unitDisplayName } from "@/workshop/unitName";

import { EXTRACTS_METAL } from "./metalSpots";

export interface Extractor {
  /** The unit's key in the game's definitions. */
  id: string;
  name: string;
  extractsMetal: number;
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
    const extractsMetal = Number(field(def, "extractsmetal") ?? 0);
    if (!(extractsMetal > 0) || field(def, "movementclass") !== undefined)
      continue;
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

/** An income as it is shown: to two decimals, and one under 1 to two digits, so
 *  that a few thousandths do not read as 0. */
export const incomeText = (income: number): string =>
  String(
    Math.abs(income) < 1
      ? Number(income.toPrecision(2))
      : Math.round(income * 100) / 100,
  );
