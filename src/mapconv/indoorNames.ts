/**
 * What the pieces of indoor maps are called in the app's language (issue #7500).
 * `indoorPieces.json` has the names in English. Many are a kind and then what sets the
 * piece apart, such as `Wall bay, vent`, so each part between two commas is a text of its own.
 */

import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

/** By the English text, without a number or a letter at its end. */
const TEXTS: Record<string, MessageDescriptor> = {
  "Wall bay": msg({ message: "Wall bay", context: "an indoor piece" }),
  plain: msg({ message: "plain", context: "an indoor piece" }),
  vent: msg({ message: "vent", context: "an indoor piece" }),
  screen: msg({ message: "screen", context: "an indoor piece" }),
  light: msg({ message: "light", context: "an indoor piece" }),
  "red light": msg({ message: "red light", context: "an indoor piece" }),
  pipes: msg({ message: "pipes", context: "an indoor piece" }),
  locker: msg({ message: "locker", context: "an indoor piece" }),
  "Wall half bay": msg({
    message: "Wall half bay",
    context: "an indoor piece",
  }),
  "Slanted wall bay": msg({
    message: "Slanted wall bay",
    context: "an indoor piece",
  }),
  "Slanted wall half bay": msg({
    message: "Slanted wall half bay",
    context: "an indoor piece",
  }),
  "Wall buttress": msg({
    message: "Wall buttress",
    context: "an indoor piece",
  }),
  "Wall corner post": msg({
    message: "Wall corner post",
    context: "an indoor piece",
  }),
  "Wall corner": msg({ message: "Wall corner", context: "an indoor piece" }),
  inward: msg({ message: "inward", context: "an indoor piece" }),
  slanted: msg({ message: "slanted", context: "an indoor piece" }),
  "straight to slanted": msg({
    message: "straight to slanted",
    context: "an indoor piece",
  }),
  "slanted to straight": msg({
    message: "slanted to straight",
    context: "an indoor piece",
  }),
  outward: msg({ message: "outward", context: "an indoor piece" }),
  "Deck edge corner": msg({
    message: "Deck edge corner",
    context: "an indoor piece",
  }),
  "Deck corner post": msg({
    message: "Deck corner post",
    context: "an indoor piece",
  }),
  "Deck edge post": msg({
    message: "Deck edge post",
    context: "an indoor piece",
  }),
  "Deck corner tower": msg({
    message: "Deck corner tower",
    context: "an indoor piece",
  }),
  "Deck edge": msg({ message: "Deck edge", context: "an indoor piece" }),
  rail: msg({ message: "rail", context: "an indoor piece" }),
  bench: msg({ message: "bench", context: "an indoor piece" }),
  machine: msg({ message: "machine", context: "an indoor piece" }),
  window: msg({ message: "window", context: "an indoor piece" }),
  console: msg({ message: "console", context: "an indoor piece" }),
  "lamp mast": msg({ message: "lamp mast", context: "an indoor piece" }),
  tanks: msg({ message: "tanks", context: "an indoor piece" }),
  crates: msg({ message: "crates", context: "an indoor piece" }),
  "energy barrier": msg({
    message: "energy barrier",
    context: "an indoor piece",
  }),
  "half bay": msg({ message: "half bay", context: "an indoor piece" }),
  "Slanted deck edge": msg({
    message: "Slanted deck edge",
    context: "an indoor piece",
  }),
  "Hull side corner": msg({
    message: "Hull side corner",
    context: "an indoor piece",
  }),
  "Hull side post": msg({
    message: "Hull side post",
    context: "an indoor piece",
  }),
  "Hull side end at a deck": msg({
    message: "Hull side end at a deck",
    context: "an indoor piece",
  }),
  straight: msg({ message: "straight", context: "an indoor piece" }),
  "Hull side start at a deck": msg({
    message: "Hull side start at a deck",
    context: "an indoor piece",
  }),
  "Hull side": msg({ message: "Hull side", context: "an indoor piece" }),
  rib: msg({ message: "rib", context: "an indoor piece" }),
  lamp: msg({ message: "lamp", context: "an indoor piece" }),
  "Slanted hull side": msg({
    message: "Slanted hull side",
    context: "an indoor piece",
  }),
  "Outer armour corner": msg({
    message: "Outer armour corner",
    context: "an indoor piece",
  }),
  "Outer armour post": msg({
    message: "Outer armour post",
    context: "an indoor piece",
  }),
  "Outer armour end at a deck": msg({
    message: "Outer armour end at a deck",
    context: "an indoor piece",
  }),
  "Outer armour start at a deck": msg({
    message: "Outer armour start at a deck",
    context: "an indoor piece",
  }),
  "Outer armour": msg({ message: "Outer armour", context: "an indoor piece" }),
  buttress: msg({ message: "buttress", context: "an indoor piece" }),
  plate: msg({ message: "plate", context: "an indoor piece" }),
  "Slanted outer armour": msg({
    message: "Slanted outer armour",
    context: "an indoor piece",
  }),
  "Door filler": msg({ message: "Door filler", context: "an indoor piece" }),
  wide: msg({ message: "wide", context: "an indoor piece" }),
  "Lamp post": msg({ message: "Lamp post", context: "an indoor piece" }),
  Console: msg({ message: "Console", context: "an indoor piece" }),
  "Stasis cell": msg({ message: "Stasis cell", context: "an indoor piece" }),
  "Set piece": msg({ message: "Set piece", context: "an indoor piece" }),
  "crystal core": msg({ message: "crystal core", context: "an indoor piece" }),
  "Server rack": msg({ message: "Server rack", context: "an indoor piece" }),
  "Large specimen tank": msg({
    message: "Large specimen tank",
    context: "an indoor piece",
  }),
  "Specimen tanks": msg({
    message: "Specimen tanks",
    context: "an indoor piece",
  }),
  "Projection table": msg({
    message: "Projection table",
    context: "an indoor piece",
  }),
  "Leaning glass panel": msg({
    message: "Leaning glass panel",
    context: "an indoor piece",
  }),
  "Crate stack": msg({ message: "Crate stack", context: "an indoor piece" }),
  "Shell rack": msg({ message: "Shell rack", context: "an indoor piece" }),
  "Flood lamp": msg({ message: "Flood lamp", context: "an indoor piece" }),
  "Pipes beside a bridge": msg({
    message: "Pipes beside a bridge",
    context: "an indoor piece",
  }),
  "Crane gantry": msg({ message: "Crane gantry", context: "an indoor piece" }),
  "Emergency lamp": msg({
    message: "Emergency lamp",
    context: "an indoor piece",
  }),
  "Fallen plates": msg({
    message: "Fallen plates",
    context: "an indoor piece",
  }),
  "Fallen girder": msg({
    message: "Fallen girder",
    context: "an indoor piece",
  }),
  "Wrecked machine": msg({
    message: "Wrecked machine",
    context: "an indoor piece",
  }),
  "Toppled crates": msg({
    message: "Toppled crates",
    context: "an indoor piece",
  }),
  "Round medallion": msg({
    message: "Round medallion",
    context: "an indoor piece",
  }),
  "Large medallion": msg({
    message: "Large medallion",
    context: "an indoor piece",
  }),
  "Octagon medallion": msg({
    message: "Octagon medallion",
    context: "an indoor piece",
  }),
  "Floor rings": msg({ message: "Floor rings", context: "an indoor piece" }),
  "Round pad": msg({ message: "Round pad", context: "an indoor piece" }),
  "Floor hatch": msg({ message: "Floor hatch", context: "an indoor piece" }),
  "Vehicle lift hatch": msg({
    message: "Vehicle lift hatch",
    context: "an indoor piece",
  }),
  "Floor grille": msg({ message: "Floor grille", context: "an indoor piece" }),
  "Floor grating": msg({
    message: "Floor grating",
    context: "an indoor piece",
  }),
  "Floor emblem": msg({ message: "Floor emblem", context: "an indoor piece" }),
  "Cable trunk": msg({ message: "Cable trunk", context: "an indoor piece" }),
  "silo hatch": msg({ message: "silo hatch", context: "an indoor piece" }),
  "containment vessel": msg({
    message: "containment vessel",
    context: "an indoor piece",
  }),
  "ring of glass": msg({
    message: "ring of glass",
    context: "an indoor piece",
  }),
  "Hull plate": msg({ message: "Hull plate", context: "an indoor piece" }),
  "Roof fan": msg({ message: "Roof fan", context: "an indoor piece" }),
  "Roof hatch": msg({ message: "Roof hatch", context: "an indoor piece" }),
  "Roof duct": msg({ message: "Roof duct", context: "an indoor piece" }),
  "Cooling fins": msg({ message: "Cooling fins", context: "an indoor piece" }),
  "Roof antenna": msg({ message: "Roof antenna", context: "an indoor piece" }),
  "Roof pipes": msg({ message: "Roof pipes", context: "an indoor piece" }),
  "Perimeter pylon": msg({
    message: "Perimeter pylon",
    context: "an indoor piece",
  }),
  "Main engine": msg({ message: "Main engine", context: "an indoor piece" }),
  "Hull fin": msg({ message: "Hull fin", context: "an indoor piece" }),
  left: msg({ message: "left", context: "an indoor piece" }),
  right: msg({ message: "right", context: "an indoor piece" }),
  "Observatory dome": msg({
    message: "Observatory dome",
    context: "an indoor piece",
  }),
  "Docking arm": msg({ message: "Docking arm", context: "an indoor piece" }),
  "Metal spot": msg({ message: "Metal spot", context: "an indoor piece" }),
  poor: msg({ message: "poor", context: "an indoor piece" }),
  normal: msg({ message: "normal", context: "an indoor piece" }),
  rich: msg({ message: "rich", context: "an indoor piece" }),
  Vent: msg({ message: "Vent", context: "an indoor piece" }),
  Clamp: msg({ message: "Clamp", context: "an indoor piece" }),
  "one light": msg({ message: "one light", context: "an indoor piece" }),
  "two lights": msg({ message: "two lights", context: "an indoor piece" }),
  "three lights": msg({ message: "three lights", context: "an indoor piece" }),
  "Vent clamp": msg({ message: "Vent clamp", context: "an indoor piece" }),
  "Raw metal": msg({ message: "Raw metal", context: "an indoor piece" }),
  small: msg({ message: "small", context: "an indoor piece" }),
  medium: msg({ message: "medium", context: "an indoor piece" }),
  large: msg({ message: "large", context: "an indoor piece" }),
  "Metal feed trunk": msg({
    message: "Metal feed trunk",
    context: "an indoor piece",
  }),
  end: msg({ message: "end", context: "an indoor piece" }),
  "Vent stack": msg({ message: "Vent stack", context: "an indoor piece" }),
  Door: msg({ message: "Door", context: "an indoor piece" }),
  open: msg({ message: "open", context: "an indoor piece" }),
  shut: msg({ message: "shut", context: "an indoor piece" }),
  broken: msg({ message: "broken", context: "an indoor piece" }),
};

/** A name of a piece as it is on screen. A text that is not in the list stays in English. */
export const indoorName = (label: string): string =>
  label
    .split(", ")
    .map((text) => {
      const [, plain, end = ""] = /^(.*?)( [A-H]| \d+)?$/.exec(text) ?? [];
      return plain && Object.hasOwn(TEXTS, plain)
        ? `${i18n._(TEXTS[plain])}${end}`
        : text;
    })
    .join(", ");
