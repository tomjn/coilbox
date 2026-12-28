import { plural, t } from "@lingui/core/macro";
import { parseMapDownload } from "../../campaign/model";
import { MAP_RUN_KINDS, type MapRunKind } from "../../runlite/mapRun";
import type { NodeBattleSpec } from "../model";
import { MAX_DIFFICULTY, MIN_DIFFICULTY, NEUTRAL } from "../model";
import {
  MODEL_FILE_EXTS,
  type PlacedModel,
  parsePlacedModels,
} from "../placedModels";
import { isPlanetId, PLANETS, type PlanetId } from "../planets";
import type { HandmadeMapError } from "./errors";

/**
 * The manifest of a hand-made map folder, as the author writes it in
 * `map.json`. These types are the format: the author guide is written from
 * the doc comments here.
 *
 * Two rules hold for every part of it. A key the reader does not know is
 * ignored, so a manifest written for a newer coilbox still reads. A value the
 * reader does not know is an error, so a typo in an owner or a kind is caught
 * instead of being read as something else.
 *
 * Positions are in map units, with the origin at the top left of the map
 * picture, x to the right and y down.
 */

/** The file name of the manifest inside a map folder. */
export const MANIFEST_FILE = "map.json";

// Example JSON shown in messages. It is not translated, and held in variables
// because a literal brace is not allowed in a message.
const exampleGame = '{ "shortname": "BYAR" }';
const exampleSize = '{ "width": 2000, "height": 1500 }';
const exampleKind = '{ "kind": "shop" }';
const exampleModel = '{ "model": { "file": "tower.glb" }, "pos": [120, 340] }';
const exampleFile = '{ "file": "tower.glb" }';
const exampleGameModel = '{ "game": "armcom" }';
const exampleWarpath = '{ "start": "kent", "goal": "calais" }';
const exampleBattle = '{ "mapName": "Comet Catcher Redux" }';
const exampleStar = '{ "spectral": ["G2 V"] }';
const exampleSpectral = '["G2 V"]';
const exampleRegions = '{ "mode": "auto" }';

/** The manifest version this build reads. */
export const MANIFEST_FORMAT_VERSION = 1;

/**
 * The battle fought at a location, in the form Conquest uses for a node. Only
 * `mapName` is required. Leave the whole `battle` out and coilbox picks a map
 * from the ones the player has, by the location's difficulty.
 */
export type ManifestBattle = Omit<NodeBattleSpec, "mapSubstitutedFrom">;

export interface ManifestFaction {
  /** Short id that provinces use as their `owner`. Not `neutral`. */
  id: string;
  /** The name shown to the player. */
  name: string;
  /** `#rrggbb`, the tint on the map and the team colour in battle. */
  color: string;
  /** 0 to 1, how often this faction attacks when the computer plays it. */
  aggression?: number;
  /** The skirmish AI that plays this faction, as `kind:shortName`. */
  aiKey?: string;
  /** The in-game side this faction plays, such as "Core". */
  side?: string;
  /** Whether the player may pick this faction. Defaults to true. */
  playable?: boolean;
}

/** What a painted province and a point location have in common. */
export interface ManifestLocation {
  /**
   * The id that crossings, blocked borders, roads and saved games use. Letters,
   * digits, `-` and `_`. Defaults to the name in lower case with every other
   * character turned into `-`, so "Lower Saxony" is `lower-saxony`. Set it by
   * hand before renaming a location, so saved games keep their place.
   */
  id?: string;
  /** The name shown to the player. */
  name: string;
  /** A faction id, or `neutral`. Defaults to `neutral`. */
  owner?: string;
  /** True for a faction's capital. Each faction needs exactly one. */
  capital?: boolean;
  /** 1 to 5, how hard the battle is. Defaults to 1. */
  difficulty?: number;
  /** The battle fought here. Leave it out for a map chosen by difficulty. */
  battle?: ManifestBattle;
  /** A sentence or two shown when the location is selected. */
  blurb?: string;
  /**
   * What this location is on a Warpath run: battle, elite, shop, event or
   * reward. Leave it out and each run picks a kind from its seed. Conquest
   * ignores it. The Warpath start and goal cannot have one.
   */
  warpath?: { kind?: MapRunKind };
  /**
   * A scenario played here in place of a skirmish: the name of a `.json` file
   * in the folder, as exported from the scenario builder. The scenario must be
   * for the same game as the map. A location has a `scenario` or a `battle`,
   * never both. The player plays it once, when they first attack the location.
   * Any later fight here is a skirmish on the scenario's map.
   */
  scenario?: string;
}

/** A province painted on the province image. */
export interface ManifestProvince extends ManifestLocation {
  /** `#rrggbb`, the one flat colour this province is painted in. */
  color: string;
  /**
   * Where the province's marker sits, as `[x, y]`. Defaults to a point well
   * inside the painted area.
   */
  anchor?: [number, number];
}

/**
 * The spectral classes a star's `spectral` entries may start with, in either
 * case. They are the letters `starTypeForSpectral` in `GalaxyView.tsx` knows.
 */
export const SPECTRAL_LETTERS = "OBAFGKMLTYD";

/** A location with a position and no painted area, such as a city or a star. */
export interface ManifestPointLocation extends ManifestLocation {
  /** Where it is, as `[x, y]`. */
  pos: [number, number];
  /**
   * What the star looks like. Only for a starmap, where a point location is a
   * star. `spectral` lists one spectral type for each star in the system,
   * brightest first, such as `["G2 V"]` or `["A1 V", "DA2"]`. Each entry must
   * start with one of the letters O, B, A, F, G, K, M, L, T, Y or D, in either
   * case. It only changes how the star is drawn, so it never changes a
   * fingerprint. Leave `star` out and the star is drawn from its id.
   */
  star?: { spectral: string[] };
}

/**
 * What a map is. A `land` map is painted on a picture, with provinces cut out
 * of a province image. A `space` map, a starmap, has no picture: its stars are
 * point locations joined by `lanes`.
 */
export type MapKind = "land" | "space";

export interface MapManifest {
  /** Always 1. */
  formatVersion: 1;
  /** Letters, digits and `-`. Saved games record it, so do not change it. */
  id: string;
  /**
   * `land` or `space`. Leave it out for `land`. A starmap lists its stars in
   * `locations`, joins them with `lanes`, and has no `files` and no provinces.
   * It cannot use the keys that belong to land: `crossings`, `roads`,
   * `blockedBorders`, `heightScale`, `weather`, `towns`, `background` and
   * `regions`. Every other key works as it does on a land map.
   */
  kind?: MapKind;
  title: string;
  description?: string;
  /** The game this map is for, by the `shortname` in its modinfo. */
  game: { shortname: string; pinnedName?: string };
  /** The size of the map in map units. Every position is measured in these. */
  size: { width: number; height: number };
  /**
   * File names inside the folder. A land map needs `picture` and `provinces`.
   * A starmap may leave `files` out, and cannot name any of these.
   */
  files: {
    /** The map picture shown to the player. Required for a land map. */
    picture?: string;
    /**
     * The province image, the same size in pixels as the picture. Required for
     * a land map, unless `regions` is set, when coilbox names the image itself
     * as it paints it.
     */
    provinces?: string;
    /** A greyscale image, black lowest and white highest. */
    heightmap?: string;
    /**
     * A wider picture and heightmap with the map's own in the middle, so the
     * land carries on past the frame. Give both, and the `heightmap` above.
     * How far they reach comes from their sizes. Nothing on them is playable,
     * and a surround that cannot be used never stops the map from loading.
     */
    surround?: { picture: string; heightmap: string };
  };
  /** How high a white heightmap pixel is, in map units. */
  heightScale?: number;
  /**
   * `globe` wraps the land onto part of a planet. `flat`, the default, leaves
   * it a flat map. This only changes how the map looks. A globe map does not
   * use a surround.
   */
  projection?: "flat" | "globe";
  /**
   * The planet whose weather to draw over the land. `moon` has none, and so
   * does a map that leaves this out. This only changes how the map looks, and
   * the picture, the sea and the towns stay as they are.
   */
  weather?: PlanetId;
  /**
   * `#rrggbb` of a colour that belongs to no province, for an image editor
   * that cannot save transparency. Transparent pixels never belong to one.
   */
  background?: string;
  /**
   * True to have coilbox draw towns on the map and roads between neighbouring
   * provinces' towns. Off by default, because the
   * map picture may already show towns. This only changes how the map looks.
   */
  towns?: boolean;
  /**
   * Have coilbox paint the province image from the points the author placed,
   * instead of the author painting it. `mode` must be `auto`. `reach` is how
   * far from a location its region may spread, in map units, a number above 0.
   * Without it a region spreads until it meets another. Every province needs an
   * `anchor`, the point its region is painted around, and `files.provinces` may
   * be left out. Only for a land map.
   */
  regions?: { mode: "auto"; reach?: number };
  factions: ManifestFaction[];
  /** The faction picked by default. Defaults to the first playable one. */
  playerFaction?: string;
  /**
   * The painted provinces of a land map. A starmap has none: leave this out or
   * empty.
   */
  provinces: ManifestProvince[];
  /**
   * Point locations. On a land map they join the map through `roads` or
   * `crossings`. On a starmap they are the stars, and join through `lanes`.
   */
  locations?: ManifestPointLocation[];
  /**
   * Pairs of star ids joined by a lane. Only for a starmap. Both ids must be
   * stars, a lane cannot join a star to itself, and a pair listed twice is kept
   * once.
   */
  lanes?: [string, string][];
  /** Pairs of location ids joined although they do not touch, such as a strait. */
  crossings?: [string, string][];
  /** Pairs of province ids that touch but cannot be moved between. */
  blockedBorders?: [string, string][];
  /** Pairs of location ids joined by a road. This is how a point location is reached. */
  roads?: [string, string][];
  /**
   * The ids of the locations a Warpath run starts at and ends at. Give both to
   * offer the map in Warpath, or leave `warpath` out for a map that is only
   * for Conquest. The goal must be reachable from the start. A location on no
   * shortest route between the two is scenery in Warpath. Conquest ignores
   * this and uses every location.
   */
  warpath?: { start?: string; goal?: string };
  /**
   * Models stood on the terrain as scenery. An entry names a model the game
   * has, or a `.gltf` or `.glb` file inside the folder.
   */
  models?: PlacedModel[];
}

/**
 * A manifest after checking: `kind` is set, every location has its id, colours
 * are lower case, the optional lists are present, the reserved keys are
 * dropped, and `warpath` is present only with both of its ends. A land map
 * names a `picture` in `files`, and a `provinces` image unless it has
 * `regions`. A starmap has no provinces, and `crossings`, `blockedBorders` and
 * `roads` are empty.
 */
export interface ResolvedManifest
  extends Omit<
    MapManifest,
    | "kind"
    | "provinces"
    | "locations"
    | "lanes"
    | "crossings"
    | "blockedBorders"
    | "roads"
    | "warpath"
    | "models"
    | "projection"
  > {
  kind: MapKind;
  lanes: [string, string][];
  projection: "flat" | "globe";
  models: PlacedModel[];
  provinces: (ManifestProvince & { id: string })[];
  locations: (ManifestPointLocation & { id: string })[];
  crossings: [string, string][];
  blockedBorders: [string, string][];
  roads: [string, string][];
  warpath?: { start: string; goal: string };
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `#rrggbb` in lower case, or null when the value is not that. */
export function normaliseHex(value: unknown): string | null {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    return null;
  }
  return value.toLowerCase();
}

/** Why a globe map that names a surround is loaded without it. */
export function globeSurroundMessage(): string {
  return t`${MANIFEST_FILE}: a globe map does not use a surround, so files.surround is ignored.`;
}

/**
 * Why a map with `regions` set cannot be read while its province image is not
 * in the folder, and does not name one.
 */
export function unpaintedRegionsMessage(): string {
  return t`${MANIFEST_FILE} asks for automatic regions, but they have not been painted. Coilbox paints them when it saves the map.`;
}

/**
 * The picture and the province image of a land map. The parser refuses a land
 * map without a picture, so this throws only for a starmap, which has none. The
 * province image is absent for a map with `regions` that has not been painted.
 */
export function landFiles(manifest: ResolvedManifest): {
  picture: string;
  provinces: string | undefined;
} {
  const { picture, provinces } = manifest.files;
  if (picture === undefined) {
    throw new Error(`The map "${manifest.id}" is not a land map.`);
  }
  return { picture, provinces };
}

/** The default id for a location: its name, lower case, joined by `-`. */
export function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * A file name that stays inside the map folder: relative, with no `..` step,
 * no backslash and no URL scheme.
 */
function isFolderFile(name: string): boolean {
  if (name === "" || name.startsWith("/") || name.includes("\\")) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(name)) return false;
  return !name.split("/").some((step) => step === ".." || step === "");
}

/** How a province is named in a message: `"Kent" (#ff0000)`. */
export function describeProvince(name: string, color: string): string {
  return `"${name}" (${color})`;
}

/**
 * Check the text of `map.json` and resolve it.
 *
 * `manifest` is null when the file cannot be used at all: it is not JSON, or
 * a key is missing or wrong. The errors that leave it usable (a faction with
 * no capital, a crossing to a location that does not exist, a pair both
 * blocked and joined) come back beside a manifest, so the caller can go on to
 * the images and report everything in one pass.
 */
export function parseManifest(text: string): {
  manifest: ResolvedManifest | null;
  errors: HandmadeMapError[];
  /** What is wrong but does not stop the map from loading. */
  warnings?: HandmadeMapError[];
} {
  const errors: HandmadeMapError[] = [];
  const warnings: HandmadeMapError[] = [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return {
      manifest: null,
      errors: [
        {
          code: "manifest-json",
          message: t`${MANIFEST_FILE} is not valid JSON: ${detail}`,
        },
      ],
    };
  }
  if (!isObj(data)) {
    return {
      manifest: null,
      errors: [
        {
          code: "manifest-json",
          message: t`${MANIFEST_FILE} must hold one JSON object.`,
        },
      ],
    };
  }

  const field = (path: string, message: (where: string) => string) => {
    errors.push({
      code: "manifest-field",
      path,
      message: message(path),
    });
  };

  /** A required non-empty string. */
  const text1 = (o: Obj, key: string, path: string): string => {
    const v = o[key];
    if (typeof v === "string" && v !== "") return v;
    field(
      path,
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be text and cannot be empty.`,
    );
    return "";
  };
  /** An optional string. Absent is fine, any other type is not. */
  const optText = (o: Obj, key: string, path: string): string | undefined => {
    const v = o[key];
    if (v === undefined) return undefined;
    if (typeof v === "string") return v === "" ? undefined : v;
    field(path, (where) => t`${MANIFEST_FILE}: ${where} must be text.`);
    return undefined;
  };
  const optNumber = (
    o: Obj,
    key: string,
    path: string,
    ok: (n: number) => boolean,
    message: (where: string) => string,
  ): number | undefined => {
    const v = o[key];
    if (v === undefined) return undefined;
    if (typeof v === "number" && Number.isFinite(v) && ok(v)) return v;
    field(path, message);
    return undefined;
  };
  const optBool = (o: Obj, key: string, path: string): boolean | undefined => {
    const v = o[key];
    if (v === undefined) return undefined;
    if (typeof v === "boolean") return v;
    field(
      path,
      (where) => t`${MANIFEST_FILE}: ${where} must be true or false.`,
    );
    return undefined;
  };

  const d = data;

  if (d.formatVersion !== MANIFEST_FORMAT_VERSION) {
    if (
      typeof d.formatVersion === "number" &&
      d.formatVersion > MANIFEST_FORMAT_VERSION
    ) {
      const found = d.formatVersion;
      field(
        "formatVersion",
        (where) =>
          t`${MANIFEST_FILE}: ${where} is ${found}, which is newer than this coilbox reads (${MANIFEST_FORMAT_VERSION}). Update coilbox to use this map.`,
      );
    } else {
      field(
        "formatVersion",
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be ${MANIFEST_FORMAT_VERSION}.`,
      );
    }
  }

  const id = text1(d, "id", "id");
  if (id !== "" && !/^[A-Za-z0-9-]+$/.test(id)) {
    field(
      "id",
      (where) =>
        t`${MANIFEST_FILE}: ${where} may only use letters, digits and -.`,
    );
  }
  const title = text1(d, "title", "title");
  const description = optText(d, "description", "description");

  let game: MapManifest["game"] = { shortname: "" };
  if (isObj(d.game)) {
    game = {
      shortname: text1(d.game, "shortname", "game.shortname"),
      pinnedName: optText(d.game, "pinnedName", "game.pinnedName"),
    };
  } else {
    field(
      "game",
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleGame}.`,
    );
  }

  const size = { width: 0, height: 0 };
  if (isObj(d.size)) {
    for (const key of ["width", "height"] as const) {
      const v = d.size[key];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) size[key] = v;
      else
        field(
          `size.${key}`,
          (where) => t`${MANIFEST_FILE}: ${where} must be a number above 0.`,
        );
    }
  } else {
    field(
      "size",
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleSize}.`,
    );
  }
  const sized = size.width > 0 && size.height > 0;

  // A kind that is not known is reported once, and the keys that belong to one
  // kind are then not held against the map.
  let kind: ResolvedManifest["kind"] = "land";
  if (d.kind === "space") {
    kind = "space";
  } else if (d.kind !== undefined && d.kind !== "land") {
    field(
      "kind",
      (where) => t`${MANIFEST_FILE}: ${where} must be "land" or "space".`,
    );
  }
  const land = d.kind === undefined || d.kind === "land";
  const space = kind === "space";
  /** A key that a starmap cannot use. */
  const landOnly = (o: Obj, key: string, path = key) => {
    if (!space || o[key] === undefined) return;
    field(
      path,
      (where) =>
        t`${MANIFEST_FILE}: ${where} is for a land map. This map is a starmap, so remove it.`,
    );
  };
  /** A key that a land map cannot use. */
  const spaceOnly = (path: string, present: boolean) => {
    if (!land || !present) return;
    field(
      path,
      (where) =>
        t`${MANIFEST_FILE}: ${where} is for a starmap. This map is a land map, so remove it, or set "kind" to "space".`,
    );
  };
  for (const key of [
    "crossings",
    "roads",
    "blockedBorders",
    "heightScale",
    "weather",
    "towns",
    "background",
    "regions",
  ]) {
    landOnly(d, key);
  }
  spaceOnly("lanes", d.lanes !== undefined);

  // A starmap's `regions` is already refused above, so it is not read again.
  let regions: ResolvedManifest["regions"];
  if (land && d.regions !== undefined) {
    if (!isObj(d.regions)) {
      field(
        "regions",
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleRegions}.`,
      );
    } else if (d.regions.mode !== "auto") {
      field(
        "regions.mode",
        (where) => t`${MANIFEST_FILE}: ${where} must be "auto".`,
      );
    } else {
      const before = errors.length;
      const reach = optNumber(
        d.regions,
        "reach",
        "regions.reach",
        (n) => n > 0,
        (where) => t`${MANIFEST_FILE}: ${where} must be a number above 0.`,
      );
      if (errors.length === before) {
        regions = { mode: "auto", ...(reach === undefined ? {} : { reach }) };
      }
    }
  }

  const fileName = (o: Obj, key: string, required: boolean) => {
    const v = o[key];
    if (v === undefined && !required) return undefined;
    if (typeof v === "string" && isFolderFile(v)) return v;
    field(
      `files.${key}`,
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be the name of a file inside the map folder.`,
    );
    return undefined;
  };
  let projection: ResolvedManifest["projection"] = "flat";
  if (d.projection === "globe") {
    projection = "globe";
  } else if (d.projection !== undefined && d.projection !== "flat") {
    field(
      "projection",
      (where) => t`${MANIFEST_FILE}: ${where} must be "flat" or "globe".`,
    );
  }

  let weather: PlanetId | undefined;
  if (isPlanetId(d.weather)) {
    weather = d.weather;
  } else if (!space && d.weather !== undefined) {
    const allowed = PLANETS.join(", ");
    field(
      "weather",
      (where) => t`${MANIFEST_FILE}: ${where} must be one of: ${allowed}.`,
    );
  }

  const files: MapManifest["files"] = {};
  if (space) {
    // A starmap needs no files, and has no use for the ones a land map names.
    if (isObj(d.files)) {
      for (const key of ["picture", "provinces", "heightmap", "surround"]) {
        landOnly(d.files, key, `files.${key}`);
      }
    } else if (d.files !== undefined) {
      field(
        "files",
        (where) => t`${MANIFEST_FILE}: ${where} must be an object.`,
      );
    }
  } else if (isObj(d.files)) {
    files.picture = fileName(d.files, "picture", true);
    // With `regions` the image may be left out, and a regions setting that is
    // itself wrong has said so already.
    files.provinces = fileName(d.files, "provinces", d.regions === undefined);
    files.heightmap = fileName(d.files, "heightmap", false);
    const surround = d.files.surround;
    if (
      isObj(surround) &&
      typeof surround.picture === "string" &&
      isFolderFile(surround.picture) &&
      typeof surround.heightmap === "string" &&
      isFolderFile(surround.heightmap)
    ) {
      files.surround = {
        picture: surround.picture,
        heightmap: surround.heightmap,
      };
    } else if (surround !== undefined) {
      warnings.push({
        code: "surround-unusable",
        message:
          projection === "globe"
            ? globeSurroundMessage()
            : t`${MANIFEST_FILE}: files.surround must name a picture and a heightmap, each a file inside the map folder. The map uses a short fading edge instead.`,
      });
    }
  } else {
    field(
      "files",
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be an object naming the picture and provinces files.`,
    );
  }

  const heightScale = optNumber(
    d,
    "heightScale",
    "heightScale",
    (n) => n > 0,
    (where) => t`${MANIFEST_FILE}: ${where} must be a number above 0.`,
  );

  let background: string | undefined;
  if (d.background !== undefined) {
    background = normaliseHex(d.background) ?? undefined;
    if (!background)
      field(
        "background",
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be a colour such as #ffffff.`,
      );
  }

  const towns = optBool(d, "towns", "towns");

  // Factions.
  const factions: ManifestFaction[] = [];
  const factionIds = new Set<string>();
  if (Array.isArray(d.factions) && d.factions.length > 0) {
    d.factions.forEach((raw, i) => {
      const path = `factions[${i}]`;
      if (!isObj(raw)) {
        field(
          path,
          (where) => t`${MANIFEST_FILE}: ${where} must be an object.`,
        );
        return;
      }
      const fid = text1(raw, "id", `${path}.id`);
      const name = text1(raw, "name", `${path}.name`);
      const color = normaliseHex(raw.color);
      if (!color)
        field(
          `${path}.color`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be a colour such as #cc3333.`,
        );
      if (fid === NEUTRAL) {
        field(
          `${path}.id`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} cannot be "${NEUTRAL}", which means no owner.`,
        );
      } else if (factionIds.has(fid)) {
        field(
          `${path}.id`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} "${fid}" is used by two factions.`,
        );
      }
      factionIds.add(fid);
      factions.push({
        id: fid,
        name,
        color: color ?? "",
        aggression: optNumber(
          raw,
          "aggression",
          `${path}.aggression`,
          (n) => n >= 0 && n <= 1,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be a number from 0 to 1.`,
        ),
        aiKey: optText(raw, "aiKey", `${path}.aiKey`),
        side: optText(raw, "side", `${path}.side`),
        playable: optBool(raw, "playable", `${path}.playable`),
      });
    });
  } else {
    field(
      "factions",
      (where) => t`${MANIFEST_FILE}: ${where} must list at least one faction.`,
    );
  }

  const playable = factions.filter((f) => f.playable !== false);
  if (factions.length > 0 && playable.length === 0) {
    field(
      "factions",
      (where) =>
        t`${MANIFEST_FILE}: ${where} must have at least one faction the player can pick.`,
    );
  }
  const playerFaction = optText(d, "playerFaction", "playerFaction");
  if (
    playerFaction !== undefined &&
    !playable.some((f) => f.id === playerFaction)
  ) {
    field(
      "playerFaction",
      (where) =>
        t`${MANIFEST_FILE}: ${where} "${playerFaction}" is not the id of a faction the player can pick.`,
    );
  }

  // Locations: painted provinces first, then point locations.
  const locationIds = new Map<string, string>();
  const readLocation = (raw: Obj, path: string) => {
    const name = text1(raw, "name", `${path}.name`);
    const label = name === "" ? path : `${path} ("${name}")`;
    let locId = optText(raw, "id", `${label}.id`);
    if (locId !== undefined && !/^[A-Za-z0-9_-]+$/.test(locId)) {
      field(
        `${label}.id`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} may only use letters, digits, - and _.`,
      );
    }
    if (locId === undefined) {
      locId = slugifyName(name);
      if (locId === "" && name !== "") {
        field(
          `${label}.id`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} is needed, because the name has no letters or digits to make one from.`,
        );
      }
    }
    if (locId !== "") {
      const other = locationIds.get(locId);
      if (other !== undefined) {
        errors.push({
          code: "duplicate-id",
          id: locId,
          message: t`${MANIFEST_FILE}: "${other}" and "${name}" both have the id "${locId}". Give one of them its own "id".`,
        });
      } else {
        locationIds.set(locId, name);
      }
    }
    let owner = optText(raw, "owner", `${label}.owner`) ?? NEUTRAL;
    if (owner !== NEUTRAL && !factionIds.has(owner)) {
      const unknownOwner = owner;
      const owners = [...factionIds, NEUTRAL].join(", ");
      field(
        `${label}.owner`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} "${unknownOwner}" is not a faction id. Use one of: ${owners}.`,
      );
      owner = NEUTRAL;
    }
    let scenario: string | undefined;
    if (raw.scenario !== undefined) {
      const file = raw.scenario;
      if (
        typeof file !== "string" ||
        !isFolderFile(file) ||
        !file.toLowerCase().endsWith(".json")
      ) {
        field(
          `${label}.scenario`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be the name of a .json scenario file inside the map folder.`,
        );
      } else if (raw.battle !== undefined) {
        errors.push({
          code: "scenario-and-battle",
          id: locId,
          name,
          message: t`${MANIFEST_FILE}: "${name}" has a scenario and a battle. A location plays one or the other, so remove one of them.`,
        });
      } else {
        scenario = file;
      }
    }
    const capital = optBool(raw, "capital", `${label}.capital`);
    if (capital && owner === NEUTRAL) {
      field(
        `${label}.capital`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} is true, so the location needs an owner.`,
      );
    }
    let warpath: { kind: MapRunKind } | undefined;
    if (isObj(raw.warpath)) {
      const kind = optText(raw.warpath, "kind", `${label}.warpath.kind`);
      if (MAP_RUN_KINDS.includes(kind as MapRunKind)) {
        warpath = { kind: kind as MapRunKind };
      } else if (kind !== undefined) {
        const kinds = MAP_RUN_KINDS.join(", ");
        errors.push({
          code: "warpath-kind",
          name,
          kind,
          message: t`${MANIFEST_FILE}: "${name}" has the Warpath kind "${kind}", which Warpath does not know. Use one of: ${kinds}.`,
        });
      }
    } else if (raw.warpath !== undefined) {
      field(
        `${label}.warpath`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleKind}.`,
      );
    }
    return {
      id: locId,
      name,
      warpath,
      owner,
      capital: capital || undefined,
      difficulty: optNumber(
        raw,
        "difficulty",
        `${label}.difficulty`,
        (n) =>
          Number.isInteger(n) && n >= MIN_DIFFICULTY && n <= MAX_DIFFICULTY,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be a whole number from ${MIN_DIFFICULTY} to ${MAX_DIFFICULTY}.`,
      ),
      battle: readBattle(raw.battle, `${label}.battle`, field),
      blurb: optText(raw, "blurb", `${label}.blurb`),
      scenario,
    };
  };
  const readPoint = (value: unknown, path: string) => {
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      value.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      const [x, y] = value as [number, number];
      if (!sized || (x >= 0 && x <= size.width && y >= 0 && y <= size.height)) {
        return [x, y] as [number, number];
      }
      const mapWidth = size.width;
      const mapHeight = size.height;
      field(
        path,
        (where) =>
          t`${MANIFEST_FILE}: ${where} is [${x}, ${y}], which is outside the map (${mapWidth} by ${mapHeight}).`,
      );
      return undefined;
    }
    field(
      path,
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be a position such as [120, 340].`,
    );
    return undefined;
  };

  /** A star's `star` object: one spectral type for each star in the system. */
  const readStar = (
    value: unknown,
    label: string,
  ): { spectral: string[] } | undefined => {
    if (value === undefined) return undefined;
    const path = `${label}.star`;
    if (land) {
      spaceOnly(path, true);
      return undefined;
    }
    if (!isObj(value)) {
      field(
        path,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleStar}.`,
      );
      return undefined;
    }
    const { spectral } = value;
    if (!Array.isArray(spectral) || spectral.length === 0) {
      field(
        `${path}.spectral`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be a list of at least one spectral type such as ${exampleSpectral}.`,
      );
      return undefined;
    }
    const before = errors.length;
    spectral.forEach((entry, i) => {
      const first =
        typeof entry === "string" ? entry.trim().charAt(0).toUpperCase() : "";
      if (first !== "" && SPECTRAL_LETTERS.includes(first)) return;
      const letters = SPECTRAL_LETTERS.split("").join(", ");
      field(
        `${path}.spectral[${i}]`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be text that starts with one of the letters ${letters}.`,
      );
    });
    return errors.length > before
      ? undefined
      : { spectral: spectral as string[] };
  };

  const provinces: ResolvedManifest["provinces"] = [];
  const colors = new Map<string, string>();
  if (space) {
    if (!Array.isArray(d.provinces) && d.provinces !== undefined) {
      field(
        "provinces",
        (where) => t`${MANIFEST_FILE}: ${where} must be a list of provinces.`,
      );
    } else if (Array.isArray(d.provinces) && d.provinces.length > 0) {
      field(
        "provinces",
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be empty or left out. A starmap has no provinces, so list its stars in locations.`,
      );
    }
  } else if (Array.isArray(d.provinces)) {
    d.provinces.forEach((raw, i) => {
      const path = `provinces[${i}]`;
      if (!isObj(raw)) {
        field(
          path,
          (where) => t`${MANIFEST_FILE}: ${where} must be an object.`,
        );
        return;
      }
      const base = readLocation(raw, path);
      const label = base.name === "" ? path : `${path} ("${base.name}")`;
      const color = normaliseHex(raw.color);
      if (!color) {
        field(
          `${label}.color`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be a colour such as #cc3333.`,
        );
      } else if (color === background) {
        field(
          `${label}.color`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} is ${color}, the same as the background.`,
        );
      } else if (colors.has(color)) {
        const firstName = colors.get(color) ?? "";
        const secondName = base.name;
        errors.push({
          code: "duplicate-color",
          color,
          message: t`${MANIFEST_FILE}: "${firstName}" and "${secondName}" are both listed with the colour ${color}. Each province needs its own colour.`,
        });
      } else {
        colors.set(color, base.name);
      }
      if (regions && raw.anchor === undefined) {
        field(
          `${label}.anchor`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} is needed, because "regions" is set and each region is painted around its anchor.`,
        );
      }
      provinces.push({
        ...base,
        color: color ?? "",
        anchor:
          raw.anchor === undefined
            ? undefined
            : readPoint(raw.anchor, `${label}.anchor`),
      });
    });
  } else {
    field(
      "provinces",
      (where) => t`${MANIFEST_FILE}: ${where} must be a list of provinces.`,
    );
  }

  const locations: ResolvedManifest["locations"] = [];
  if (Array.isArray(d.locations)) {
    d.locations.forEach((raw, i) => {
      const path = `locations[${i}]`;
      if (!isObj(raw)) {
        field(
          path,
          (where) => t`${MANIFEST_FILE}: ${where} must be an object.`,
        );
        return;
      }
      const base = readLocation(raw, path);
      const label = base.name === "" ? path : `${path} ("${base.name}")`;
      const pos = readPoint(raw.pos, `${label}.pos`);
      const star = readStar(raw.star, label);
      locations.push({
        ...base,
        pos: pos ?? [0, 0],
        ...(star ? { star } : {}),
      });
    });
  } else if (d.locations !== undefined) {
    field(
      "locations",
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be a list of point locations.`,
    );
  }
  // Placed models. An entry has the shape the map document keeps, so the
  // checks here only say what `parsePlacedModels` would drop without a word.
  const models: PlacedModel[] = [];
  if (Array.isArray(d.models)) {
    d.models.forEach((raw, i) => {
      const path = `models[${i}]`;
      if (!isObj(raw)) {
        field(
          path,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleModel}.`,
        );
        return;
      }
      const before = errors.length;
      const ref = isObj(raw.model) ? raw.model : {};
      const named = [ref.file, ref.game].find(
        (v) => typeof v === "string" && v.trim() !== "",
      );
      const label = named === undefined ? path : `${path} ("${named}")`;
      const { file, game: gameModel } = ref;
      if ((file === undefined) === (gameModel === undefined)) {
        field(
          `${label}.model`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must name one model: ${exampleFile} for a file in the map folder, or ${exampleGameModel} for a model the game has.`,
        );
      } else if (gameModel !== undefined) {
        if (typeof gameModel !== "string" || gameModel.trim() === "") {
          field(
            `${label}.model.game`,
            (where) =>
              t`${MANIFEST_FILE}: ${where} must be text and cannot be empty.`,
          );
        }
      } else if (typeof file !== "string" || !isFolderFile(file)) {
        field(
          `${label}.model.file`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be the name of a file inside the map folder.`,
        );
      } else if (
        !MODEL_FILE_EXTS.some((ext) => file.toLowerCase().endsWith(ext))
      ) {
        const extensions = MODEL_FILE_EXTS.join(" or ");
        field(
          `${label}.model.file`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} is "${file}", which is not a glTF model. The name must end in ${extensions}.`,
        );
      }
      readPoint(raw.pos, `${label}.pos`);
      optNumber(
        raw,
        "height",
        `${label}.height`,
        () => true,
        (where) => t`${MANIFEST_FILE}: ${where} must be a number.`,
      );
      optNumber(
        raw,
        "rotation",
        `${label}.rotation`,
        () => true,
        (where) => t`${MANIFEST_FILE}: ${where} must be a number.`,
      );
      optNumber(
        raw,
        "scale",
        `${label}.scale`,
        (n) => n > 0,
        (where) => t`${MANIFEST_FILE}: ${where} must be a number above 0.`,
      );
      if (errors.length > before) return;
      const [entry] = parsePlacedModels([raw]) ?? [];
      if (entry) models.push(entry);
      else
        field(
          label,
          (where) =>
            t`${MANIFEST_FILE}: ${where} is not a model the map can place.`,
        );
    });
  } else if (d.models !== undefined) {
    field(
      "models",
      (where) => t`${MANIFEST_FILE}: ${where} must be a list of models.`,
    );
  }

  let warpathStart: string | undefined;
  let warpathGoal: string | undefined;
  if (isObj(d.warpath)) {
    warpathStart = optText(d.warpath, "start", "warpath.start");
    warpathGoal = optText(d.warpath, "goal", "warpath.goal");
  } else if (d.warpath !== undefined) {
    field(
      "warpath",
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleWarpath}.`,
    );
  }

  if (space) {
    if (locations.length === 0 && Array.isArray(d.locations ?? [])) {
      field(
        "locations",
        (where) =>
          t`${MANIFEST_FILE}: ${where} must list at least one star. A starmap has no provinces.`,
      );
    }
  } else if (
    provinces.length + locations.length === 0 &&
    Array.isArray(d.provinces)
  ) {
    field(
      "provinces",
      (where) =>
        t`${MANIFEST_FILE}: ${where} is empty, and the map needs at least one location.`,
    );
  }

  // Everything above is the shape of the file. A problem there stops here,
  // because the checks below would only repeat it in a more confusing form.
  if (errors.length > 0) return { manifest: null, errors };

  const all = [...provinces, ...locations];
  const nameOf = new Map(all.map((l) => [l.id, l.name]));

  for (const f of factions) {
    const capitals = all
      .filter((l) => l.capital && l.owner === f.id)
      .map((l) => l.name);
    if (capitals.length === 1) continue;
    const count = capitals.length;
    const factionName = f.name;
    const capitalList = capitals.join(", ");
    errors.push({
      code: "capital-count",
      factionId: f.id,
      factionName: f.name,
      capitals,
      message:
        count === 0
          ? t`The faction "${factionName}" has no capital. Set "capital": true on one location it owns.`
          : t`The faction "${factionName}" has ${plural(count, { one: "# capital", other: "# capitals" })}: ${capitalList}. Keep "capital": true on one of them.`,
    });
  }

  const pairKey = (a: string, b: string) =>
    a < b ? `${a}\0${b}` : `${b}\0${a}`;
  const seenLanes = new Set<string>();
  const readPairs = (
    key: "crossings" | "blockedBorders" | "roads" | "lanes",
  ) => {
    const out: [string, string][] = [];
    const raw = d[key];
    if (raw === undefined) return out;
    if (!Array.isArray(raw)) {
      field(
        key,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must be a list of pairs of location ids.`,
      );
      return out;
    }
    raw.forEach((pair, i) => {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "string" ||
        typeof pair[1] !== "string"
      ) {
        field(
          `${key}[${i}]`,
          (where) =>
            t`${MANIFEST_FILE}: ${where} must be a pair of location ids such as ["kent", "calais"].`,
        );
        return;
      }
      const [a, b] = pair as [string, string];
      let known = true;
      for (const end of [a, b]) {
        if (nameOf.has(end)) continue;
        known = false;
        errors.push({
          code: "unknown-location",
          list: key,
          id: end,
          message: t`${MANIFEST_FILE}: ${key}[${i}] names "${end}", which is not the id of any location.`,
        });
      }
      if (!known) return;
      if (a === b) {
        const name = nameOf.get(a) ?? a;
        field(
          `${key}[${i}]`,
          (where) => t`${MANIFEST_FILE}: ${where} joins "${name}" to itself.`,
        );
        return;
      }
      // A lane listed twice, in either order, is one lane.
      if (key === "lanes") {
        const pair = pairKey(a, b);
        if (seenLanes.has(pair)) return;
        seenLanes.add(pair);
      }
      out.push([a, b]);
    });
    return out;
  };
  const crossings = readPairs("crossings");
  const blockedBorders = readPairs("blockedBorders");
  const roads = readPairs("roads");
  const lanes = readPairs("lanes");

  const blocked = new Set(blockedBorders.map(([a, b]) => pairKey(a, b)));
  for (const [list, word] of [
    [crossings, "crossing"],
    [roads, "road"],
  ] as const) {
    for (const [a, b] of list) {
      if (!blocked.has(pairKey(a, b))) continue;
      const first = nameOf.get(a) ?? a;
      const second = nameOf.get(b) ?? b;
      errors.push({
        code: "link-conflict",
        a,
        b,
        message:
          word === "crossing"
            ? t`"${first}" and "${second}" have a blocked border and a crossing. Remove one of the two.`
            : t`"${first}" and "${second}" have a blocked border and a road. Remove one of the two.`,
      });
    }
  }

  // Warpath markings. A map with neither end is for Conquest only.
  let warpath: ResolvedManifest["warpath"];
  const ends = [
    ["start", warpathStart],
    ["goal", warpathGoal],
  ] as const;
  for (const [end, endId] of ends) {
    if (endId === undefined || nameOf.has(endId)) continue;
    errors.push({
      code: "warpath-unknown-location",
      end,
      id: endId,
      message: t`${MANIFEST_FILE}: warpath.${end} names "${endId}", which is not the id of any location.`,
    });
  }
  if ((warpathStart === undefined) !== (warpathGoal === undefined)) {
    const [has, missing] =
      warpathGoal === undefined
        ? (["start", "goal"] as const)
        : (["goal", "start"] as const);
    errors.push({
      code: "warpath-one-end",
      missing,
      message:
        has === "start"
          ? t`${MANIFEST_FILE}: warpath has a start and no goal. Warpath needs both. Add warpath.goal, or remove warpath.start to offer the map in Conquest only.`
          : t`${MANIFEST_FILE}: warpath has a goal and no start. Warpath needs both. Add warpath.start, or remove warpath.goal to offer the map in Conquest only.`,
    });
  } else if (warpathStart !== undefined && warpathGoal !== undefined) {
    if (warpathStart === warpathGoal) {
      if (nameOf.has(warpathStart)) {
        const sameName = nameOf.get(warpathStart) ?? warpathStart;
        errors.push({
          code: "warpath-same-location",
          id: warpathStart,
          name: nameOf.get(warpathStart) ?? warpathStart,
          message: t`${MANIFEST_FILE}: the Warpath start and goal are both "${sameName}". They must be different locations.`,
        });
      }
    } else if (nameOf.has(warpathStart) && nameOf.has(warpathGoal)) {
      warpath = { start: warpathStart, goal: warpathGoal };
    }
    // A kind on either end would never be used, so it is the author's mistake.
    for (const [end, endId] of ends) {
      const at = all.find((l) => l.id === endId);
      const kind = at?.warpath?.kind;
      if (!at || !kind) continue;
      const locationName = at.name;
      errors.push({
        code: "warpath-kind-on-end",
        end,
        id: at.id,
        name: at.name,
        kind,
        message:
          end === "start"
            ? t`${MANIFEST_FILE}: "${locationName}" is the Warpath start, so it cannot also have the kind "${kind}". Remove the kind, or move the start.`
            : t`${MANIFEST_FILE}: "${locationName}" is the Warpath goal, so it cannot also have the kind "${kind}". Remove the kind, or move the goal.`,
      });
    }
  }

  // A wrongly shaped pair list is a shape problem like the ones above.
  if (errors.some((e) => e.code === "manifest-field")) {
    return { manifest: null, errors };
  }

  return {
    manifest: {
      formatVersion: 1,
      kind,
      id,
      title,
      description,
      game,
      size,
      files,
      heightScale,
      projection,
      weather,
      background,
      towns,
      regions,
      factions,
      playerFaction,
      provinces,
      locations,
      crossings,
      blockedBorders,
      roads,
      lanes,
      models,
      warpath,
    },
    errors,
    warnings,
  };
}

/** Check a location's `battle`. Absent is fine and means a blank battle. */
function readBattle(
  value: unknown,
  path: string,
  field: (path: string, message: (where: string) => string) => void,
): ManifestBattle | undefined {
  if (value === undefined) return undefined;
  if (!isObj(value)) {
    field(
      path,
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be an object such as ${exampleBattle}.`,
    );
    return undefined;
  }
  const b = value;
  if (typeof b.mapName !== "string" || b.mapName === "") {
    field(
      `${path}.mapName`,
      (where) =>
        t`${MANIFEST_FILE}: ${where} must be the name of a map. Leave the whole battle out to have one picked.`,
    );
    return undefined;
  }
  const out: ManifestBattle = { mapName: b.mapName };
  const num = (
    key: "enemyAiCount" | "startPosType" | "handicap",
    ok: (n: number) => boolean,
    message: (where: string) => string,
  ) => {
    const v = b[key];
    if (v === undefined) return;
    if (typeof v === "number" && Number.isInteger(v) && ok(v)) out[key] = v;
    else field(`${path}.${key}`, message);
  };
  // The ranges are the ones `parseGalaxyJson` clamps a stored battle to.
  num(
    "enemyAiCount",
    (n) => n >= 1 && n <= 8,
    (where) =>
      t`${MANIFEST_FILE}: ${where} must be a whole number from 1 to 8.`,
  );
  num(
    "startPosType",
    (n) => n >= 0,
    (where) =>
      t`${MANIFEST_FILE}: ${where} must be a whole number, 0 or above.`,
  );
  num(
    "handicap",
    (n) => n >= 0 && n <= 300,
    (where) =>
      t`${MANIFEST_FILE}: ${where} must be a whole number from 0 to 300.`,
  );
  if (b.enemyAiKey !== undefined) {
    if (typeof b.enemyAiKey === "string" && b.enemyAiKey !== "") {
      out.enemyAiKey = b.enemyAiKey;
    } else {
      field(
        `${path}.enemyAiKey`,
        (where) => t`${MANIFEST_FILE}: ${where} must be text.`,
      );
    }
  }
  if (b.mapDownload !== undefined) {
    const hint = parseMapDownload(b.mapDownload);
    if (hint) out.mapDownload = hint;
    else
      field(
        `${path}.mapDownload`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must have a springName or a searchUrl.`,
      );
  }
  if (b.modOptionValues !== undefined) {
    if (
      isObj(b.modOptionValues) &&
      Object.values(b.modOptionValues).every((v) => typeof v === "string")
    ) {
      out.modOptionValues = b.modOptionValues as Record<string, string>;
    } else {
      field(
        `${path}.modOptionValues`,
        (where) =>
          t`${MANIFEST_FILE}: ${where} must map option names to text values.`,
      );
    }
  }
  if (b.disabledUnits !== undefined) {
    if (
      Array.isArray(b.disabledUnits) &&
      b.disabledUnits.every((v) => typeof v === "string")
    ) {
      out.disabledUnits = b.disabledUnits as string[];
    } else {
      field(
        `${path}.disabledUnits`,
        (where) => t`${MANIFEST_FILE}: ${where} must be a list of unit names.`,
      );
    }
  }
  return out;
}

/** The keys of `value` that hold something, in the order `order` lists them. */
function inOrder<T extends object>(value: T, order: (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const key of order) {
    if (value[key] !== undefined) out[key] = value[key];
  }
  return out;
}

/** A list, or nothing when it is empty, so the key is left out. */
function listOrNothing<T>(list: T[]): T[] | undefined {
  return list.length > 0 ? list : undefined;
}

function locationToJson(l: ManifestLocation & { id: string }) {
  return {
    id: l.id,
    name: l.name,
    owner: l.owner,
    capital: l.capital ? true : undefined,
    difficulty: l.difficulty,
    battle: l.battle
      ? inOrder(l.battle, [
          "mapName",
          "mapDownload",
          "enemyAiCount",
          "enemyAiKey",
          "startPosType",
          "modOptionValues",
          "disabledUnits",
          "handicap",
        ])
      : undefined,
    blurb: l.blurb,
    warpath: l.warpath,
    scenario: l.scenario,
  };
}

/**
 * The text of a `map.json` for a manifest that {@link parseManifest} returned:
 * JSON indented by two spaces, with its keys in the order `MapManifest` lists
 * them, so an author can still read and edit the file by hand.
 *
 * Reading the text back gives an equal manifest, for every field the parser
 * keeps. It cannot give back what the parser dropped: a key it does not know,
 * a `warpath` with one end, and a `files.surround` it warned about.
 */
export function manifestToJson(manifest: ResolvedManifest): string {
  const m = manifest;
  const written = {
    formatVersion: m.formatVersion,
    id: m.id,
    kind: m.kind,
    title: m.title,
    description: m.description,
    game: inOrder(m.game, ["shortname", "pinnedName"]),
    size: { width: m.size.width, height: m.size.height },
    files: Object.keys(m.files).length === 0 ? undefined : filesToJson(m.files),
    heightScale: m.heightScale,
    projection: m.projection,
    weather: m.weather,
    background: m.background,
    towns: m.towns,
    regions: m.regions && inOrder(m.regions, ["mode", "reach"]),
    factions: m.factions.map((f) =>
      inOrder(f, [
        "id",
        "name",
        "color",
        "aggression",
        "aiKey",
        "side",
        "playable",
      ]),
    ),
    playerFaction: m.playerFaction,
    // A starmap has no provinces, and the parser accepts the key being absent.
    provinces:
      m.kind === "space"
        ? undefined
        : m.provinces.map((p) => ({
            ...locationToJson(p),
            color: p.color,
            anchor: p.anchor,
          })),
    locations: listOrNothing(
      m.locations.map((l) => ({
        ...locationToJson(l),
        pos: l.pos,
        star: l.star,
      })),
    ),
    lanes: listOrNothing(m.lanes),
    crossings: listOrNothing(m.crossings),
    blockedBorders: listOrNothing(m.blockedBorders),
    roads: listOrNothing(m.roads),
    warpath: m.warpath && { start: m.warpath.start, goal: m.warpath.goal },
    models: listOrNothing(
      m.models.map((p) => ({
        model: p.model,
        pos: p.pos,
        height: p.height,
        rotation: p.rotation,
        scale: p.scale,
      })),
    ),
  };
  return `${JSON.stringify(written, null, 2)}\n`;
}

function filesToJson(files: ResolvedManifest["files"]) {
  return {
    picture: files.picture,
    provinces: files.provinces,
    heightmap: files.heightmap,
    surround: files.surround && {
      picture: files.surround.picture,
      heightmap: files.surround.heightmap,
    },
  };
}
