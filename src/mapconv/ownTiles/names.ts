/**
 * The names of coilbox's own terrain tiles in the app's language. The set, and each map
 * project with a copy of one, stores them in English.
 */

import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { SET_ID, SET_NAME } from "./pieces";

/** By the English name without the number at its end. */
const NAMES: Record<string, MessageDescriptor> = {
  "Level ground": msg`Level ground`,
  "Level ground, small": msg`Level ground, small`,
  "Slope, straight": msg`Slope, straight`,
  "Slope, outer corner": msg`Slope, outer corner`,
  "Slope, inner corner": msg`Slope, inner corner`,
  "Slope, two opposite corners": msg`Slope, two opposite corners`,
  "Cliff, straight": msg`Cliff, straight`,
  "Cliff, outer corner": msg`Cliff, outer corner`,
  "Cliff, inner corner": msg`Cliff, inner corner`,
  "Cliff with a ramp": msg`Cliff with a ramp`,
  "Slope into cliff": msg`Slope into cliff`,
  "Coast, straight": msg`Coast, straight`,
  "Coast, bay": msg`Coast, bay`,
  "Coast, headland": msg`Coast, headland`,
  "Coast, two opposite corners": msg`Coast, two opposite corners`,
  "Open sea": msg`Open sea`,
  "River, straight": msg`River, straight`,
  "River, bend": msg`River, bend`,
  "River, fork": msg`River, fork`,
  "River, spring": msg`River, spring`,
  "River, ford": msg`River, ford`,
  "River, mouth": msg`River, mouth`,
  Hill: msg`Hill`,
  Ridge: msg`Ridge`,
  Crater: msg`Crater`,
  Pond: msg`Pond`,
  "Plateau with one ramp": msg`Plateau with one ramp`,
  "Plateau with two ramps": msg`Plateau with two ramps`,
};

/** What to show for a tile that is stored as `name`. One from any other set, or that
 *  somebody has renamed, keeps the name it has. */
export function tileName(set: string, name: string): string {
  if (set !== SET_ID) return name;
  const [, plain, number] = /^(.*?)( \d+)?$/.exec(name) ?? [];
  if (!plain || !Object.hasOwn(NAMES, plain)) return name;
  return `${i18n._(NAMES[plain])}${number ?? ""}`;
}

/** The same for the name of a set, which is its id where it has none. */
export const setName = (id: string, name = id): string =>
  id === SET_ID && name === SET_NAME
    ? i18n._(msg({ message: "Temperate", context: "tile set" }))
    : name;
