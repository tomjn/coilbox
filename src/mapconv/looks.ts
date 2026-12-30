/**
 * The Looks that a map can be given in one step (issue #7427). A Look has two halves. Its sky,
 * fog, sun and water are a `tileLook`, as a world's are (`worlds.ts`), so the later of the two
 * replaces the other. Its ground is the cover and the materials of Automatic ground, and
 * `groundLook` in the document says which Look set those.
 */

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { FIRST_MATERIAL, rulesOf } from "./autoGround";
import type { MaterialKind } from "./bindings";
import type { LookPlanet } from "./lookSkies";
import {
  type MapDoc,
  type Material,
  RULES,
  type RuleName,
  type TileLook,
} from "./mapDoc";
import {
  changeRule,
  coverOf,
  coverWith,
  isFormer,
  materialsOf,
  withLays,
  withRenewed,
} from "./materialEdits";
import { lookInEffect, lookSettings, type PageInfo } from "./tileLook";

export interface Look {
  /** What the document calls it. */
  id: "plain" | "temperate" | "desert" | "snow" | "metal";
  name: MessageDescriptor;
  /** The world of its sky, or null for the author's own sky. */
  planet: LookPlanet | null;
  cover: MaterialKind | null;
  rules: Record<RuleName, MaterialKind>;
  /** Those of its rules that had another material in a coilbox from before. A map with that one
   *  still has what the Look gave it, and not a choice of the author's. */
  former?: Partial<Record<RuleName, MaterialKind>>;
}

/** What a new Blank map is without any other. */
export const PLAIN: Look = {
  id: "plain",
  name: msg({ message: "Plain", context: "look of a map" }),
  planet: null,
  cover: null,
  rules: FIRST_MATERIAL,
};

export const LOOKS: readonly Look[] = [
  PLAIN,
  {
    id: "temperate",
    name: msg({ message: "Temperate", context: "look of a map" }),
    planet: "coilbox temperate",
    cover: "grass",
    rules: { slopes: "rock", shore: "soil", seaBed: "seabed" },
  },
  {
    id: "desert",
    name: msg({ message: "Desert", context: "look of a map" }),
    planet: "coilbox desert",
    cover: "sand",
    rules: { slopes: "rock", shore: "sand", seaBed: "seabed" },
  },
  {
    id: "snow",
    name: msg({ message: "Snow", context: "look of a map" }),
    planet: "coilbox snow",
    cover: "snow",
    rules: { slopes: "rock", shore: "soil", seaBed: "seabed" },
    former: { shore: "rock" },
  },
  {
    id: "metal",
    name: msg({ message: "Metal", context: "look of a map" }),
    planet: "coilbox metal",
    cover: "metal",
    rules: { slopes: "metalRibs", shore: "metal", seaBed: "metalRibs" },
  },
];

/** The Look with this id, or undefined for one that this coilbox does not know. */
export const lookCalled = (id: string | undefined) =>
  LOOKS.find((look) => look.id === id);

/** The Look whose sky this is, or undefined for that of a world. */
export const lookOfSky = (planet: string | undefined) =>
  LOOKS.find(
    (look) => look.planet !== null && look.planet === planet?.toLowerCase(),
  );

/** The sky of a Look as the document has it, or undefined for the author's own. */
export const skyOf = ({ planet }: Look): TileLook | undefined =>
  planet === null
    ? undefined
    : { set: "", settings: { planet, water: null }, ownGround: true };

/** The materials of a Look, each once. */
export const kindsOf = ({ cover, rules }: Look): MaterialKind[] => [
  ...new Set([...(cover ? [cover] : []), ...RULES.map((name) => rules[name])]),
];

/**
 * The document with the ground of a Look: its cover, and the materials of the three rules,
 * which are on. What differs from the ground of the last Look is the author's and stays. With
 * no last Look all of it is set. The numbers of the rules stay.
 *
 * `copies` has the materials of the Look, for those that the list has not. A metal from
 * before gets the picture and the shine of today everywhere on the map.
 */
export function withGroundLook(
  before: MapDoc,
  look: Look,
  copies: ReadonlyMap<string, Material>,
): MapDoc {
  const doc = kindsOf(look).reduce(
    (next, kind) => withRenewed(next, copies.get(kind)),
    before,
  );
  const last = lookCalled(doc.groundLook);
  const material = (kind: MaterialKind) =>
    materialsOf(doc).find(({ id }) => id === kind) ?? copies.get(kind);
  let next = doc;
  if (!last || (coverOf(doc)?.id ?? null) === last.cover)
    next = coverWith(next, (look.cover && material(look.cover)) || null);
  for (const name of RULES) {
    const rule = rulesOf(doc)[name];
    const isLasts =
      !last ||
      rule.material === last.rules[name] ||
      (rule.material !== undefined && rule.material === last.former?.[name]);
    const on = !last || rule.on;
    next = changeRule(
      next,
      name,
      { on },
      isLasts ? material(look.rules[name]) : undefined,
    );
  }
  return { ...withLays(next, look.id), groundLook: look.id };
}

/** Whether the map has the ground that a Look sets. It has not while a material of the Look is
 *  one from before, so that picking the Look brings the one of today. */
function hasGround(doc: MapDoc, look: Look): boolean {
  const { cover, rules } = look;
  const kinds: string[] = kindsOf(look);
  return (
    !materialsOf(doc).some((one) => kinds.includes(one.id) && isFormer(one)) &&
    (coverOf(doc)?.id ?? null) === cover &&
    RULES.every((name) => {
      const { on, material } = rulesOf(doc)[name];
      return on && material === rules[name];
    })
  );
}

/** The Look that the map has all of, ground and sky, or undefined for none. */
export function shownLook(doc: MapDoc, page: PageInfo): Look | undefined {
  const sky = lookSettings(doc.tileLook?.settings);
  const look = doc.tileLook ? lookOfSky(sky?.planet) : PLAIN;
  if (!look || !hasGround(doc, look)) return undefined;
  return !sky || lookInEffect(sky, page) ? look : undefined;
}
