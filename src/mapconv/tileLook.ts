/**
 * The settings that a map's terrain tiles were made for: the Tiles panel's button gives
 * them to the map, and the problems list says when the map does not have them (issue
 * #6592). A tile set has them in its `settings`. Sky and light gives a map those of a
 * world (`worlds.ts`), but for the light on the ground and its detail. Look gives it those of
 * one of coilbox's own (`looks.ts`).
 */

import { rgbToHex } from "../play/participants";
import type {
  MapAppearance,
  MapinfoRead,
  MapinfoSetting,
  TaImported,
} from "./bindings";
import { hasOwnSky } from "./coilboxSky";
import { canShow, seaPaint } from "./engineSea";
import type { GroundDetail } from "./groundDetail";
import { lookSky, styleSkyOf } from "./lookSkies";
import type { MapDoc, PlacedTile } from "./mapDoc";
import {
  COLOUR_DEFAULTS,
  defaultMapinfoDraft,
  fromMapinfoForm,
  type MapinfoDraft,
  NUMBER_DEFAULTS,
  SUN_DIR_DEFAULT,
  type TerrainRow,
  toMapinfoForm,
  WATER_ALPHA_DEFAULT,
  withFormAppearance,
} from "./mapinfoForm";
import { type OtherEdit, settingId } from "./mapinfoSettings";
import { deadlySea, NO_WATER_EFFECTS, taLook } from "./taProject";

/** What a tile set says that its tiles need. */
export interface LookSettings {
  /** The world, as Total Annihilation calls it. */
  planet: string;
  /** Null for a world with no sea. */
  water: TaImported["water"];
}

/** The detail texture that changes nothing, which Compile writes for a look. */
const FLAT_DETAIL = "flat_detail.png";
/** The sky of Core Prime, which Compile writes too. */
const SPACE = "space.dds";
/** The sky of the Metal look, with the same stars. */
const LOOK_SPACE = "metal_space.dds";

const DETAIL = ["resources", "detailTex"];
/** The texture that Compile makes of the map's shine map. It shines on the metal ground of
 *  an import, which its tiles go with. */
const SHINE = "coilbox_shine.dds";
/** The settings that draw something over the ground's own picture. Splats need the
 *  distribution, so without it a list of their normals draws nothing. */
const OVER_THE_GROUND = [
  "specularTex",
  "detailNormalTex",
  "splatDetailTex",
  "splatDistrTex",
  "splatDetailNormalTex1",
  "splatDetailNormalTex2",
  "splatDetailNormalTex3",
  "splatDetailNormalTex4",
].map((key) => ["resources", key]);

/** `patch` without the edit that takes out the shine that Compile made for the map. Compile
 *  takes that out itself where the map no longer has any. */
export const keepingShine = (
  patch: LookPatch,
  file: MapinfoFile,
): LookPatch => {
  const path = ["resources", "specularTex"];
  if (String(rawIn(file, path)).toLowerCase() !== SHINE) return patch;
  const id = settingId(path);
  return {
    ...patch,
    other: patch.other.filter((edit) => settingId(edit.path) !== id),
  };
};

const isNumber = (
  v: unknown,
  from: number,
  to = Number.MAX_VALUE,
): v is number => typeof v === "number" && v >= from && v <= to;

/** Whether Compile can divide by a value, which it does with less room for one. */
const isLight = (v: unknown) =>
  typeof v === "number" && v > 0 && Number.isFinite(Math.fround(1 / v));

const isColour = (v: unknown, to?: number) =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((part) => isNumber(part, 0, to));

/** Reads a set's `settings`, which can come from a stranger. Null where there are none
 *  that can be used. */
export function lookSettings(raw: unknown): LookSettings | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { planet, water = null } = raw as Record<string, unknown>;
  if (typeof planet !== "string") return null;
  if (water === null) return { planet, water };
  if (typeof water !== "object") return null;
  const sea = water as Record<string, unknown>;
  const { colour, tint, base, alpha, lava, damage = null } = sea;
  const reads =
    isColour(colour, 255) &&
    isColour(tint, 255) &&
    isColour(base) &&
    (base as unknown[]).every(isLight) &&
    // From 9 the water hides all that is under it.
    isNumber(alpha, 1) &&
    alpha > 1 &&
    alpha < 9 &&
    typeof lava === "boolean" &&
    (damage === null || isNumber(damage, 0));
  if (!reads) return null;
  return {
    planet,
    water: { colour, tint, base, alpha, lava, damage } as TaImported["water"],
  };
}

/** The fields that change how the ground is drawn. */
const LIGHT_FIELDS = [
  "sunDir",
  "groundAmbientColor",
  "groundDiffuseColor",
  "groundShadowDensity",
  "groundSpecularColor",
] as const;

const worldOf = ({ planet }: LookSettings) => planet.toLowerCase();

/** What a look sets on the map info. */
export interface LookPatch {
  fields: Partial<MapinfoDraft>;
  other: OtherEdit[];
  /** The Other settings, by id, that the form says nothing of afterwards. */
  gone?: string[];
}

/**
 * What the look of `settings` sets. An empty field leaves what the file says, so
 * everything that a look can set and this one does not is here with the engine's own
 * default, or the damage of lava would stay on after a change to another world.
 *
 * Without `ground`, the light on the ground and what is drawn over it are left as they are.
 *
 * One of coilbox's own Looks has fields of its own. It sets the light on the ground and nothing
 * that is drawn over it, either way. The light of a style of rooms leaves the water and a picture
 * of the sky as well.
 */
export function lookPatch(
  { planet, water }: LookSettings,
  ground = true,
): LookPatch {
  const none = (path: string[]): OtherEdit => ({
    path,
    kind: "text",
    raw: null,
  });
  const style = styleSkyOf(planet);
  if (style) return { fields: { ...style }, other: [] };
  const own = lookSky(planet);
  if (own)
    return {
      // Nothing past the map's edge, as on a blank map.
      fields: { ...own, waterPlaneColor: "" },
      other: [
        planet.toLowerCase() === "coilbox metal"
          ? { path: SKY_BOX, kind: "text", raw: LOOK_SPACE }
          : none(SKY_BOX),
        ...NO_WATER_EFFECTS.map((e) => none(e.path)),
        // Dark boulders lie by its lakes, and waves tear what the water mirrors of them.
        planet.toLowerCase() === "coilbox desert"
          ? { path: WAVES, kind: "number", raw: "0.3" }
          : none(WAVES),
        NO_PLANE,
      ],
    };
  const { other = [], ...look } = taLook({
    planet,
    water,
    kingdoms: false,
    space: false,
    skyBox: planet.toLowerCase() === "metal" ? SPACE : null,
  });
  if (!ground) for (const key of LIGHT_FIELDS) delete look[key];
  return {
    fields: {
      sunColor: "#ffffff",
      ...(water && {
        waterDamage: "0",
        // These win over the ones in `other`.
        waterSurfaceColor: "",
        waterBaseColor: "",
        waterAbsorb: ["0", "0", "0"],
        waterMinColor: "#000000",
        voidWater: "false",
      }),
      ...look,
    },
    other: withOther(
      [
        none(SKY_BOX),
        ...(ground
          ? [
              { path: DETAIL, kind: "text" as const, raw: FLAT_DETAIL },
              ...OVER_THE_GROUND.map(none),
            ]
          : []),
      ],
      other,
    ),
  };
}

const SKY_BOX = ["atmosphere", "skyBox"];
/** How far waves bend what the engine's water mirrors. */
const WAVES = ["water", "reflectionDistortion"];

/** The picture of the sky that the form writes, null where it takes that out, and undefined
 *  where it leaves what the file has. */
export const skyBoxIn = (draft: MapinfoDraft) =>
  draft.other.find(({ path }) => settingId(path) === settingId(SKY_BOX))?.raw;

/** The picture of the sky that the map has, in the form or in the file under it. */
export function skyBoxOf({ draft, file }: PageInfo): string | null {
  const typed = skyBoxIn(draft);
  const has = typed === undefined ? rawIn(file, SKY_BOX) : typed;
  return has === null ? null : String(has);
}

/** `draft` that takes the picture of the sky out of the file, unless it names one itself. */
export const withoutSky = (draft: MapinfoDraft): MapinfoDraft =>
  skyBoxIn(draft) === undefined
    ? {
        ...draft,
        other: [...draft.other, { path: SKY_BOX, kind: "text", raw: null }],
      }
    : draft;

/** `draft` for a map that has just got coilbox's own picture of its sky. A look leaves a row
 *  that takes out the picture of the last one, and the next write would take out this one. */
export const withOwnSky = (draft: MapinfoDraft): MapinfoDraft => ({
  ...draft,
  other: draft.other.filter(
    ({ path, raw }) => raw !== null || settingId(path) !== settingId(SKY_BOX),
  ),
});

/** `edits` with those of `next` in place of the ones for the same settings. */
function withOther(edits: OtherEdit[], next: OtherEdit[]): OtherEdit[] {
  const ids = new Set(next.map((edit) => settingId(edit.path)));
  return [...edits.filter((edit) => !ids.has(settingId(edit.path))), ...next];
}

export const withLook = (
  draft: MapinfoDraft,
  { fields, other, gone = [] }: LookPatch,
): MapinfoDraft => ({
  ...draft,
  ...fields,
  other: withOther(
    draft.other.filter((edit) => !gone.includes(settingId(edit.path))),
    other,
  ),
});

/** What the `mapinfo.lua` that the next write starts from says. */
export interface MapinfoFile {
  form: MapinfoRead | null;
  settings: MapinfoSetting[];
}

/** What a look took the place of, in the form and in the file under it. */
export interface BeforeLook extends LookPatch {
  file: MapinfoFile;
}

const idsOf = ({ other, gone = [] }: LookPatch) =>
  new Set([...other.map((edit) => settingId(edit.path)), ...gone]);

export function beforeLook(
  draft: MapinfoDraft,
  patch: LookPatch,
  file: MapinfoFile,
): BeforeLook {
  const keys = Object.keys(patch.fields) as (keyof MapinfoDraft)[];
  const ids = idsOf(patch);
  return {
    fields: Object.fromEntries(keys.map((key) => [key, draft[key]])),
    other: draft.other.filter((edit) => ids.has(settingId(edit.path))),
    file,
  };
}

/** The engine's own values, for a file that sets none. */
export const ENGINE: Partial<MapinfoDraft> = {
  ...Object.fromEntries([
    ...Object.entries(COLOUR_DEFAULTS).map(([key, rgb]) => [
      key,
      rgbToHex(rgb),
    ]),
    ...Object.entries(NUMBER_DEFAULTS).map(([key, value]) => [
      key,
      String(value),
    ]),
  ]),
  sunDir: SUN_DIR_DEFAULT.map(String) as MapinfoDraft["sunDir"],
  waterAbsorb: ["0", "0", "0"],
  waterSurfaceAlpha: String(WATER_ALPHA_DEFAULT),
  voidWater: "false",
};

/** The colour past the map's edge. The engine draws its own green there for a map that
 *  names it, and nothing for one that does not. So to have none it has to go. */
export const NO_PLANE: OtherEdit = {
  path: ["water", "planeColor"],
  kind: "float3",
  raw: null,
};

const isBlank = (value: unknown) =>
  value === "" || (Array.isArray(value) && value.every((part) => part === ""));

/** The two colours that a look has in the Other settings, because they go above 1 and
 *  a colour field does not. */
export const BRIGHT = [
  { key: "waterSurfaceColor", path: ["water", "surfaceColor"] },
  { key: "waterBaseColor", path: ["water", "baseColor"] },
] as const;

export const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** What `draft` still has of `patch`, without what the author has changed since. */
export function lookLeft(draft: MapinfoDraft, patch: LookPatch): LookPatch {
  const other = patch.other.filter((edit) =>
    draft.other.some(
      (one) =>
        settingId(one.path) === settingId(edit.path) &&
        one.kind === edit.kind &&
        sameJson(one.raw, edit.raw),
    ),
  );
  const has = (edits: OtherEdit[], path: readonly string[]) =>
    edits.some((edit) => settingId(edit.path) === settingId([...path]));
  // An author's colour in the Other settings loses to one in its field.
  const typed = BRIGHT.filter(
    ({ path }) => has(patch.other, path) && !has(other, path),
  );
  const fields = Object.entries(patch.fields).filter(
    ([key, value]) =>
      sameJson(draft[key as keyof MapinfoDraft], value) &&
      !typed.some((one) => one.key === key),
  );
  const gone = patch.gone?.filter(
    (id) => !draft.other.some((edit) => settingId(edit.path) === id),
  );
  return { fields: Object.fromEntries(fields), other, ...(gone && { gone }) };
}

/** `draft` with each colour of the sea that `patch` has in a field back in that field, where
 *  the Other settings have it. {@link overWritten} puts it there. */
function inFields(draft: MapinfoDraft, patch: LookPatch): MapinfoDraft {
  const next = { ...draft };
  for (const { key, path } of BRIGHT) {
    const id = settingId([...path]);
    const colour = patch.fields[key];
    const edit = draft.other.find((one) => settingId(one.path) === id);
    if (!colour || !isBlank(draft[key]) || !Array.isArray(edit?.raw)) continue;
    const parts = edit.raw.map(Number) as [number, number, number];
    if (!isColour(parts, 1) || rgbToHex(parts) !== colour) continue;
    next[key] = colour;
    next.other = next.other.filter((one) => one !== edit);
  }
  return next;
}

/**
 * The map info with the look that `put` set taken out again. What the author has changed
 * since stays, because typing is not a step of its own.
 *
 * Where the look has been `written` to the file, an empty field would leave it there. So
 * what the file said before goes in the form.
 */
export function withoutLook(
  shown: MapinfoDraft,
  put: LookPatch,
  before: BeforeLook,
  written: boolean,
): MapinfoDraft {
  const draft = inFields(shown, put);
  const { file } = before;
  const patch = lookLeft(draft, put);
  const ids = idsOf(patch);
  const other = before.other.filter((edit) => ids.has(settingId(edit.path)));
  const fields = Object.fromEntries(
    Object.entries(before.fields).filter(([key]) => key in patch.fields),
  ) as Partial<MapinfoDraft>;
  const back: MapinfoDraft = {
    ...draft,
    ...fields,
    other: [
      ...draft.other.filter((edit) => !ids.has(settingId(edit.path))),
      ...other,
    ],
  };
  return written
    ? overWritten(back, put, file, new Set(Object.keys(fields)))
    : back;
}

/**
 * `draft` with what `file` said in each setting of `put` that it leaves empty, for a page
 * whose `mapinfo.lua` has been written since. A colour in its field that is not in `set` is
 * the author's.
 */
export function overWritten(
  draft: MapinfoDraft,
  put: LookPatch,
  file: MapinfoFile,
  set: ReadonlySet<string>,
): MapinfoDraft {
  const back = { ...draft, other: [...draft.other] };

  // The settings that are dealt with.
  const done = new Set(back.other.map((edit) => settingId(edit.path)));
  for (const { key, path } of BRIGHT) {
    const id = settingId([...path]);
    if (done.has(id)) continue;
    done.add(id);
    if (!(key in put.fields) || !(set.has(key) || isBlank(back[key]))) continue;
    const own = file.form?.[key];
    if (own && (isBlank(back[key]) || back[key] === rgbToHex(own))) {
      back[key] = "";
      back.other.push({
        path: [...path],
        kind: "float3",
        raw: own.map(String),
      });
    } else if (isBlank(back[key])) back[key] = ENGINE[key] ?? "";
  }
  const inFile = fromMapinfoForm(file.form);
  // An entry that is there already says it, and a colour in the field would win over it.
  const plane = settingId(NO_PLANE.path);
  if (done.has(plane)) inFile.waterPlaneColor = "";
  else if (
    "waterPlaneColor" in put.fields &&
    isBlank(back.waterPlaneColor) &&
    isBlank(inFile.waterPlaneColor)
  ) {
    back.other = withOther(back.other, [NO_PLANE]);
  }
  done.add(plane);
  const filled = (Object.keys(put.fields) as (keyof MapinfoDraft)[])
    .filter((key) => isBlank(back[key]) && !BRIGHT.some((b) => b.key === key))
    .map((key) => {
      const none = key === "waterPlaneColor" ? "" : ENGINE[key];
      return [key, isBlank(inFile[key]) ? none : inFile[key]];
    });
  const own = put.other
    .filter(({ path }) => !done.has(settingId(path)))
    .map(({ path, kind }) => ({ path, kind, raw: rawIn(file, path) }));
  return {
    ...back,
    ...Object.fromEntries(filled),
    other: [...back.other, ...own],
  };
}

/** What the file has for a setting that the form has no field for, or null. */
export function rawIn(
  { settings }: MapinfoFile,
  path: string[],
): OtherEdit["raw"] {
  const found = settings.find((one) => settingId(one.path) === settingId(path));
  if (!found) return null;
  const value = found.value ?? found.shown;
  return Array.isArray(value) ? value.map(String) : String(value);
}

/** What a value can lose on its way through the form, which keeps a colour in steps of
 *  1/255. */
const ROUNDING = 1 / 255;

function same(a: unknown, b: unknown, within = ROUNDING): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return (
      a.length === b.length && a.every((part, i) => same(part, b[i], within))
    );
  if (typeof a === "number" && typeof b === "number")
    return Math.abs(a - b) <= within;
  return a === b;
}
/** Less than the smallest change an author can make: a step of a colour, and a small part of
 *  a number such as what the water absorbs. */
const COLOUR_STEP = 0.5 / 255;
const NUMBER_STEP = 1e-5;

/** The colour past the map's edge, in the form or in the file under it, or null for none. */
function planeOf(draft: MapinfoDraft, file: MapinfoFile): unknown {
  const typed = toMapinfoForm(draft).waterPlaneColor;
  if (typed) return typed;
  const id = settingId(NO_PLANE.path);
  const edit = draft.other.find((one) => settingId(one.path) === id);
  if (!edit) return file.form?.waterPlaneColor ?? null;
  return Array.isArray(edit.raw) ? edit.raw.map(Number) : null;
}

/** The fields that change the sea. */
const WATER_FIELDS = ["waterSurfaceAlpha", "waterDamage", "voidWater"] as const;

/** The map info the page has: the form, the page's ground detail, and the file that the
 *  form is written over. */
export interface PageInfo {
  draft: MapinfoDraft;
  ground: GroundDetail | undefined;
  file: MapinfoFile;
}

/** Whether the map draws its ground as the art of Total Annihilation needs: in that light,
 *  and with nothing over it. */
function hasGround(
  { draft, ground, file }: PageInfo,
  wanted: MapinfoDraft,
  /** For an import, which gets its detail texture when `mapinfo.lua` is written. */
  detailLater: boolean,
): boolean {
  if (ground !== undefined) return false;
  const [want, form] = [toMapinfoForm(wanted), toMapinfoForm(draft)];
  if (
    LIGHT_FIELDS.some((key) => !same(form[key] ?? file.form?.[key], want[key]))
  )
    return false;
  const other = (path: string[]) => {
    const edit = draft.other.find(
      (one) => settingId(one.path) === settingId(path),
    );
    return edit ? edit.raw : rawIn(file, path);
  };
  const detail = other(DETAIL);
  return (
    (detail ? String(detail).toLowerCase() === FLAT_DETAIL : detailLater) &&
    OVER_THE_GROUND.every((path) => {
      const drawn = other(path);
      return !drawn || String(drawn).toLowerCase() === SHINE;
    })
  );
}

/** Whether the map still draws its ground and its sea as `settings` ask. The sky is the
 *  author's to choose. */
export function hasLook(
  settings: LookSettings,
  page: PageInfo,
  detailLater = false,
): boolean {
  const wanted = withLook(defaultMapinfoDraft, lookPatch(settings));
  if (!hasGround(page, wanted, detailLater)) return false;
  if (!settings.water) return true;
  const { draft, file } = page;
  const [want, form] = [toMapinfoForm(wanted), toMapinfoForm(draft)];
  // A file that does not say has the engine's own.
  const engine: Partial<typeof form> = {
    waterDamage: NUMBER_DEFAULTS.waterDamage,
    voidWater: false,
  };
  const has = mapLook(null, draft, file.form);
  const sea = mapLook(null, wanted, null);
  return (
    WATER_FIELDS.every((key) =>
      same(form[key] ?? file.form?.[key] ?? engine[key], want[key]),
    ) &&
    same(has.waterColor, sea.waterColor) &&
    same(has.waterBaseColor, sea.waterBaseColor)
  );
}

/**
 * Whether a map that was never matched to a set suits its tiles, as an import of the same
 * world does. An import works its water out from the art of that one map and a set from all
 * of its world, so the two are seldom the same. Compile paints the tiles for the water
 * there is, so what counts is whether that can show their sea, where they have a `sea`.
 */
export function suitsTiles(
  settings: LookSettings,
  page: PageInfo,
  sea: boolean,
): boolean {
  const wanted = withLook(defaultMapinfoDraft, lookPatch(settings));
  if (!hasGround(page, wanted, true)) return false;
  if (!settings.water || !sea) return true;
  const water = mapLook(null, page.draft, page.file.form);
  const paint = water.voidWater ? undefined : seaPaint(water);
  return !!paint && canShow(settings.water.colour, paint);
}

/**
 * How the map looks: `source`, the map info beside its ground picture, under what the
 * file `written` says of the water and the fog, under the form. What Compile paints the sea floor for
 * and what the 3D view shows both come from this.
 */
export function mapLook(
  source: MapAppearance | null,
  draft: MapinfoDraft,
  written: MapinfoRead | null,
): MapAppearance {
  const form = toMapinfoForm(draft);
  // A colour field stops at 1. One that was read from the file is still the file's, as
  // it is to the writer.
  for (const { key } of BRIGHT) {
    const own = written?.[key];
    if (own && draft[key] === rgbToHex(own)) form[key] = own;
  }
  const read = Object.entries({
    waterColor: written?.waterSurfaceColor,
    waterBaseColor: written?.waterBaseColor,
    waterAlpha: written?.waterSurfaceAlpha,
    fogStart: written?.fogStart,
    fogEnd: written?.fogEnd,
  }).filter(([, value]) => value != null);
  const under =
    read.length > 0 ? { ...source, ...Object.fromEntries(read) } : source;
  return withFormAppearance(under, form, draft.other);
}

/** Whether two values of a setting are the same, as typed or as the file has them. */
function alike(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((part, i) => alike(part, b[i]));
  if (a == null || b == null) return a == null && b == null;
  const [x, y] = [Number(a), Number(b)];
  return Number.isNaN(x) || Number.isNaN(y)
    ? String(a).toLowerCase() === String(b).toLowerCase()
    : same(x, y);
}

/** What the map has of `patch`, in the form or in the file under it. */
export function inEffect(
  patch: LookPatch,
  { draft, file }: PageInfo,
): LookPatch {
  const wanted = withLook(defaultMapinfoDraft, patch);
  const [want, form] = [toMapinfoForm(wanted), toMapinfoForm(draft)];
  const engine = toMapinfoForm({ ...defaultMapinfoDraft, ...ENGINE });
  const [sea, has] = [
    mapLook(null, wanted, null),
    mapLook(null, draft, file.form),
  ];
  const bright = {
    waterSurfaceColor: same(has.waterColor, sea.waterColor, COLOUR_STEP),
    waterBaseColor: same(has.waterBaseColor, sea.waterBaseColor, COLOUR_STEP),
  };
  const plane = same(
    planeOf(draft, file),
    planeOf(wanted, { form: null, settings: [] }),
    COLOUR_STEP,
  );
  const fields = Object.entries(patch.fields).filter(([name]) => {
    if (name in bright) return bright[name as keyof typeof bright];
    if (name === "waterPlaneColor") return plane;
    const key = name as keyof typeof form & keyof MapinfoRead;
    return same(
      form[key] ?? file.form?.[key] ?? engine[key],
      want[key],
      name in COLOUR_DEFAULTS ? COLOUR_STEP : NUMBER_STEP,
    );
  });
  const other = patch.other.filter(({ path, raw }) => {
    const id = settingId(path);
    const own = BRIGHT.find((one) => settingId([...one.path]) === id);
    if (own) return bright[own.key];
    if (id === settingId(NO_PLANE.path)) return plane;
    const edit = draft.other.find((one) => settingId(one.path) === id);
    const has = edit ? edit.raw : rawIn(file, path);
    // Coilbox's own picture is of the sky that the map has.
    if (id === settingId(SKY_BOX) && raw === null)
      return !hasOwnSky(has === null ? null : String(has));
    return alike(has, raw);
  });
  return { fields: Object.fromEntries(fields), other };
}

/** Whether the map has all that picking a world in Sky and light sets. */
export function lookInEffect(settings: LookSettings, page: PageInfo): boolean {
  const patch = lookPatch(settings, false);
  const has = inEffect(patch, page);
  return (
    has.other.length === patch.other.length &&
    Object.keys(has.fields).length === Object.keys(patch.fields).length
  );
}

/** What a map calls the terrain type that its look and its tiles need, or null where
 *  they have no sea that only aircraft can cross. */
export function deadlyType(
  doc: MapDoc,
  seaOf: (tile: PlacedTile) => string | undefined,
): "Lava" | "Cloud" | null {
  const settings = lookSettings(doc.tileLook?.settings);
  if (!settings) return null;
  const own = deadlySea(settings);
  if (own) return own;
  const seas = new Set(doc.tiles?.map(seaOf));
  return seas.has("lava") ? "Lava" : seas.has("cloud") ? "Cloud" : null;
}

/** The number an import gives lava. */
export const LAVA_TYPE = 2;

export type FileTypes = MapinfoRead["terrainTypes"];

/** What the form and the file say of a terrain type. */
export const typeAt = (
  index: number,
  rows: readonly TerrainRow[] | null,
  file: FileTypes,
) => ({
  row: rows?.find((one) => one.index.trim() === String(index)),
  own: file?.find((one) => one.index === index),
});

/** Whether the map has this terrain type. */
export function hasType(
  index: number,
  rows: readonly TerrainRow[] | null,
  file: FileTypes,
): boolean {
  const { row, own } = typeAt(index, rows, file);
  return !!row || !!own;
}

/** Whether units on the ground or the water can cross a terrain type, as they can one
 *  that nothing is said of. `rows` are the form's, over those in the file. */
export function canCross(
  index: number,
  rows: readonly TerrainRow[] | null,
  file: FileTypes,
): boolean {
  const { row, own } = typeAt(index, rows, file);
  return (["tank", "kbot", "hover", "ship"] as const).some(
    (key) => Number(row?.[key].trim() || (own?.[key] ?? 1)) !== 0,
  );
}

/**
 * The number for a terrain type that only aircraft can cross: `current` or the one an
 * import takes, where that is free or is such a type already, or else the lowest that is
 * free. `rows` are the form's, over those in the file.
 */
export function deadlyNumber(
  rows: readonly TerrainRow[] | null,
  file: FileTypes,
  current?: number,
): number {
  for (const index of [current, LAVA_TYPE])
    if (
      index !== undefined &&
      (!hasType(index, rows, file) || !canCross(index, rows, file))
    )
      return index;
  let index = 1;
  while (index < 255 && hasType(index, rows, file)) index++;
  return index;
}

/** The tiles of one world that are on a map with other settings. */
export interface LookMismatch {
  /** The world, by the name of the tiles' set. */
  name: string;
  /** The first of them. */
  tile: PlacedTile;
  /** The world whose settings the map has, where that is another. */
  other?: string;
}

/** What is known of tile sets, by id. */
export interface SetLooks {
  settingsOf: (set: string) => LookSettings | null;
  /** The sea that is painted on a tile. */
  seaOf: (tile: PlacedTile) => string | undefined;
  nameOf: (set: string) => string | undefined;
}

/** An entry for each world whose tiles the map does not suit. */
export function lookMismatches(
  { tiles = [], tileLook }: MapDoc,
  page: PageInfo,
  { settingsOf, nameOf, seaOf }: SetLooks,
  /** What the map's look is called where it is of no set. */
  worldName: (planet: string) => string | null | undefined = () => null,
): LookMismatch[] {
  const look = tileLook && lookSettings(tileLook.settings);
  const seen = new Set<string>();
  const out: LookMismatch[] = [];
  for (const tile of tiles) {
    const settings = settingsOf(tile.set);
    if (!settings || seen.has(worldOf(settings))) continue;
    seen.add(worldOf(settings));
    const name = nameOf(tile.set) ?? settings.planet;
    if (look && worldOf(look) !== worldOf(settings))
      out.push({
        name,
        tile,
        other: nameOf(tileLook.set) ?? worldName(look.planet) ?? look.planet,
      });
    else {
      const wet = tiles.some((one) => one.set === tile.set && seaOf(one));
      const suits = look
        ? hasLook(look, page, tileLook.ownGround)
        : suitsTiles(settings, page, wet);
      if (!suits) out.push({ name, tile });
    }
  }
  return out;
}
