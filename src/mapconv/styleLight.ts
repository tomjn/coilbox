/**
 * The sky and the light that go with a style of rooms (issue #7506). They are on the map as the
 * sky of a Look is, so the same code takes them off again and undoes them. `lookSkies.ts` has the
 * values.
 */

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { MapinfoRead } from "./bindings";
import { hasOwnSky } from "./coilboxSky";
import { PLAIN_SKY, STYLE_SKIES } from "./lookSkies";
import type { MapDoc, TileLook } from "./mapDoc";
import type { MapinfoDraft } from "./mapinfoForm";
import { ROOM_STYLES, type RoomStyle } from "./roomGround";
import {
  ENGINE,
  inEffect,
  lookInEffect,
  type PageInfo,
  skyBoxOf,
} from "./tileLook";

export const STYLE_NAMES: Record<RoomStyle, MessageDescriptor> = {
  military: msg({ message: "Military base", context: "a style of rooms" }),
  flagship: msg({ message: "Flagship", context: "a style of rooms" }),
  research: msg({ message: "Research outpost", context: "a style of rooms" }),
  dim: msg({ message: "Dim base", context: "a style of rooms" }),
};

const settingsOf = (style: RoomStyle) => ({
  planet: `coilbox ${style}`,
  water: null,
});

/** The light of a style as the document has it. */
export const styleLook = (style: RoomStyle): TileLook => ({
  ...{ set: "", settings: settingsOf(style), ownGround: true },
});

/** The style whose light this is, by what the document calls it. */
export const styleOfSky = (planet: string | undefined) =>
  ROOM_STYLES.find((one) => settingsOf(one).planet === planet?.toLowerCase());

const planetOf = (look: TileLook | undefined) => {
  const { planet } = (look?.settings ?? {}) as { planet?: unknown };
  return typeof planet === "string" ? planet : undefined;
};

/** Whether the map has all of the light of a style. */
export const hasStyleLight = (style: RoomStyle, page: PageInfo) =>
  lookInEffect(settingsOf(style), page);

type Field = keyof (typeof STYLE_SKIES)[keyof typeof STYLE_SKIES];
const FIELDS = Object.keys(STYLE_SKIES["coilbox military"]) as Field[];
/** Those that a sky without a picture is painted in. */
const SKY_FIELDS: readonly Field[] = [
  ...(["skyColor", "fogColor", "cloudColor", "cloudDensity"] as const),
];

/** Whether the map has a value of its author's in one of these. A file that coilbox made has the
 *  engine's own, and a new Blank map has {@link PLAIN_SKY}. `given` is the style that it has. */
function hasOwn(
  fields: readonly Field[],
  page: PageInfo,
  given?: RoomStyle,
): boolean {
  const plain: Partial<MapinfoDraft>[] = [ENGINE, PLAIN_SKY];
  if (given) plain.push(STYLE_SKIES[`coilbox ${given}`]);
  return fields.some((key) => {
    const { draft, file } = page;
    const isBlank = [draft[key]].flat().every((part) => part.trim() === "");
    if (isBlank && file.form?.[key as keyof MapinfoRead] == null) return false;
    return !plain.some(
      (one) =>
        one[key] !== undefined &&
        key in
          inEffect({ fields: { [key]: one[key] }, other: [] }, page).fields,
    );
  });
}

/** Fog that lies over no room. It has to start below the 1 where a game sees no further: up to 0.2.26,
 *  Splinter Faction has rain by how far below that it is once a player turns the weather off. The
 *  engine divides by the difference of the two. */
const ROOM_FOG = { fogStart: 0.995, fogEnd: 1 };

/** The fog that a map with rooms gets, or nothing where the author chose one. */
export const roomFog = (page: PageInfo) =>
  hasOwn(["fogStart", "fogEnd"], page) ? {} : ROOM_FOG;

/** Whether the light, the sky or the Look of the map is one that its author chose. A style may not
 *  replace those. What the author has changed of the light of a style stays without this. */
export function choseLight({ tileLook }: MapDoc, page: PageInfo): boolean {
  if (tileLook) return !styleOfSky(planetOf(tileLook));
  return hasOwnSky(skyBoxOf(page)) || hasOwn(FIELDS, page);
}

/** Whether the colours of the sky are ones that the author chose, for a map that nobody asked for
 *  stars on. */
export function choseSky({ tileLook }: MapDoc, page: PageInfo): boolean {
  const given = styleOfSky(planetOf(tileLook));
  return (!!tileLook && !given) || hasOwn(SKY_FIELDS, page, given);
}
