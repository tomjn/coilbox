/**
 * The `mapinfo.lua` settings no other section of the Compile page has a field
 * for: the logic behind the Other settings section.
 */
import keysFile from "@/data/engineMapInfoKeys.json";
import type { MapinfoSetting, SettingEdit, SettingValue } from "./bindings";

export type SettingKind = "number" | "text" | "bool" | "float3" | "float4";

/** A change the page holds until Write mapinfo.lua, as typed. */
export interface OtherEdit {
  path: string[];
  kind: SettingKind;
  /** A list's parts, or the one value. `null` removes the setting. */
  raw: string | string[] | null;
}

/** A setting the section lists. */
export interface SettingRow {
  path: string[];
  name: string;
  kind: SettingKind;
  raw: string | string[];
  /** Worked out by the file, so it is only shown. */
  computed: boolean;
  warning?: string;
}

interface EngineKey {
  key: string;
  type: string;
  default?: number | string | boolean | number[];
}

/** Keys another section has a field for, or the compile writes. Lowercase. */
const COVERED = new Set(
  [
    "description",
    "author",
    "gravity",
    "tidalStrength",
    "maxMetal",
    "extractorRadius",
    "notDeformable",
    "voidWater",
    "autoShowMetal",
    ...[
      "minWind",
      "maxWind",
      "fogStart",
      "fogEnd",
      "fogColor",
      "skyColor",
      "sunColor",
      "cloudColor",
      "cloudDensity",
    ].map((k) => `atmosphere.${k}`),
    ...[
      "sunDir",
      "groundAmbientColor",
      "groundDiffuseColor",
      "groundSpecularColor",
      "groundShadowDensity",
      "unitAmbientColor",
      "unitDiffuseColor",
      "unitSpecularColor",
      "unitShadowDensity",
    ].map((k) => `lighting.${k}`),
    ...[
      "surfaceColor",
      "surfaceAlpha",
      "absorb",
      "baseColor",
      "minColor",
      "planeColor",
      "damage",
    ].map((k) => `water.${k}`),
    "smf.minHeight",
    "smf.maxHeight",
  ].map((k) => k.toLowerCase()),
);

/** The engine's keys the section can add. A `*` is a terrain type's number. */
export const OTHER_KEYS = (keysFile.keys as EngineKey[]).filter(
  (k) => !k.key.includes("*") && !COVERED.has(k.key.toLowerCase()),
);

const WARNINGS = new Map(
  keysFile.warned.map((w) => [w.key.toLowerCase(), w.message]),
);

/** The keys to look up in the file. The `custom` entries come back unasked. */
export const LOOKUP_PATHS: string[][] = [
  ...OTHER_KEYS.map((k) => k.key),
  ...keysFile.warned.map((w) => w.key),
].map((k) => k.split("."));

/** Paths match ignoring case, as the engine lowercases every key. */
export const settingId = (path: string[]) => path.join(".").toLowerCase();

/** A list of three numbers named as a colour gets the colour field. */
export const isColour = (row: Pick<SettingRow, "kind" | "name">) =>
  row.kind === "float3" && /color$/i.test(row.name);

function kindOf(value: SettingValue): SettingKind {
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return "number";
  if (typeof value === "string") return "text";
  return value.length === 4 ? "float4" : "float3";
}

const toRaw = (value: SettingValue): string | string[] =>
  Array.isArray(value) ? value.map(String) : String(value);

export function emptyRaw(kind: SettingKind): string | string[] {
  if (kind === "float3") return ["", "", ""];
  if (kind === "float4") return ["", "", "", ""];
  return kind === "bool" ? "false" : "";
}

/** A new edit for one of the engine's keys, starting at the engine's default. */
export function addKey(key: string): OtherEdit | undefined {
  const k = OTHER_KEYS.find((k) => k.key === key);
  if (!k) return undefined;
  const kind = k.type as SettingKind;
  return {
    path: key.split("."),
    kind,
    raw: k.default === undefined ? emptyRaw(kind) : toRaw(k.default),
  };
}

/** The text as a finite number, or `undefined` when it is blank or not one. */
export function finite(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** The value typed, or `undefined` while it does not read. */
function typed(edit: OtherEdit): SettingValue | undefined {
  const { kind, raw } = edit;
  if (Array.isArray(raw)) {
    const parts = raw.map(finite);
    return parts.every((p) => p !== undefined)
      ? (parts as number[])
      : undefined;
  }
  if (raw === null) return undefined;
  if (kind === "bool") return raw === "true";
  return kind === "number" ? finite(raw) : raw;
}

/** The changes to send. A value that does not read yet is left out. */
export function toSettingEdits(edits: OtherEdit[]): SettingEdit[] {
  return edits.flatMap((e): SettingEdit[] => {
    if (e.raw === null) return [{ path: e.path, value: null }];
    const value = typed(e);
    return value === undefined ? [] : [{ path: e.path, value }];
  });
}

/** The file's settings with the page's changes over them. */
export function settingRows(
  file: MapinfoSetting[],
  edits: OtherEdit[],
): SettingRow[] {
  const pending = new Map(edits.map((e) => [settingId(e.path), e]));
  const row = (
    path: string[],
    kind: SettingKind,
    raw: string | string[],
    computed = false,
  ): SettingRow => ({
    path,
    name: path.join("."),
    kind,
    raw,
    computed,
    warning: WARNINGS.get(settingId(path)),
  });
  const rows: SettingRow[] = [];
  for (const s of file) {
    const id = settingId(s.path);
    const edit = pending.get(id);
    pending.delete(id);
    if (s.value === null) rows.push(row(s.path, "text", s.shown, true));
    else if (!edit) rows.push(row(s.path, kindOf(s.value), toRaw(s.value)));
    else if (edit.raw !== null) rows.push(row(s.path, edit.kind, edit.raw));
  }
  for (const e of pending.values()) {
    if (e.raw !== null) rows.push(row(e.path, e.kind, e.raw));
  }
  return rows;
}

const without = (edits: OtherEdit[], id: string) =>
  edits.filter((e) => settingId(e.path) !== id);

/** The edits with `edit` in. One that puts the file's value back is dropped. */
export function withEdit(
  file: MapinfoSetting[],
  edits: OtherEdit[],
  edit: OtherEdit,
): OtherEdit[] {
  const id = settingId(edit.path);
  const has = file.find((s) => settingId(s.path) === id)?.value;
  const same =
    has != null &&
    edit.raw !== null &&
    JSON.stringify(toRaw(has)) === JSON.stringify(edit.raw);
  return same ? without(edits, id) : [...without(edits, id), edit];
}

/** The edits with the setting at `path` removed. */
export function withRemoved(
  file: MapinfoSetting[],
  edits: OtherEdit[],
  path: string[],
): OtherEdit[] {
  const id = settingId(path);
  const rest = without(edits, id);
  return file.some((s) => settingId(s.path) === id)
    ? [...rest, { path, kind: "text", raw: null }]
    : rest;
}
