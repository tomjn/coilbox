/**
 * What an author places on a map, kept in `coilbox-map.json` in the project's
 * folder (issue #6065).
 *
 * The Compile form is kept in coilbox's settings and so does not travel with the
 * folder. Metal spots, start boxes and features do, because they live in this
 * file. The tools that place them read and write it through `useMapDoc`.
 *
 * Positions are in elmos, the engine's world unit, with (0, 0) at the map's
 * north west corner. `rot` is in degrees.
 *
 * Start boxes follow the shape of a game's own `map_startboxes.lua`, so the
 * Lua that issue #6077 writes is a direct copy: each box is a polygon, a list
 * of corner points in order, and a team can have more than one.
 *
 * A field the parser does not know is kept, in the document and in each entry,
 * and written back, so a file saved by a newer coilbox is not damaged.
 */

import { MAP_OPTION_TYPES, type MapOption } from "./bindings";

/** The file's name inside the project folder. */
export const MAP_DOC_FILE = "coilbox-map.json";

/** The version this coilbox writes. */
export const MAP_DOC_VERSION = 1;

/** A point on the map, in elmos from its north west corner. */
export interface MapPoint {
  x: number;
  z: number;
}

/** A place to build an extractor, and how much metal it gives. */
export interface MetalSpot extends MapPoint {
  metal: number;
}

/** One team's start: where its players begin and the areas it may start in. */
export interface StartBox {
  nameLong: string;
  nameShort: string;
  /** Where the team's players are placed, in order. */
  startPoints: MapPoint[];
  /** Each box is a polygon: its corners in order. */
  boxes: MapPoint[][];
}

/** A feature, such as a tree or a wreck, placed on the map. */
export interface MapFeature extends MapPoint {
  /** The feature's definition name. */
  name: string;
  /** Degrees. */
  rot: number;
}

export interface MapDoc {
  /** The file's format version. A file from a newer coilbox keeps its own. */
  version: number;
  /** The kind of symmetry, one of `Symmetry` in `symmetry.ts`. Kept as the text
   *  in the file, so a kind a newer coilbox wrote survives a save. */
  symmetry: string;
  metalSpots: MetalSpot[];
  startBoxes: StartBox[];
  features: MapFeature[];
  /**
   * What the Compile page writes from this file. Most keys are switches. A key
   * with more than two ways is text: `features` is one of `FeaturesOutput`. Later
   * tickets add keys, such as one for the start boxes Lua and one for the metal
   * Lua.
   */
  outputs: Record<string, boolean | string>;
  /** The picture stamped on the texture at each geothermal vent, as a path.
   *  Absent draws nothing. */
  ventMark?: string;
  /** The map's options, written as `mapoptions.lua`. Absent until edited, and
   *  nothing is written. */
  mapOptions?: MapOption[];
  /** Any field this version does not know, kept for the next save. */
  [unknown: string]: unknown;
}

/** How the placed features reach the map: in the map file, as Lua that places
 *  them when the match starts, or not at all. One way only, as writing both
 *  would place every feature twice. */
export type FeaturesOutput = "smf" | "lua" | "none";

/**
 * The way the project's features are written. A project that has placed
 * features and has not chosen starts on the map file. A value this version does
 * not know, from a newer coilbox, writes nothing.
 */
export function featuresOutput(doc: MapDoc): FeaturesOutput {
  const chosen = doc.outputs.features;
  if (chosen === undefined) return doc.features.length > 0 ? "smf" : "none";
  return chosen === "smf" || chosen === "lua" ? chosen : "none";
}

/**
 * Whether Compile draws the metal map from the placed spots. A project that has
 * placed spots and has not chosen does.
 */
export function metalImageOutput(doc: MapDoc): boolean {
  const chosen = doc.outputs.metalImage;
  if (chosen === undefined) return doc.metalSpots.length > 0;
  return chosen === true;
}

/** A document with nothing placed. */
export function emptyMapDoc(): MapDoc {
  return {
    version: MAP_DOC_VERSION,
    symmetry: "none",
    metalSpots: [],
    startBoxes: [],
    features: [],
    outputs: {},
  };
}

/** What {@link parseMapDoc} answers: the document, or what is wrong with it. */
export type MapDocParse = { doc: MapDoc } | { error: string };

class BadField extends Error {}

const fail = (path: string, want: string): never => {
  throw new BadField(`${path} must be ${want}`);
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function record(v: unknown, path: string): Record<string, unknown> {
  return isRecord(v) ? v : fail(path, "an object");
}

function number(v: unknown, path: string): number {
  return typeof v === "number" && Number.isFinite(v)
    ? v
    : fail(path, "a number");
}

function text(v: unknown, path: string): string {
  return typeof v === "string" ? v : fail(path, "text");
}

function list(v: unknown, path: string): unknown[] {
  return Array.isArray(v) ? v : fail(path, "a list");
}

/** A field that may be left out, in which case it is `fallback`. */
function optional<T>(
  from: Record<string, unknown>,
  key: string,
  read: (v: unknown, path: string) => T,
  path: string,
  fallback: T,
): T {
  return from[key] === undefined ? fallback : read(from[key], `${path}${key}`);
}

function point(v: unknown, path: string): MapPoint {
  const raw = record(v, path);
  return {
    ...raw,
    x: number(raw.x, `${path}.x`),
    z: number(raw.z, `${path}.z`),
  };
}

function each<T>(
  v: unknown,
  path: string,
  read: (item: unknown, path: string) => T,
): T[] {
  return list(v, path).map((item, i) => read(item, `${path}[${i}]`));
}

function metalSpot(v: unknown, path: string): MetalSpot {
  const raw = record(v, path);
  return { ...point(raw, path), metal: number(raw.metal, `${path}.metal`) };
}

function startBox(v: unknown, path: string): StartBox {
  const raw = record(v, path);
  return {
    ...raw,
    nameLong: text(raw.nameLong, `${path}.nameLong`),
    nameShort: text(raw.nameShort, `${path}.nameShort`),
    startPoints: each(raw.startPoints, `${path}.startPoints`, point),
    boxes: each(raw.boxes, `${path}.boxes`, (polygon, at) =>
      each(polygon, at, point),
    ),
  };
}

function feature(v: unknown, path: string): MapFeature {
  const raw = record(v, path);
  return {
    ...point(raw, path),
    name: text(raw.name, `${path}.name`),
    rot: number(raw.rot, `${path}.rot`),
  };
}

function mapOption(v: unknown, path: string): MapOption {
  const raw = record(v, path);
  const field = (from: Record<string, unknown>, key: string, at: string) =>
    optional(from, key, text, `${at}.`, "");
  const type = MAP_OPTION_TYPES.find((known) => known === raw.type);
  return {
    ...raw,
    key: field(raw, "key", path),
    name: field(raw, "name", path),
    desc: field(raw, "desc", path),
    type: type ?? fail(`${path}.type`, "a type of option"),
    def: field(raw, "def", path),
    min: field(raw, "min", path),
    max: field(raw, "max", path),
    step: field(raw, "step", path),
    maxlen: field(raw, "maxlen", path),
    items: optional(
      raw,
      "items",
      (list, at) =>
        each(list, at, (item, where) => {
          const entry = record(item, where);
          return {
            ...entry,
            key: field(entry, "key", where),
            name: field(entry, "name", where),
            desc: field(entry, "desc", where),
          };
        }),
      `${path}.`,
      [],
    ),
    section: field(raw, "section", path),
  };
}

function switches(v: unknown, path: string): Record<string, boolean | string> {
  const raw = record(v, path);
  const out: Record<string, boolean | string> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[key] =
      typeof value === "boolean" || typeof value === "string"
        ? value
        : fail(`${path}.${key}`, "true, false or text");
  }
  return out;
}

function version(v: unknown, path: string): number {
  const n = number(v, path);
  return Number.isInteger(n) && n >= 1
    ? n
    : fail(path, "a whole number, 1 or more");
}

/**
 * Read the text of `coilbox-map.json`. Empty text, or no file, is a document
 * with nothing placed. Anything else must be a JSON object whose known fields
 * have the right type, and the error names the first that does not, such as
 * `metalSpots[2].x must be a number`.
 */
export function parseMapDoc(source: string | null): MapDocParse {
  if (source === null || source.trim() === "") return { doc: emptyMapDoc() };
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (e) {
    return {
      error: `${MAP_DOC_FILE} is not valid JSON: ${(e as Error).message}`,
    };
  }
  try {
    const top = record(raw, MAP_DOC_FILE);
    return {
      doc: {
        ...top,
        version: optional(top, "version", version, "", MAP_DOC_VERSION),
        symmetry: optional(top, "symmetry", text, "", "none"),
        metalSpots: optional(
          top,
          "metalSpots",
          (v, p) => each(v, p, metalSpot),
          "",
          [],
        ),
        startBoxes: optional(
          top,
          "startBoxes",
          (v, p) => each(v, p, startBox),
          "",
          [],
        ),
        features: optional(
          top,
          "features",
          (v, p) => each(v, p, feature),
          "",
          [],
        ),
        outputs: optional(top, "outputs", switches, "", {}),
        ...(top.mapOptions === undefined
          ? {}
          : { mapOptions: each(top.mapOptions, "mapOptions", mapOption) }),
        ...(top.ventMark === undefined
          ? {}
          : { ventMark: text(top.ventMark, "ventMark") }),
      },
    };
  } catch (e) {
    if (e instanceof BadField) return { error: e.message };
    throw e;
  }
}

/** The text to save: indented, so the file diffs and reads by hand. */
export function serializeMapDoc(doc: MapDoc): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}
