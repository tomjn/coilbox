/**
 * The rules of Automatic ground (issue #7359): rock on slopes, sand at the shore and a sea bed
 * under water. They lie on the author's ground or its cover, and follow the heights. The 3D
 * view works them out in its shader (`materialShader.ts`), and Compile in `auto_ground.rs`.
 */

import type { MaterialKind } from "./bindings";
import {
  type AutoGround,
  type MapDoc,
  type Material,
  RULES,
  type RuleName,
} from "./mapDoc";
import type { Heights } from "./playability";

/** The material of each rule until the author chooses another. */
export const FIRST_MATERIAL: Record<RuleName, MaterialKind> = {
  slopes: "rock",
  shore: "sand",
  seaBed: "seabed",
};

/** Tried on a hill across the water and a coast from 10 to 75 degrees steep: most of the
 *  coast has sand or rock, and there is little bare ground between them. */
const rulesAt = (on: boolean): AutoGround => ({
  slopes: { on, material: FIRST_MATERIAL.slopes, from: 30, to: 40 },
  shore: {
    ...{ on, material: FIRST_MATERIAL.shore },
    ...{ land: 64, water: 64, height: 16, steepest: 32 },
  },
  seaBed: { on, material: FIRST_MATERIAL.seaBed },
});
/** What a new Blank map starts with. */
export const RULES_ON = rulesAt(true);
const RULES_OFF = rulesAt(false);

export const rulesOf = (doc: MapDoc): AutoGround => doc.autoGround ?? RULES_OFF;

const isListed = (doc: MapDoc, id: string | undefined) =>
  doc.materials?.list.some((one) => one.id === id) ?? false;

/** The materials of the rules that are on. */
export function ruleMaterials(doc: MapDoc, rules = rulesOf(doc)): Material[] {
  const ids = RULES.flatMap((name) =>
    rules[name].on ? (rules[name].material ?? []) : [],
  );
  return (doc.materials?.list ?? []).filter(({ id }) => ids.includes(id));
}

/** The rules with only those on that do something, or undefined where none does. The painted
 *  sea floor covers the ground under water, so Sea bed is off with it. */
export function workingRules(
  doc: MapDoc,
  floorIsPainted: boolean,
): AutoGround | undefined {
  const rules = rulesOf(doc);
  const works = (name: RuleName) =>
    rules[name].on &&
    isListed(doc, rules[name].material) &&
    !(name === "seaBed" && floorIsPainted);
  if (!RULES.some(works)) return undefined;
  const { slopes, shore, seaBed } = rules;
  return {
    ...rules,
    slopes: { ...slopes, on: works("slopes") },
    shore: { ...shore, on: works("shore") },
    seaBed: { ...seaBed, on: works("seaBed") },
  };
}

/** Whether any of the ground is under water. */
export function hasWet({ words, minHeight, maxHeight }: Heights): boolean {
  const sea = (-minHeight / (maxHeight - minHeight)) * 65535;
  return words.some((word) => word < sea);
}
