/**
 * Changes to the rules of Automatic features (issue #7426). Each answers a whole document, so
 * that each is one step for undo.
 */

import { asPlaced } from "./featureRules";
import {
  type FeatureRule,
  type MapDoc,
  type MapFeature,
  OWN_GROUND,
} from "./mapDoc";
import { coverOf } from "./materialEdits";

export const rulesIn = (doc: MapDoc): FeatureRule[] => doc.featureRules ?? [];

/** What a new rule is made for. The author can change all of it. */
export type RuleKind = "trees" | "rocks";

type Numbers = Pick<
  FeatureRule,
  | ("slopeFrom" | "slopeTo" | "heightFrom" | "heightTo")
  | ("cliffDistance" | "cliffSlope" | "density" | "spacing" | "groups")
  | ("metalDistance" | "startDistance" | "avoidRoads" | "avoidFeatures")
>;

const AWAY = {
  ...{ metalDistance: 96, startDistance: 256 },
  ...{ avoidRoads: true, avoidFeatures: true },
};

/** Chosen by eye on a hill with a cliff, a lake and a road, with the pines of Metal Factions
 *  and the rocks of Splinter Faction. */
const FIRST: Record<RuleKind, Numbers> = {
  trees: {
    ...{ slopeFrom: 0, slopeTo: 32, heightFrom: 4 },
    ...{ cliffDistance: 0, cliffSlope: 30 },
    ...{ density: 85, spacing: 32, groups: 92, ...AWAY },
  },
  rocks: {
    ...{ slopeFrom: 0, slopeTo: 30, heightFrom: 0 },
    ...{ cliffDistance: 160, cliffSlope: 35 },
    ...{ density: 75, spacing: 32, groups: 70, ...AWAY },
  },
};

/** The side of a map, in elmos, that gets the spacing above. */
const USUAL_SIDE = 16 * 512;

/** `map` has the sides of the map in elmos. */
export function newRule(
  doc: MapDoc,
  kind: RuleKind,
  map: { width: number; height: number },
  seed = Math.floor(Math.random() * 2 ** 31),
): FeatureRule {
  const first = FIRST[kind];
  // On a larger map trees stand further apart, so that it has no more of them. The engine has
  // no room for what a map of 32 by 32 would get.
  const wider =
    kind === "trees"
      ? Math.max(1, Math.sqrt(map.width * map.height) / USUAL_SIDE)
      : 1;
  return {
    id: crypto.randomUUID(),
    types: [],
    // Rocks lie on whatever is under the cliff.
    materials: kind === "trees" ? [coverOf(doc)?.id ?? OWN_GROUND] : [],
    ...first,
    spacing: Math.round(first.spacing * wider),
    seed,
    origin: { x: 0, z: 0 },
  };
}

function withRules(doc: MapDoc, rules: FeatureRule[]): MapDoc {
  if (rules.length > 0) return { ...doc, featureRules: rules };
  const { featureRules: _, ...rest } = doc;
  return rest as MapDoc;
}

/** Adds a rule under the others. A document that has places no feature takes those of the
 *  project's own files, or they would be gone from the map. */
export function addFeatureRule(
  doc: MapDoc,
  rule: FeatureRule,
  fromFiles: readonly MapFeature[],
): MapDoc {
  const rules = rulesIn(doc);
  const takes = doc.features.length + rules.length === 0;
  return withRules(takes ? { ...doc, features: [...fromFiles] } : doc, [
    ...rules,
    rule,
  ]);
}

export type FeatureRuleChange = Partial<
  Numbers & Pick<FeatureRule, "types" | "materials">
>;

export const changeFeatureRule = (
  doc: MapDoc,
  id: string,
  change: FeatureRuleChange,
): MapDoc =>
  withRules(
    doc,
    rulesIn(doc).map((rule) => {
      if (rule.id !== id) return rule;
      const next = { ...rule, ...change };
      // A limit that is taken away is not in the file.
      for (const key of ["heightFrom", "heightTo"] as const)
        if (next[key] === undefined) delete next[key];
      return next;
    }),
  );

export const removeFeatureRule = (doc: MapDoc, id: string): MapDoc =>
  withRules(
    doc,
    rulesIn(doc).filter((rule) => rule.id !== id),
  );

/** The rules with another name for one of the map's own features. */
export function renameInRules(doc: MapDoc, from: string, to: string): MapDoc {
  const isIt = (name: string) => name.toLowerCase() === from.toLowerCase();
  if (!rulesIn(doc).some(({ types }) => types.some(isIt))) return doc;
  return withRules(
    doc,
    rulesIn(doc).map((rule) => ({
      ...rule,
      types: rule.types.map((name) => (isIt(name) ? to : name)),
    })),
  );
}

/** Makes the features of a rule the author's own, and takes the rule away. */
export function takeOverRule(
  doc: MapDoc,
  id: string,
  made: readonly MapFeature[],
): MapDoc {
  const rule = rulesIn(doc).find((one) => one.id === id);
  if (!rule) return doc;
  const features = [...doc.features, ...asPlaced(rule, made)];
  return removeFeatureRule({ ...doc, features }, id);
}
