/**
 * What is wrong with a map before it is compiled, packaged or published (issue
 * #6097). Pure: the page gathers the form, the chosen images' sizes, the
 * project's document and the heights, and this says what is wrong and where to
 * go to put it right.
 *
 * An error turns Package off, and Publish with it. Compile stays on for both,
 * because compiling is how an author looks at a half finished map.
 */

import { plural, t } from "@lingui/core/macro";
import { buildMapReport } from "@/content/mapCompatReport";
import { formatList } from "@/lib/format";
import type { Inspection, OverlayFile, SeaPaint } from "./bindings";
import type { SectionKey } from "./compileSections";
import { otherPaint } from "./engineSea";
import { placeKey, type SpotFault, type SpotFaults } from "./extractorSpots";
import { tooLargeText, tooLargeToCompile } from "./groundSize";
import {
  type MapDoc,
  type MapPoint,
  type MetalSpot,
  metalImageOutput,
  missingMarkPictures,
  type PointOverlay,
} from "./mapDoc";
import { materialName } from "./materialText";
import type { UnfitSpot, WideSpot } from "./metalImage";
import { keyProblem } from "./overlayEdits";
import { isWaiting, whyLeft } from "./overlayFiles";
import { planOverlays, unusedFiles } from "./overlayPlan";
import { largestSide, patchesOf } from "./patchEdits";
import { type CutOff, type Heights, lowestHeight } from "./playability";
import { kindOf } from "./pointKinds";
import { roomProblems, type StartUnit } from "./roomProblems";
import { SQUARE } from "./strokeHeights";
import type { Join } from "./tileFit";
import type { LookMismatch } from "./tileLook";
import type { MaterialFault } from "./useMaterials";
import type { PatchFault } from "./usePatchArt";
import type { TileFault } from "./useTileGround";

export const PROBLEM_SECTIONS = [
  "texture",
  "materials",
  "autoFeatures",
  "output",
  "sources",
  "terrain",
  "terrainTypes",
  "metal",
  "mapinfo",
  "starts",
  "files",
] as const satisfies readonly SectionKey[];

export type ProblemSection = (typeof PROBLEM_SECTIONS)[number];

/** Where a problem's Show button goes. */
export interface ProblemPlace {
  /** The panel section to open. */
  section?: ProblemSection;
  /** The map tool to pick up. */
  tool?:
    | "metal"
    | "features"
    | "startBoxes"
    | "tiles"
    | "patches"
    | "sculpt"
    | "paint"
    | "points"
    | "rooms";
  /** The point overlay to select, by its place in the list. */
  overlay?: number;
  /** The point of that overlay to select and turn the camera to. */
  point?: number;
  /** The placed terrain tile to select. */
  tile?: string;
  /** The patch to select. */
  patch?: string;
  /** The room, hall or deck to select, and its door. */
  room?: string;
  door?: string;
  /** A place on the map to turn the camera to. */
  at?: MapPoint;
}

export interface Problem {
  level: "error" | "warning";
  text: string;
  where: ProblemPlace;
  /** A page that explains it. */
  learnMore?: "sizes";
}

/** The minimap that coilbox draws from the 3D view (`minimap.rs`). */
const RENDERED_MINIMAP = "coilbox-minimap-3d.png";

/** The engine reads a map file's feature name into a 32 byte slot. */
const MAX_NAME_BYTES = 31;
/** How many movement class names a line lists before it counts the rest. */
const MAX_CLASS_NAMES = 3;

export interface ProblemInputs {
  /** The map info form's name, version and start position rows. */
  form: {
    name: string;
    version: string;
    startRows: { x: string; z: string }[] | null;
  };
  /** The compile's fields, as typed. */
  sources: {
    heightmap: string;
    metalmap: string;
    typemap: string;
    vegmap: string;
    shinemap: string;
    minimap: string;
    minh: string;
    maxh: string;
  };
  /** The ground picture's size, which is the map's size in elmos. */
  texture: { width: number; height: number } | null;
  doc: MapDoc;
  /** The spots the metal map drawn from them cannot hold. */
  unfitSpots: UnfitSpot[];
  /** The spots that a game can find as several. */
  wideSpots?: WideSpot[];
  /** The document's features are written into the map file. */
  featuresInSmf: boolean;
  /** The placed terrain tiles that cannot be read. */
  tileFaults?: TileFault[];
  /** The patches whose pictures cannot be read. */
  patchFaults?: PatchFault[];
  /** The ground materials that show on the map and cannot be used: the picture cannot be read
   *  or cannot be cut into its cells, or another material has cells too. */
  materialFaults?: MaterialFault[];
  /** Why a square of what was sculpted cannot be read, by its key. */
  strokeFaults?: Record<string, string>;
  /** The same of what was painted. */
  paintFaults?: Record<string, string>;
  /** And of where the rules of Automatic ground are kept off. */
  rulesFaults?: Record<string, string>;
  /** And where the rules of Automatic features are kept off. */
  featuresFaults?: Record<string, string>;
  /** Whether those are an error, which turns Package and Publish off, and not a warning. They
   *  are while there is a rule whose features are written. */
  featuresFaultsStop?: boolean;
  /** The same of the ground that can never be deformed. */
  protectedFaults?: Record<string, string>;
  /** The joins of terrain tiles that do not fit, or only nearly do. */
  joins?: Join[];
  /** The worlds of terrain tiles that the map's settings do not suit. */
  looks?: LookMismatch[];
  /** What the map has that units cannot be let cross, where they can. */
  crossed?: "Lava" | "Cloud" | null;
  /** What the map's water needs its floor painted for, if it needs that. */
  paint?: SeaPaint;
  /** What was read from disk, or null while it has not been. */
  facts: Inspection | null;
  /** Files `mapinfo.lua` names that are not there. */
  missing: string[];
  heights: Heights | null;
  /** The ground without the rooms, where the map has any. Only the checks of the rooms go by it. */
  land?: Heights | null;
  /** Why the heightmap could not be converted for the compile. */
  heightmapError?: string | null;
  /** The starts some of the game's units cannot leave or reach, indexing
   *  {@link placedStarts}. */
  cutOff: CutOff[];
  /** The spots where none of the game's extractors can be built. */
  unbuildable?: { game: string; faults: SpotFaults };
  /** The overlay files in the map's folder, or null while they have not been read. */
  overlayFiles?: OverlayFile[] | null;
  /** What those files call this project, if it has written any. */
  projectId?: string;
  /** The features that the chosen game and the map have, in small letters, or null
   *  while that is not known. */
  featureNames?: ReadonlySet<string> | null;
  /** The widest unit that a side of the chosen game starts with, or null while it is not
   *  known. */
  startUnit?: StartUnit | null;
}

/**
 * Where each team starts, one slot per team: the form's row, or what the
 * `mapinfo.lua` already holds where the row is blank, which is what a write
 * leaves in the file.
 */
export function effectiveStarts(
  rows: { x: string; z: string }[] | null,
  fileTeams: (MapPoint | null)[],
): (MapPoint | null)[] {
  if (rows === null) return fileTeams;
  return rows.map((row, i) => {
    if (row.x.trim() === "" || row.z.trim() === "") return fileTeams[i] ?? null;
    const x = Number(row.x);
    const z = Number(row.z);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  });
}

/** The starts that are filled in, each with its team's number as the form
 *  labels it. */
export function placedStarts(
  starts: (MapPoint | null)[],
): (MapPoint & { team: number })[] {
  return starts.flatMap((s, i) => (s ? [{ ...s, team: i + 1 }] : []));
}

/** The ground's height at a place, from the nearest corner. */
function heightAt(h: Heights, p: MapPoint): number {
  const clamp = (v: number, max: number) =>
    Math.min(max, Math.max(0, Math.round(v / 8)));
  const word =
    h.words[clamp(p.z, h.height - 1) * h.width + clamp(p.x, h.width - 1)];
  return h.minHeight + (word * (h.maxHeight - h.minHeight)) / 65536;
}

function sizeProblems({
  texture,
  sources,
  facts,
  heightmapError,
}: ProblemInputs): Problem[] {
  const out: Problem[] = [];
  if (heightmapError) {
    out.push({
      level: "warning",
      text: heightmapError,
      where: { section: "terrain" },
    });
  }
  const sizes = sources.minh.trim() !== "" && sources.maxh.trim() !== "";
  if (sizes && Number(sources.minh) >= Number(sources.maxh)) {
    const minHeight = sources.minh;
    const maxHeight = sources.maxh;
    out.push({
      level: "warning",
      text: t`Min height (${minHeight}) is at or above max height (${maxHeight}). The terrain will be flat or inverted. Set min below max.`,
      where: { section: "terrain" },
    });
  }
  const size = (path: string) =>
    path.trim() === "" ? undefined : facts?.images[path.trim()];

  const minimap = size(sources.minimap);
  if (minimap && (minimap[0] !== 1024 || minimap[1] !== 1024)) {
    const [width, height] = minimap;
    out.push({
      level: "warning",
      text: t`The minimap is ${width} × ${height}px. It must be 1024 × 1024.`,
      where: { section: "texture" },
    });
  }
  if (!texture) return out;

  const textureWidth = texture.width;
  const textureHeight = texture.height;
  if (tooLargeToCompile(textureWidth, textureHeight)) {
    // Not an error, so a map compiled elsewhere can still be packaged.
    out.push({
      level: "warning",
      text: tooLargeText(textureWidth, textureHeight),
      where: { section: "texture" },
      learnMore: "sizes",
    });
  }
  if (textureWidth % 1024 !== 0 || textureHeight % 1024 !== 0) {
    out.push({
      level: "warning",
      text: t`Texture is ${textureWidth} × ${textureHeight}px. Each side must be a multiple of 1024. mapcompile will likely reject it.`,
      where: { section: "texture" },
      learnMore: "sizes",
    });
  }
  // A heightmap being converted arrives here as the converted file, which is
  // the right size, so only one left as it is can be wrong.
  const heightmap = size(sources.heightmap);
  if (heightmap) {
    const [width, height] = heightmap;
    const wantedWidth = Math.floor(textureWidth / 8) + 1;
    const wantedHeight = Math.floor(textureHeight / 8) + 1;
    if (width !== wantedWidth || height !== wantedHeight) {
      out.push({
        level: "warning",
        text: t`The heightmap is ${width} × ${height}px. This ground picture needs ${wantedWidth} × ${wantedHeight}px.`,
        where: { section: "terrain" },
      });
    }
  }
  const misshapen = (path: string) => {
    const found = size(path);
    if (!found) return null;
    const [width, height] = found;
    return width * textureHeight === height * textureWidth
      ? null
      : { width, height };
  };
  const metal = misshapen(sources.metalmap);
  if (metal) {
    const { width, height } = metal;
    out.push({
      level: "warning",
      text: t`The metal map is ${width} × ${height}px, which is not the shape of the ground picture.`,
      where: { section: "metal" },
    });
  }
  const type = misshapen(sources.typemap);
  if (type) {
    const { width, height } = type;
    out.push({
      level: "warning",
      text: t`The type map is ${width} × ${height}px, which is not the shape of the ground picture.`,
      where: { section: "sources" },
    });
  }
  const grass = misshapen(sources.vegmap);
  if (grass) {
    const { width, height } = grass;
    out.push({
      level: "warning",
      text: t`The grass map is ${width} × ${height}px, which is not the shape of the ground picture.`,
      where: { section: "sources" },
    });
  }
  const shine = misshapen(sources.shinemap);
  if (shine) {
    const { width, height } = shine;
    out.push({
      level: "warning",
      text: t`The shine map is ${width} × ${height}px, which is not the shape of the ground picture.`,
      where: { section: "sources" },
    });
  }
  return out;
}

function settingProblems({ form, facts }: ProblemInputs): Problem[] {
  // A file that will not evaluate says nothing either way.
  const entries = facts?.mapinfo?.entries;
  if (!entries) return [];
  const out: Problem[] = [];
  const set = (field: string, path: string) =>
    field.trim() !== "" ||
    entries.some((e) => e.path === path && (e.value ?? "").trim() !== "");
  if (!set(form.name, "name")) {
    out.push({
      level: "warning",
      text: t`The map has no name.`,
      where: { section: "mapinfo" },
    });
  }
  if (!set(form.version, "version")) {
    out.push({
      level: "warning",
      text: t`The map has no version.`,
      where: { section: "mapinfo" },
    });
  }
  const warned = buildMapReport({
    files: ["mapinfo.lua"],
    mapinfo: entries,
  }).find((f) => f.kind === "mapinfo-keys");
  if (warned?.details) {
    const keys = formatList(
      warned.details.map((d) => d.heading),
      "conjunction",
    );
    out.push({
      level: "warning",
      text: t`mapinfo.lua sets what the engine warns about: ${keys}`,
      where: { section: "mapinfo" },
    });
  }
  return out;
}

function placeProblems(inputs: ProblemInputs): Problem[] {
  const { texture, doc, facts, heights, form, cutOff } = inputs;
  if (!texture) return [];
  const out: Problem[] = [];
  const outside = (p: MapPoint) =>
    p.x < 0 || p.z < 0 || p.x > texture.width || p.z > texture.height;
  const starts = placedStarts(
    effectiveStarts(form.startRows, facts?.mapinfo?.teams ?? []),
  );

  // Without the file, blank rows cannot be told from teams it already holds.
  if (facts?.mapinfo && starts.length < 2) {
    out.push({
      level: "warning",
      text: t`The map has fewer than two start positions.`,
      where: { section: "starts" },
    });
  }
  for (const start of starts) {
    const { team } = start;
    const at = { x: start.x, z: start.z };
    if (outside(at)) {
      out.push({
        level: "warning",
        text: t`Team ${team} starts outside the map.`,
        where: { section: "starts", at },
      });
    } else if (heights && heightAt(heights, at) < 0) {
      out.push({
        level: "warning",
        text: t`Team ${team} starts under water.`,
        where: { section: "starts", at },
      });
    }
  }
  for (const cut of cutOff) {
    const start = starts[cut.start];
    if (!start) continue;
    const { team } = start;
    const more = cut.classes.length - MAX_CLASS_NAMES;
    const named = cut.classes.slice(0, MAX_CLASS_NAMES).join(", ");
    out.push({
      level: "warning",
      text:
        more > 0
          ? t`Team ${team} is cut off from the other starts for ${named} and ${more} more.`
          : t`Team ${team} is cut off from the other starts for ${named}.`,
      where: { section: "starts", at: { x: start.x, z: start.z } },
    });
  }

  for (const box of doc.startBoxes) {
    const name = box.nameLong || box.nameShort;
    if (box.startPoints.length === 0) {
      out.push({
        level: "warning",
        text: t`The start box ${name} has no start point.`,
        where: { tool: "startBoxes", at: box.boxes[0]?.[0] },
      });
    }
    const corner = box.boxes.flat().find(outside);
    if (corner) {
      out.push({
        level: "warning",
        text: t`The start box ${name} has a corner outside the map.`,
        where: { tool: "startBoxes", at: corner },
      });
    }
  }

  const spots = doc.metalSpots.filter(outside);
  if (spots.length > 0) {
    out.push({
      level: "warning",
      text: plural(spots.length, {
        one: "# metal spot is outside the map.",
        other: "# metal spots are outside the map.",
      }),
      where: { tool: "metal", at: spots[0] },
    });
  }
  const strays = doc.features.filter(outside);
  if (strays.length > 0) {
    out.push({
      level: "warning",
      text: plural(strays.length, {
        one: "# feature is outside the map.",
        other: "# features are outside the map.",
      }),
      where: { tool: "features", at: strays[0] },
    });
  }
  // Those that only the points use are listed by overlay.
  for (const picture of missingMarkPictures({ ...doc, overlays: [] })) {
    out.push({
      level: "warning",
      text: t`A mark on the ground uses the picture ${picture}, which the project does not have.`,
      where: { tool: "metal" },
    });
  }
  return out;
}

function featureNameProblems(inputs: ProblemInputs): Problem[] {
  const { doc, featuresInSmf, facts } = inputs;
  const out: Problem[] = [];
  const bytes = new TextEncoder();
  const seen = new Set<string>();
  const add = (name: string, where: ProblemPlace) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({
      level: "error",
      text: t`The feature name ${name} is over 31 characters, and the engine crashes loading a map file that holds it.`,
      where,
    });
  };
  if (featuresInSmf) {
    for (const f of doc.features) {
      if (bytes.encode(f.name).length > MAX_NAME_BYTES)
        add(f.name, { tool: "features", at: { x: f.x, z: f.z } });
    }
    for (const name of (doc.featureRules ?? []).flatMap(({ types }) => types))
      if (bytes.encode(name).length > MAX_NAME_BYTES)
        add(name, { section: "autoFeatures" });
  }
  for (const name of facts?.longFeatureNames ?? [])
    add(name, { section: "sources" });
  return out;
}

function fileProblems({ facts, missing }: ProblemInputs): Problem[] {
  const out: Problem[] = [];
  const smf = facts?.mirroredMetal;
  if (smf) {
    out.push({
      level: "warning",
      text: t`The metal map is upside down compared with ${smf}, which puts its metal on the wrong side of the map. Decompile the map again.`,
      where: { section: "metal" },
    });
  }
  for (const path of missing) {
    out.push({
      level: "warning",
      text: t`mapinfo.lua names ${path}, which is not in the folder.`,
      where: { section: "files" },
    });
  }
  return out;
}

/** What is wrong with one spot the metal map cannot hold. */
export function unfitSpotText(
  spot: MetalSpot,
  { index, why, needs }: UnfitSpot,
): string {
  const number = index + 1;
  const x = Math.round(spot.x);
  const z = Math.round(spot.z);
  const metal = Math.round(spot.metal * 100) / 100;
  switch (why) {
    case "low":
      return needs === undefined
        ? t`Spot ${number} at X ${x}, Z ${z} gives ${metal} metal, and Extractor radius is too small for it.`
        : t`Spot ${number} at X ${x}, Z ${z} gives ${metal} metal, and Maximum metal is too low for it. Set it to ${needs} or more.`;
    case "crowded":
      return t`Spot ${number} at X ${x}, Z ${z} has too little room for ${metal} metal. Move it away from its neighbour or the map's edge, or raise Maximum metal.`;
    case "empty":
      return t`Spot ${number} at X ${x}, Z ${z} gives no metal, so it cannot be written to the metal map.`;
    case "outside":
      return t`Spot ${number} at X ${x}, Z ${z} is outside the map, so it cannot be written to the metal map.`;
  }
}

/** A line about one spot, with how many more are the same. */
const withSameProblem = (text: string, more: number): string =>
  more > 0
    ? `${text} ${plural(more, {
        one: "# more spot has the same problem.",
        other: "# more spots have the same problem.",
      })}`
    : text;

/** One error for each thing wrong, naming the first spot it is wrong with. */
function unfitSpotProblems({ doc, unfitSpots }: ProblemInputs): Problem[] {
  const reasons = new Set(unfitSpots.map((u) => u.why));
  return [...reasons].flatMap((why) => {
    const [first, ...rest] = unfitSpots.filter((u) => u.why === why);
    const spot = doc.metalSpots[first.index];
    if (!spot) return [];
    return {
      level: "error" as const,
      text: withSameProblem(unfitSpotText(spot, first), rest.length),
      where: { tool: "metal" as const, at: spot },
    };
  });
}

/** A warning that names the spot which needs the most, so that what it says to
 *  set is enough for all of them. */
function wideSpotProblems({ doc, wideSpots = [] }: ProblemInputs): Problem[] {
  const [first, ...rest] = [...wideSpots].sort((a, b) => b.needs - a.needs);
  const spot = first && doc.metalSpots[first.index];
  if (!spot) return [];
  const number = first.index + 1;
  const x = Math.round(spot.x);
  const z = Math.round(spot.z);
  const metal = Math.round(spot.metal * 100) / 100;
  const { needs } = first;
  return [
    {
      level: "warning",
      text: withSameProblem(
        t`Spot ${number} at X ${x}, Z ${z} gives ${metal} metal over so much ground that a game can find several spots there. Set Maximum metal to ${needs} or more.`,
        rest.length,
      ),
      where: { tool: "metal", at: spot },
    },
  ];
}

/** Why none of the game's extractors can be built on one spot. */
function unbuildableText(
  spot: MetalSpot,
  index: number,
  why: SpotFault,
  game: string,
): string {
  const number = index + 1;
  const x = Math.round(spot.x);
  const z = Math.round(spot.z);
  switch (why) {
    case "steep":
      return t`Spot ${number} at X ${x}, Z ${z} is on ground too steep for any metal extractor of ${game}.`;
    case "deep":
      return t`Spot ${number} at X ${x}, Z ${z} is in water too deep for any metal extractor of ${game}.`;
    case "shallow":
      return t`Spot ${number} at X ${x}, Z ${z} has too little water for any metal extractor of ${game}.`;
    case "edge":
      return t`Spot ${number} at X ${x}, Z ${z} is too near the map's edge for any metal extractor of ${game}.`;
  }
}

/** One warning for each reason, naming the first spot it goes for. */
function unbuildableProblems({ doc, unbuildable }: ProblemInputs): Problem[] {
  if (!unbuildable) return [];
  const { game, faults } = unbuildable;
  const byWhy = new Map<SpotFault, { spot: MetalSpot; index: number }[]>();
  for (const [index, spot] of doc.metalSpots.entries()) {
    const why = faults.get(placeKey(spot));
    if (!why) continue;
    const same = byWhy.get(why);
    if (same) same.push({ spot, index });
    else byWhy.set(why, [{ spot, index }]);
  }
  return [...byWhy].map(([why, [{ spot, index }, ...rest]]) => ({
    level: "warning",
    text: withSameProblem(unbuildableText(spot, index, why, game), rest.length),
    where: { tool: "metal", at: spot },
  }));
}

/** One error for each tile that cannot be read, however often it is placed. Compile
 *  stops for them, because a map with land missing looks finished. */
function tileProblems(inputs: ProblemInputs): Problem[] {
  const { doc, tileFaults, joins, sources } = inputs;
  const out: Problem[] = [];
  const byTile = new Map<string, TileFault[]>();
  for (const fault of tileFaults ?? []) {
    const key = `${fault.placed.set}/${fault.placed.tile}`;
    const same = byTile.get(key);
    if (same) same.push(fault);
    else byTile.set(key, [fault]);
  }
  for (const [{ placed, why }, ...rest] of byTile.values()) {
    const { id, x, z } = placed;
    const more = rest.length;
    out.push({
      level: "error",
      text:
        more > 0
          ? `${why} ${plural(more, {
              one: "It is placed # more time.",
              other: "It is placed # more times.",
            })}`
          : why,
      where: {
        tool: "tiles",
        at: { x: Math.max(0, x), z: Math.max(0, z) },
        tile: id,
      },
    });
  }
  // An author can want a cliff, so this stops nothing.
  const poor = (joins ?? []).filter(({ fit }) => fit === "not");
  if (poor.length > 0) {
    const { from, to } =
      poor[0].sides.find(({ fit }) => fit === "not") ?? poor[0].sides[0];
    out.push({
      level: "warning",
      text: plural(poor.length, {
        one: "# join between terrain tiles does not fit.",
        other: "# joins between terrain tiles do not fit.",
      }),
      where: {
        tool: "tiles",
        at: { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 },
      },
    });
  }
  // The one drawn from the 3D view has the tiles in it.
  const minimap = sources.minimap.trim();
  if (
    (doc.tiles?.length ?? 0) > 0 &&
    minimap &&
    !minimap.endsWith(RENDERED_MINIMAP)
  )
    out.push({
      level: "warning",
      text: t`The minimap file shows the map without its terrain tiles.`,
      where: { section: "texture" },
    });
  return out;
}

/** One error for each file of a patch that cannot be read, which Compile stops for, and a
 *  warning for each patch of a size that its fields refuse. */
function patchProblems({ doc, patchFaults, sources, texture }: ProblemInputs) {
  const out = (patchFaults ?? []).map(({ patch, part, why }): Problem => {
    const { id, name, x, z } = patch;
    return {
      level: "error",
      text:
        part === "picture"
          ? t`The picture of the patch ${name} cannot be read: ${why}`
          : t`The heightmap of the patch ${name} cannot be read: ${why}`,
      where: { tool: "patches", at: { x, z }, patch: id },
    };
  });
  const largest = texture ? largestSide(texture) : Number.POSITIVE_INFINITY;
  for (const { id, name, x, z, sizeX, sizeZ } of patchesOf(doc))
    if (Math.max(sizeX, sizeZ) > largest)
      out.push({
        level: "warning",
        text: t`The patch ${name} is far larger than the map.`,
        where: { tool: "patches", at: { x, z }, patch: id },
      });
  // The one drawn from the 3D view has the patches in it.
  const minimap = sources.minimap.trim();
  if (doc.patches?.length && minimap && !minimap.endsWith(RENDERED_MINIMAP))
    out.push({
      level: "warning",
      text: t`The minimap file shows the map without its patches.`,
      where: { section: "texture" },
    });
  return out;
}

/** One error for each material that cannot be used, which Compile stops for. */
const materialProblems = ({ materialFaults = [] }: ProblemInputs): Problem[] =>
  materialFaults.map((fault) => ({
    level: "error",
    text: materialFaultText(fault),
    where: { section: "materials" },
  }));

function materialFaultText(fault: MaterialFault): string {
  const name = materialName(fault.material);
  if ("why" in fault) {
    const { why } = fault;
    return t`The picture of the material ${name} cannot be read: ${why}`;
  }
  if (fault.cells === "count") {
    const cells = String(fault.material.cells);
    return t`The material ${name} says that its picture has ${cells} cells along each side. It can only have 16.`;
  }
  if (fault.cells === "picture")
    return t`The picture of the material ${name} cannot be cut into 16 by 16 cells. It must be square, with sides that divide by 16.`;
  return t`The material ${name} has cells, and so does another one on the map. Only one can.`;
}

/** What to say of the squares of the sculpted ground that cannot be read, or null for none. */
function strokeFaultText(
  faults: Readonly<Record<string, string>>,
): string | null {
  const [why, ...others] = Object.values(faults);
  if (why === undefined) return null;
  return plural(others.length + 1, {
    one: `A square of the sculpted ground cannot be read: ${why}`,
    other: `# squares of the sculpted ground cannot be read: ${why}`,
  });
}

/** The same of the squares of paint. */
function paintFaultText(
  faults: Readonly<Record<string, string>>,
): string | null {
  const [why, ...others] = Object.values(faults);
  if (why === undefined) return null;
  const count = others.length + 1;
  return plural(count, {
    one: `A square of the painted ground cannot be read: ${why}`,
    other: `# squares of the painted ground cannot be read: ${why}`,
  });
}

/** And of those where the rules are kept off. */
function rulesFaultText(
  faults: Readonly<Record<string, string>>,
): string | null {
  const [why, ...others] = Object.values(faults);
  if (why === undefined) return null;
  const count = others.length + 1;
  return plural(count, {
    one: `A square of where Automatic ground is kept off cannot be read: ${why}`,
    other: `# squares of where Automatic ground is kept off cannot be read: ${why}`,
  });
}

/** And of those where the rules of Automatic features are. Without them the rules would place
 *  features there. */
export function featuresFaultText(
  faults: Readonly<Record<string, string>>,
): string | null {
  const [why, ...others] = Object.values(faults);
  if (why === undefined) return null;
  const count = others.length + 1;
  return plural(count, {
    one: `A square of where Automatic features are kept off cannot be read: ${why}`,
    other: `# squares of where Automatic features are kept off cannot be read: ${why}`,
  });
}

/** And of the ground that can never be deformed. */
function protectedFaultText(
  faults: Readonly<Record<string, string>>,
): string | null {
  const [why, ...others] = Object.values(faults);
  if (why === undefined) return null;
  const count = others.length + 1;
  return plural(count, {
    one: `A square of the protected ground cannot be read: ${why}`,
    other: `# squares of the protected ground cannot be read: ${why}`,
  });
}

/** What to say of the first kind of squares that has any that cannot be read, or null. */
export const groundFaultText = (faults: {
  heights: Readonly<Record<string, string>>;
  paint: Readonly<Record<string, string>>;
  rulesOff: Readonly<Record<string, string>>;
  featuresOff: Readonly<Record<string, string>>;
  protected: Readonly<Record<string, string>>;
}): string | null =>
  strokeFaultText(faults.heights) ??
  paintFaultText(faults.paint) ??
  rulesFaultText(faults.rulesOff) ??
  featuresFaultText(faults.featuresOff) ??
  protectedFaultText(faults.protected);

/** One error for all that cannot be read of what was sculpted, one for the paint, and one for
 *  each sort of rule that is kept off, at the first of it. Compile stops for them. */
function strokeProblems({
  strokeFaults = {},
  paintFaults = {},
  rulesFaults = {},
  featuresFaults = {},
  featuresFaultsStop = false,
  protectedFaults = {},
}: ProblemInputs): Problem[] {
  const found = [
    [strokeFaultText(strokeFaults), "sculpt", strokeFaults],
    [paintFaultText(paintFaults), "paint", paintFaults],
    [rulesFaultText(rulesFaults), "paint", rulesFaults],
    [featuresFaultText(featuresFaults), "paint", featuresFaults],
    [protectedFaultText(protectedFaults), "paint", protectedFaults],
  ] as const;
  return found.flatMap(([text, tool, faults]): Problem[] => {
    if (text === null) return [];
    // The squares of each kind are as large.
    const [key] = Object.keys(faults);
    const [x, z] = key.split(",").map((at) => (Number(at) + 0.5) * SQUARE * 8);
    const stops = faults !== featuresFaults || featuresFaultsStop;
    const level = stops ? "error" : "warning";
    return [{ level, text, where: { tool, at: { x, z } } }];
  });
}

/** Where the map's settings are not those that its ground was painted for. */
function lookProblems({
  doc,
  looks,
  crossed,
  paint,
  facts,
  sources,
}: ProblemInputs): Problem[] {
  const out = (looks ?? []).map(({ name, tile, other }): Problem => {
    const at = { x: Math.max(0, tile.x), z: Math.max(0, tile.z) };
    return {
      level: "warning",
      text: other
        ? t`${name} tiles are on a map with ${other}'s settings.`
        : t`The map's settings do not match its ${name} tiles.`,
      where: { tool: "tiles", at, tile: tile.id },
    };
  });
  if (crossed)
    out.push({
      level: "warning",
      text:
        crossed === "Lava"
          ? t`Units can cross the map's lava, because no terrain type stops them.`
          : t`Units can cross the map's cloud, because no terrain type stops them.`,
      where: { section: "terrainTypes" },
    });
  // An import paints its sea floor once, for the water it gives the map. Compile can paint
  // over it.
  const own = facts?.seaPaint;
  const repainted = doc.tileLook?.seaFloor && paint;
  if (doc.tileLook && own && !repainted && otherPaint(own, paint))
    out.push({
      level: "warning",
      text: t`The sea floor of the imported map was made for other water, so its colours are off.`,
      where: { tool: "tiles" },
    });
  // The one drawn from the 3D view has the painted floor in it.
  const minimap = sources.minimap.trim();
  if (repainted && minimap && !minimap.endsWith(RENDERED_MINIMAP))
    out.push({
      level: "warning",
      text: t`The minimap file shows the map without its painted sea floor.`,
      where: { section: "texture" },
    });
  return out;
}

/** How a line names each overlay. Two can have the same name and key, so those
 *  are told apart by their place in the list. */
function overlayLabels(overlays: readonly PointOverlay[]): string[] {
  const labels = overlays.map(({ name, key }) =>
    name ? `${name} (${key})` : key,
  );
  return labels.map((label, i) => {
    const number = i + 1;
    if (!label) return t`number ${number} in the list`;
    return labels.indexOf(label) === labels.lastIndexOf(label)
      ? label
      : t`${label} (number ${number} in the list)`;
  });
}

/** What is wrong with the point overlays and their files (issue #7246). */
function overlayProblems({
  doc,
  texture,
  overlayFiles,
  projectId,
  featureNames,
}: ProblemInputs): Problem[] {
  const overlays = doc.overlays ?? [];
  const labels = overlayLabels(overlays);
  const files = overlayFiles ?? [];
  const { inWay } = planOverlays(doc, files, projectId);
  const out: Problem[] = [];
  const onlyPoints = new Set(missingMarkPictures(doc));
  for (const picture of missingMarkPictures({ ...doc, overlays: [] }))
    onlyPoints.delete(picture);

  overlays.forEach((overlay, index) => {
    const label = labels[index];
    const { key, points } = overlay;
    const show = (point = 0): ProblemPlace => ({
      tool: "points",
      overlay: index,
      ...(point < points.length && { point }),
    });
    const above = overlays.slice(0, index).map((one) => one.key);
    const wrong = keyProblem(key, above);
    if (wrong)
      out.push({
        level: "error",
        text:
          wrong === "used"
            ? t`The point overlay ${label} has the same key as one above it, so its file cannot be written.`
            : t`The key of the point overlay ${label} is not allowed, so its file cannot be written.`,
        where: show(),
      });
    const theirs = inWay.get(index);
    if (theirs && !isWaiting(overlay, theirs)) {
      const file = `mapconfig/overlays/${theirs.key}.lua`;
      const texts = {
        stuck: t`The point overlay ${label} is not written, because ${file} cannot be replaced from here. Move or delete it.`,
        notOurs: t`The point overlay ${label} is not written, because ${file} is not from this project.`,
        author: t`The point overlay ${label} is not written, because ${file} was written or changed outside coilbox.`,
      };
      out.push({
        level: "warning",
        text: texts[whyLeft(theirs, files)],
        where: show(),
      });
    }

    if (texture) {
      const off = points.flatMap((p, i) =>
        p.x < 0 || p.z < 0 || p.x > texture.width || p.z > texture.height
          ? [i]
          : [],
      );
      if (off.length > 0)
        out.push({
          level: "warning",
          text: plural(off.length, {
            one: `# point of the point overlay ${label} is outside the map.`,
            other: `# points of the point overlay ${label} are outside the map.`,
          }),
          where: show(off[0]),
        });
    }

    const features = new Set<string>();
    const pictures = new Set<string>();
    points.forEach((point, i) => {
      const { feature, picture } = kindOf(overlay, point) ?? {};
      if (
        feature &&
        featureNames &&
        !featureNames.has(feature.toLowerCase()) &&
        !features.has(feature)
      ) {
        features.add(feature);
        out.push({
          level: "warning",
          text: t`The point overlay ${label} uses the feature ${feature}, which neither the chosen game nor the map has.`,
          where: show(i),
        });
      }
      if (picture && onlyPoints.has(picture) && !pictures.has(picture)) {
        pictures.add(picture);
        out.push({
          level: "warning",
          text: t`The point overlay ${label} uses the picture ${picture}, which the project does not have.`,
          where: show(i),
        });
      }
    });
  });

  for (const { key } of unusedFiles(doc, files, projectId)) {
    const file = `mapconfig/overlays/${key}.lua`;
    out.push({
      level: "warning",
      text: t`No point overlay of the project uses ${file}, which would go out with the map.`,
      where: { tool: "points" },
    });
  }
  return out;
}

/** Everything wrong with the map, errors first. */
export function findProblems(inputs: ProblemInputs): Problem[] {
  const land = inputs.land ?? inputs.heights;
  const all = [
    ...featureNameProblems(inputs),
    ...unfitSpotProblems(inputs),
    ...wideSpotProblems(inputs),
    ...tileProblems(inputs),
    ...materialProblems(inputs),
    ...patchProblems(inputs),
    ...strokeProblems(inputs),
    ...lookProblems(inputs),
    ...sizeProblems(inputs),
    ...settingProblems(inputs),
    ...placeProblems(inputs),
    ...unbuildableProblems(inputs),
    ...overlayProblems(inputs),
    ...roomProblems({
      ...{ doc: inputs.doc, texture: inputs.texture },
      groundAt: land ? (at) => heightAt(land, at) : null,
      lowestGround: land ? lowestHeight(land) : null,
      startUnit: inputs.startUnit,
      starts: placedStarts(
        effectiveStarts(
          inputs.form.startRows,
          inputs.facts?.mapinfo?.teams ?? [],
        ),
      ),
      hasMetal: metalImageOutput(inputs.doc)
        ? inputs.doc.metalSpots.length > 0
        : inputs.sources.metalmap.trim() !== "",
    }),
    ...fileProblems(inputs),
  ];
  return [
    ...all.filter((p) => p.level === "error"),
    ...all.filter((p) => p.level === "warning"),
  ];
}
