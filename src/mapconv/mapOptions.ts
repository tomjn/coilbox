/** Editing a map's options (issue #6095): the list behind `mapoptions.lua`, and
 *  what the lobby's panel is shown from it. */

import type { ConfigOption } from "@/content/bindings";
import type { MapOption, MapOptionType } from "./bindings";

/** Lower case letters, numbers and underscores, as a typed key is kept. */
export const cleanKey = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");

/** `base`, or `base_2` and so on, whichever no entry uses. */
export function freeKey(base: string, taken: string[]): string {
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

export function newOption(
  type: MapOptionType,
  options: MapOption[],
): MapOption {
  return withType(
    {
      key: freeKey(
        type === "section" ? "section" : "option",
        options.map((o) => o.key),
      ),
      name: "",
      desc: "",
      type,
      def: "",
      min: "",
      max: "",
      step: "",
      maxlen: "",
      items: [],
      section: "",
    },
    type,
  );
}

/** `option` as a `type`, with a default that type can hold. */
export function withType(option: MapOption, type: MapOptionType): MapOption {
  const items =
    type === "list" && option.items.length === 0
      ? [{ key: "item", name: "", desc: "" }]
      : option.items;
  const def =
    type === "bool" ? "0" : type === "list" ? (items[0]?.key ?? "") : "";
  return { ...option, type, items, def };
}

/** Move the entry at `from` so that it lands at `to`. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [held] = next.splice(from, 1);
  next.splice(to, 0, held);
  return next;
}

/** `options` with the one at `index` replaced. A section whose key changed
 *  keeps the options shown under it. */
export function withOptionAt(
  options: MapOption[],
  index: number,
  next: MapOption,
): MapOption[] {
  const before = options[index];
  const renamed = before.type === "section" && before.key !== next.key;
  const gone = before.type === "section" && next.type !== "section";
  return options.map((o, i) => {
    if (i === index) return next;
    if ((renamed || gone) && o.section === before.key)
      return { ...o, section: gone ? "" : next.key };
    return o;
  });
}

export function withoutOption(
  options: MapOption[],
  index: number,
): MapOption[] {
  const removed = options[index];
  return options
    .filter((_, i) => i !== index)
    .map((o) =>
      removed.type === "section" && o.section === removed.key
        ? { ...o, section: "" }
        : o,
    );
}

const numberOf = (text: string) =>
  text.trim() === "" || !Number.isFinite(Number(text))
    ? undefined
    : Number(text);

/** The options as unitsync would report them to a lobby. */
export function toConfigOptions(options: MapOption[]): ConfigOption[] {
  const seen = new Set<string>();
  return options
    .filter((o) => o.key !== "" && !seen.has(o.key) && seen.add(o.key))
    .map((o) => ({
      key: o.key,
      name: o.name || o.key,
      description: o.desc || undefined,
      type: o.type,
      section: o.section || undefined,
      default:
        o.type === "section"
          ? undefined
          : o.type === "list" && !o.items.some((i) => i.key === o.def)
            ? o.items[0]?.key
            : o.def,
      numberMin: numberOf(o.min),
      numberMax: numberOf(o.max),
      numberStep: numberOf(o.step),
      listItems:
        o.type === "list"
          ? o.items.map((i) => ({ key: i.key, name: i.name || i.key }))
          : undefined,
    }));
}
