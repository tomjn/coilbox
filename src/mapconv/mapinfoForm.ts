import type {
  MapAppearance,
  MapinfoForm,
  MapinfoRead,
  TerrainTypeForm,
} from "./bindings";
import { type OtherEdit, settingId } from "./mapinfoSettings";

/**
 * The Compile page's `mapinfo.lua` fields, held as strings so an empty field
 * means "the page has no opinion". An empty field is left out of the request,
 * so the writer keeps whatever an existing file says or, for a new file, uses
 * its own default.
 */
export interface MapinfoDraft {
  name: string;
  shortname: string;
  description: string;
  author: string;
  version: string;
  /** `#rrggbb`, or empty for the default. */
  skyColor: string;
  fogColor: string;
  sunColor: string;
  groundAmbientColor: string;
  groundDiffuseColor: string;
  waterSurfaceColor: string;
  sunDir: [string, string, string];
  waterSurfaceAlpha: string;
  terrainHardness: string;
  /**
   * One row per team. `null` means the page has no opinion, so the file's teams
   * stay. A list, even an empty one, is the page's say: rows taken out are taken
   * out of the file, and an empty list removes the start positions.
   */
  startRows: { x: string; z: string }[] | null;
  // Gameplay. Numbers as text, and flags as "", "true" or "false".
  gravity: string;
  tidalStrength: string;
  maxMetal: string;
  extractorRadius: string;
  notDeformable: string;
  voidWater: string;
  autoShowMetal: string;
  minWind: string;
  maxWind: string;
  // Atmosphere.
  fogStart: string;
  fogEnd: string;
  cloudColor: string;
  cloudDensity: string;
  // Water.
  /** Red, green and blue absorption per elmo of depth. Numbers, not a colour:
   *  real values are a few thousandths, finer than a colour picker steps. */
  waterAbsorb: [string, string, string];
  waterBaseColor: string;
  waterMinColor: string;
  waterPlaneColor: string;
  waterDamage: string;
  // Lighting.
  groundSpecularColor: string;
  groundShadowDensity: string;
  unitAmbientColor: string;
  unitDiffuseColor: string;
  unitSpecularColor: string;
  unitShadowDensity: string;
  /**
   * One row per terrain type. `null` means the page has no opinion, so the
   * file's types stay. Rows only set their own fields: taking a row out does
   * not take its type out of the file.
   */
  terrainRows: TerrainRow[] | null;
  /** The Other settings section's changes, sent beside the form. */
  other: OtherEdit[];
}

/** A terrain type row as typed. `receiveTracks` is "", "true" or "false". */
export interface TerrainRow {
  index: string;
  name: string;
  hardness: string;
  receiveTracks: string;
  tank: string;
  kbot: string;
  hover: string;
  ship: string;
}

export const emptyTerrainRow: TerrainRow = {
  index: "",
  name: "",
  hardness: "",
  receiveTracks: "",
  tank: "",
  kbot: "",
  hover: "",
  ship: "",
};

export const defaultMapinfoDraft: MapinfoDraft = {
  name: "",
  shortname: "",
  description: "",
  author: "",
  version: "",
  skyColor: "",
  fogColor: "",
  sunColor: "",
  groundAmbientColor: "",
  groundDiffuseColor: "",
  waterSurfaceColor: "",
  sunDir: ["", "", ""],
  waterSurfaceAlpha: "",
  terrainHardness: "",
  startRows: null,
  gravity: "",
  tidalStrength: "",
  maxMetal: "",
  extractorRadius: "",
  notDeformable: "",
  voidWater: "",
  autoShowMetal: "",
  minWind: "",
  maxWind: "",
  fogStart: "",
  fogEnd: "",
  cloudColor: "",
  cloudDensity: "",
  waterAbsorb: ["", "", ""],
  waterBaseColor: "",
  waterMinColor: "",
  waterPlaneColor: "",
  waterDamage: "",
  groundSpecularColor: "",
  groundShadowDensity: "",
  unitAmbientColor: "",
  unitDiffuseColor: "",
  unitSpecularColor: "",
  unitShadowDensity: "",
  terrainRows: null,
  other: [],
};

export type ColourKey =
  | "skyColor"
  | "fogColor"
  | "sunColor"
  | "groundAmbientColor"
  | "groundDiffuseColor"
  | "waterSurfaceColor"
  | "cloudColor"
  | "waterBaseColor"
  | "waterMinColor"
  | "waterPlaneColor"
  | "groundSpecularColor"
  | "unitAmbientColor"
  | "unitDiffuseColor"
  | "unitSpecularColor";

type Rgb = [number, number, number];

/** The colour fields of the Sky and light and Water sections, in form order. */
export const SECTION_COLOURS = {
  sky: [
    "skyColor",
    "fogColor",
    "sunColor",
    "groundAmbientColor",
    "groundDiffuseColor",
    "cloudColor",
    "groundSpecularColor",
    "unitAmbientColor",
    "unitDiffuseColor",
    "unitSpecularColor",
  ],
  water: [
    "waterSurfaceColor",
    "waterPlaneColor",
    "waterBaseColor",
    "waterMinColor",
  ],
} satisfies Record<string, ColourKey[]>;

/** The colours a section's fields set, for its swatches. */
export function sectionColours(
  d: MapinfoDraft,
  section: keyof typeof SECTION_COLOURS,
): string[] {
  return SECTION_COLOURS[section].map((k) => d[k]);
}

/** What the writer uses for a new file, which is also the engine's own default. */
export const COLOUR_DEFAULTS: Record<ColourKey, Rgb> = {
  skyColor: [0.1, 0.15, 0.7],
  fogColor: [0.7, 0.7, 0.8],
  sunColor: [1, 1, 1],
  groundAmbientColor: [0.5, 0.5, 0.5],
  groundDiffuseColor: [0.5, 0.5, 0.5],
  waterSurfaceColor: [0.75, 0.8, 0.85],
  // `rts/Map/MapInfo.cpp`: cloudColor line 164, water colours lines 239 to 248,
  // lighting lines 214 to 219. The engine's unit specular default is the unit
  // diffuse colour.
  cloudColor: [1, 1, 1],
  waterBaseColor: [0, 0, 0],
  waterMinColor: [0, 0, 0],
  waterPlaneColor: [0, 0.4, 0],
  groundSpecularColor: [0.1, 0.1, 0.1],
  unitAmbientColor: [0.4, 0.4, 0.4],
  unitDiffuseColor: [0.7, 0.7, 0.7],
  unitSpecularColor: [0.7, 0.7, 0.7],
};

/** The writer's `water.surfaceAlpha` for a new file. */
export const WATER_ALPHA_DEFAULT = 0.55;

/** The engine's defaults for the numbers the page writes, for placeholders. */
export const NUMBER_DEFAULTS = {
  gravity: 130,
  tidalStrength: 0,
  maxMetal: 0.02,
  extractorRadius: 500,
  minWind: 5,
  maxWind: 25,
  fogStart: 0.1,
  fogEnd: 1,
  cloudDensity: 0.5,
  waterDamage: 0,
  groundShadowDensity: 0.8,
  unitShadowDensity: 0.8,
  terrainHardness: 1,
  terrainSpeed: 1,
} as const;

export const SUN_DIR_DEFAULT: Rgb = [0, 1, 2];

const channel = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, "0");

/** `[0.1, 0.15, 0.7]` as `#1a26b3`. */
export function rgbToHex(c: Rgb): string {
  return `#${c.map(channel).join("")}`;
}

/** `#1a26b3` as three values in 0 to 1, rounded to three places. */
export function hexToRgb(hex: string): Rgb | undefined {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return undefined;
  const v = (s: string) =>
    Math.round((Number.parseInt(s, 16) / 255) * 1000) / 1000;
  return [v(m[1]), v(m[2]), v(m[3])];
}

function text(s: string): string | undefined {
  const t = s.trim();
  return t === "" ? undefined : t;
}

function finite(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** A number from 0 to 1. */
function opacity(s: string): number | undefined {
  const n = finite(s);
  return n !== undefined && n >= 0 && n <= 1 ? n : undefined;
}

/** A number of zero or more. */
function nonNegative(s: string): number | undefined {
  const n = finite(s);
  return n !== undefined && n >= 0 ? n : undefined;
}

/** Water absorption, sent only when all three parts are numbers of 0 or more. */
function absorb(parts: [string, string, string]): Rgb | undefined {
  const n = parts.map(nonNegative);
  return n.every((v) => v !== undefined) ? (n as Rgb) : undefined;
}

/** A number above zero. */
function positive(s: string): number | undefined {
  const n = finite(s);
  return n !== undefined && n > 0 ? n : undefined;
}

/** "true" and "false" as booleans, anything else as no opinion. */
function flag(s: string): boolean | undefined {
  return s === "true" ? true : s === "false" ? false : undefined;
}

/** A whole number from 0 to 255, the range of a typemap value. */
function terrainIndex(s: string): number | undefined {
  const n = finite(s);
  return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 255
    ? n
    : undefined;
}

function terrainTypes(
  rows: TerrainRow[] | null,
): TerrainTypeForm[] | undefined {
  if (rows === null) return undefined;
  const out: TerrainTypeForm[] = [];
  for (const r of rows) {
    const index = terrainIndex(r.index);
    if (index === undefined) continue;
    out.push({
      index,
      name: text(r.name),
      hardness: positive(r.hardness),
      receiveTracks: flag(r.receiveTracks),
      tank: nonNegative(r.tank),
      kbot: nonNegative(r.kbot),
      hover: nonNegative(r.hover),
      ship: nonNegative(r.ship),
    });
  }
  return out;
}

/** The request body for `mc_write_mapinfo`. Empty and unreadable fields are left out. */
export function toMapinfoForm(d: MapinfoDraft): MapinfoForm {
  const sun = d.sunDir.map(finite);
  const sunDir =
    sun.every((n) => n !== undefined) && sun.some((n) => n !== 0)
      ? (sun as Rgb)
      : undefined;
  return {
    name: text(d.name),
    shortname: text(d.shortname),
    description: text(d.description),
    author: text(d.author),
    version: text(d.version),
    skyColor: hexToRgb(d.skyColor),
    fogColor: hexToRgb(d.fogColor),
    sunColor: hexToRgb(d.sunColor),
    sunDir,
    groundAmbientColor: hexToRgb(d.groundAmbientColor),
    groundDiffuseColor: hexToRgb(d.groundDiffuseColor),
    waterSurfaceColor: hexToRgb(d.waterSurfaceColor),
    waterSurfaceAlpha: nonNegative(d.waterSurfaceAlpha),
    terrainHardness: finite(d.terrainHardness),
    // One slot per row. A row with a missing coordinate is null, not dropped,
    // because the slot's position is the team number the writer uses.
    startPositions: d.startRows?.map((p) => {
      const x = finite(p.x);
      const z = finite(p.z);
      return x === undefined || z === undefined ? null : { x, z };
    }),
    gravity: positive(d.gravity),
    tidalStrength: nonNegative(d.tidalStrength),
    maxMetal: nonNegative(d.maxMetal),
    extractorRadius: nonNegative(d.extractorRadius),
    notDeformable: flag(d.notDeformable),
    voidWater: flag(d.voidWater),
    autoShowMetal: flag(d.autoShowMetal),
    minWind: nonNegative(d.minWind),
    maxWind: nonNegative(d.maxWind),
    fogStart: finite(d.fogStart),
    fogEnd: finite(d.fogEnd),
    cloudColor: hexToRgb(d.cloudColor),
    cloudDensity: nonNegative(d.cloudDensity),
    waterAbsorb: absorb(d.waterAbsorb),
    waterBaseColor: hexToRgb(d.waterBaseColor),
    waterMinColor: hexToRgb(d.waterMinColor),
    waterPlaneColor: hexToRgb(d.waterPlaneColor),
    waterDamage: nonNegative(d.waterDamage),
    groundSpecularColor: hexToRgb(d.groundSpecularColor),
    groundShadowDensity: opacity(d.groundShadowDensity),
    unitAmbientColor: hexToRgb(d.unitAmbientColor),
    unitDiffuseColor: hexToRgb(d.unitDiffuseColor),
    unitSpecularColor: hexToRgb(d.unitSpecularColor),
    unitShadowDensity: opacity(d.unitShadowDensity),
    terrainTypes: terrainTypes(d.terrainRows),
  };
}

/**
 * A map's own values as the page state, the other way round from
 * {@link toMapinfoForm}. What the file does not set stays empty.
 */
export function fromMapinfoForm(form: MapinfoRead | null): MapinfoDraft {
  if (!form) return defaultMapinfoDraft;
  const str = (v: string | number | boolean | null | undefined) =>
    v == null ? "" : String(v);
  const colour = (c: Rgb | null | undefined) => (c ? rgbToHex(c) : "");
  const parts = (v: Rgb | null | undefined): [string, string, string] =>
    v ? [String(v[0]), String(v[1]), String(v[2])] : ["", "", ""];
  return {
    name: str(form.name),
    shortname: str(form.shortname),
    description: str(form.description),
    author: str(form.author),
    version: str(form.version),
    skyColor: colour(form.skyColor),
    fogColor: colour(form.fogColor),
    sunColor: colour(form.sunColor),
    groundAmbientColor: colour(form.groundAmbientColor),
    groundDiffuseColor: colour(form.groundDiffuseColor),
    waterSurfaceColor: colour(form.waterSurfaceColor),
    sunDir: parts(form.sunDir),
    waterSurfaceAlpha: str(form.waterSurfaceAlpha),
    terrainHardness: str(form.terrainHardness),
    startRows:
      form.startPositions?.map((p) => ({ x: str(p?.x), z: str(p?.z) })) ?? null,
    gravity: str(form.gravity),
    tidalStrength: str(form.tidalStrength),
    maxMetal: str(form.maxMetal),
    extractorRadius: str(form.extractorRadius),
    notDeformable: str(form.notDeformable),
    voidWater: str(form.voidWater),
    autoShowMetal: str(form.autoShowMetal),
    minWind: str(form.minWind),
    maxWind: str(form.maxWind),
    fogStart: str(form.fogStart),
    fogEnd: str(form.fogEnd),
    cloudColor: colour(form.cloudColor),
    cloudDensity: str(form.cloudDensity),
    waterAbsorb: parts(form.waterAbsorb),
    waterBaseColor: colour(form.waterBaseColor),
    waterMinColor: colour(form.waterMinColor),
    waterPlaneColor: colour(form.waterPlaneColor),
    waterDamage: str(form.waterDamage),
    groundSpecularColor: colour(form.groundSpecularColor),
    groundShadowDensity: str(form.groundShadowDensity),
    unitAmbientColor: colour(form.unitAmbientColor),
    unitDiffuseColor: colour(form.unitDiffuseColor),
    unitSpecularColor: colour(form.unitSpecularColor),
    unitShadowDensity: str(form.unitShadowDensity),
    terrainRows:
      form.terrainTypes?.map((t) => ({
        index: String(t.index),
        name: str(t.name),
        hardness: str(t.hardness),
        receiveTracks: str(t.receiveTracks),
        tank: str(t.tank),
        kbot: str(t.kbot),
        hover: str(t.hover),
        ship: str(t.ship),
      })) ?? null,
    other: [],
  };
}

/**
 * The saved draft as the page state. Drafts saved before the page could tell
 * "no start positions" from "leave them alone" kept their rows in
 * `startPositions`, with an empty list for both. Their rows are used and an
 * empty list is read as leaving the file's teams alone, so an old draft never
 * removes the teams of a file it never looked at.
 */
export function readSavedMapinfo(
  saved:
    | (Partial<MapinfoDraft> & {
        startPositions?: { x: string; z: string }[];
      })
    | undefined,
): MapinfoDraft {
  const { startPositions: legacy, ...current } = saved ?? {};
  const startRows =
    current.startRows !== undefined
      ? current.startRows
      : legacy?.length
        ? legacy
        : null;
  // Drafts saved while absorption was a colour picker held it as one string.
  const waterAbsorb = Array.isArray(current.waterAbsorb)
    ? current.waterAbsorb
    : defaultMapinfoDraft.waterAbsorb;
  return { ...defaultMapinfoDraft, ...current, startRows, waterAbsorb };
}

/** A colour that Other settings hold, once all three of its parts read. */
function otherColour(other: OtherEdit[], path: string[]): Rgb | undefined {
  const raw = other.find(
    (edit) => settingId(edit.path) === settingId(path),
  )?.raw;
  if (!Array.isArray(raw)) return undefined;
  const [r, g, b] = raw.map(finite);
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return [r, g, b];
}

/**
 * The look the Compile page's preview shows: the source folder's `mapinfo.lua`
 * with the page's own sky, lighting and water overriding it, the values Write
 * mapinfo.lua puts in the compiled map. The page writes its sun colour to
 * `atmosphere.sunColor`, so it colours the sky's sun and not the ground. Water
 * surface values that neither sets are the ones the written map gets. The import
 * from Total Annihilation keeps the water colours in `other`, because they go
 * above 1.
 */
export function withFormAppearance(
  app: MapAppearance | null,
  form: MapinfoForm,
  other: OtherEdit[] = [],
): MapAppearance {
  const overrides: Partial<MapAppearance> = {
    skyColor: form.skyColor,
    fogColor: form.fogColor,
    fogStart: form.fogStart,
    skySunColor: form.sunColor,
    sunDir: form.sunDir,
    groundAmbientColor: form.groundAmbientColor,
    groundDiffuseColor: form.groundDiffuseColor,
    // The page writes `water.surfaceColor`, which the reader prefers for `waterColor`.
    waterColor:
      form.waterSurfaceColor ?? otherColour(other, ["water", "surfaceColor"]),
    waterAlpha: form.waterSurfaceAlpha,
    // `waterColor` above is the surface colour. The plane colour is its own field.
    waterPlaneColor:
      form.waterPlaneColor ??
      (other.some(
        ({ path, raw }) =>
          raw === null && settingId(path) === "water.planecolor",
      )
        ? null
        : undefined),
    waterAbsorb: form.waterAbsorb,
    waterBaseColor:
      form.waterBaseColor ?? otherColour(other, ["water", "baseColor"]),
    waterMinColor: form.waterMinColor,
    cloudColor: form.cloudColor,
    cloudDensity: form.cloudDensity,
    voidWater: form.voidWater,
    groundSpecularColor: form.groundSpecularColor,
    groundShadowDensity: form.groundShadowDensity,
    extractorRadius: form.extractorRadius,
  };
  const set = Object.entries(overrides).filter(([, v]) => v !== undefined);
  const merged: MapAppearance = { ...app, ...Object.fromEntries(set) };
  if (app && set.length === 0 && app.waterColor && app.waterAlpha != null) {
    return app;
  }
  merged.waterColor ??= COLOUR_DEFAULTS.waterSurfaceColor;
  merged.waterAlpha ??= WATER_ALPHA_DEFAULT;
  return merged;
}
