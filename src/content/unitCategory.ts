/**
 * What a unit is for (#3848). Rust decides it, with `classify` in the
 * `coilbox-unit-class` crate, and sends it as `class` on every unit of a unit
 * dataset and of a stored unit list (#5623). So the app, the replay runner and
 * the hub sort units by one rule, and the replay opening, the map layers and
 * the library analytics read the answer here rather than working it out.
 */

import type { UnitDatasetEntry } from "./bindings";

export const UNIT_CATEGORIES = [
  "economy",
  "defence",
  "offence",
  "factory",
  "builder",
  "intelligence",
  "transport",
  "unclassified",
] as const;

export type UnitCategory = (typeof UNIT_CATEGORIES)[number];

/** The class Rust gave a unit. A unit Rust never saw, such as one known only
 *  by its name, is unclassified. */
export function classifyUnit(
  unit: Pick<UnitDatasetEntry, "class">,
): UnitCategory {
  return unit.class ?? "unclassified";
}
