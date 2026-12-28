/**
 * One picture of a map from every replay of it in the library (#1161).
 *
 * A replay is counted in Rust (`map_grids.rs`) onto the grid `heatField.ts`
 * gives the map, by minute of match time. What arrives here is those counts.
 * This file decides which replays are in the picture, cuts each to a window of
 * match time, scales each so no one match is the whole picture, adds them, and
 * says in numbers what the result is. Nothing here touches React or the DOM.
 *
 * Two words are kept apart throughout. A replay is a file. A match is a game
 * that was played, and it can have more than one file. The picture is of
 * matches.
 */

import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, plural, select, t } from "@lingui/core/macro";
import { formatFixed, formatNumber } from "@/lib/format";
import {
  buildHeatFieldFromCounts,
  DEFAULT_RESOLUTION,
  type HeatField,
  heatGridSize,
} from "@/lib/heatField";
import type {
  MapAmountLayer,
  MapCountLayer,
  ReplayMapGrids,
  StatRecord,
  StoredReplayAnalysis,
  UnitDatasetEntry,
} from "./bindings";
import { sameMapFamily } from "./mapVersions";
import type { DamageMode } from "./replayDamage";
import { isShortReplay } from "./replayFilterVisibility";
import type { MapWorld } from "./replayMapLayers";
import { column } from "./replayOrderPoints";
import { isGenuineMatch } from "./stats";
import { classifyUnit, type UnitCategory } from "./unitCategory";

/** Cells along the longer side. `GRID_RESOLUTION` in `map_grids.rs` is the
 *  same number, and `mapAggregate.test.ts` reads that file to hold them
 *  together. */
export const MAP_GRID_RESOLUTION = DEFAULT_RESOLUTION;

/** Frames in one slice of match time: a minute. `FRAMES_PER_SLICE` in Rust. */
export const FRAMES_PER_SLICE = 30 * 60;

// ---- one replay's counts ----------------------------------------------------

/** A count layer, unpacked. The columns are parallel. */
export interface CountColumns {
  entries: number;
  cell: Uint32Array;
  slice: Uint16Array;
  /** Events in each entry, or points of damage on the damage layers, which
   *  can pass what a `Uint16Array` holds. */
  count: Uint16Array | Uint32Array;
  /** The engine team each entry belongs to, or -1 when none is known. The
   *  team that gave an order or lost a unit. On damage, the team hit for where
   *  it landed and the team that dealt it for where it came from. */
  team: Int16Array;
  /** The unit definition id of each entry, on the buildings layer only. */
  def: Uint32Array | null;
  total: number;
  offMap: number;
}

/** One replay's counts, unpacked. Hold it in a ref, a memo or a module, and
 *  never spread its columns into React props. */
export interface ReplayCounts {
  path: string;
  gameId?: string;
  gameType: string;
  lastFrame: number;
  incomplete: boolean;
  starts: { team: number; x: number; z: number }[];
  buildings: CountColumns;
  orders: CountColumns;
  unitAimed: number;
  custom: number;
  /** Null when the match has no analysis with events. */
  deaths: CountColumns | null;
  /** Deaths with no attacker named, which are in `deaths` all the same. */
  deathsUnattacked: number;
  /** Deaths the log put at exactly 0,0, which were left out. */
  deathsNoPosition: number;
  /** Where damage landed and where it came from. Null when the match has no
   *  analysis with damage recorded. */
  damage: { at: CountColumns; origin: CountColumns } | null;
  /** True when the analysis recorded damage on another grid than the map's, so
   *  the match is left out of the damage layer. */
  damageOtherGrid: boolean;
}

function unpack(
  layer: MapCountLayer | MapAmountLayer,
  name: string,
): CountColumns {
  const n = layer.entries;
  const out = {
    entries: n,
    total: layer.total,
    offMap: "offMap" in layer ? layer.offMap : 0,
  } as CountColumns;
  const columns: [keyof CountColumns, object | null][] = [
    ["cell", column(layer.cell, Uint32Array, 4, n, `${name} cell`)],
    ["slice", column(layer.slice, Uint16Array, 2, n, `${name} slice`)],
    [
      "count",
      "amount" in layer
        ? column(layer.amount, Uint32Array, 4, n, `${name} amount`)
        : column(layer.count, Uint16Array, 2, n, `${name} count`),
    ],
    ["team", column(layer.team, Int16Array, 2, n, `${name} team`)],
    [
      "def",
      "def" in layer && layer.def
        ? column(layer.def, Uint32Array, 4, n, `${name} def`)
        : null,
    ],
  ];
  // Not enumerable, so a development build of React never walks a column.
  for (const [key, value] of columns)
    Object.defineProperty(out, key, { value, enumerable: false });
  return out;
}

export function decodeReplayGrids(raw: ReplayMapGrids): ReplayCounts {
  return {
    path: raw.path,
    gameId: raw.gameId,
    gameType: raw.gameType,
    lastFrame: raw.lastFrame,
    incomplete: raw.incomplete,
    starts: raw.starts,
    buildings: unpack(raw.buildings, "buildings"),
    orders: unpack(raw.orders, "orders"),
    unitAimed: raw.unitAimed,
    custom: raw.custom,
    deaths: raw.deaths ? unpack(raw.deaths.layer, "deaths") : null,
    deathsUnattacked: raw.deaths?.unattacked ?? 0,
    deathsNoPosition: raw.deaths?.noPosition ?? 0,
    damage: raw.damage
      ? {
          at: unpack(raw.damage.at, "damage at"),
          origin: unpack(raw.damage.origin, "damage origin"),
        }
      : null,
    damageOtherGrid: raw.damageOtherGrid ?? false,
  };
}

// ---- which matches ----------------------------------------------------------

/** How the sides of a match were arranged. */
export type MatchFormat = "duel" | "teams" | "ffa" | "other";

/** Resolve each with `i18n._` at render, so a language change shows. */
export const FORMAT_LABEL: Record<MatchFormat, MessageDescriptor> = {
  duel: msg`1v1`,
  teams: msg`Two sides`,
  ffa: msg`Free for all`,
  other: msg`Other`,
};

/**
 * A record of labels that reads the active language each time one is looked
 * up. Callers outside this folder index the record as plain strings.
 */
function lazyLabels<K extends string>(
  messages: Record<K, MessageDescriptor>,
): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(messages) as K[])
    Object.defineProperty(out, key, {
      enumerable: true,
      get: () => i18n._(messages[key]),
    });
  return out;
}

/** Whether a match has events from an analysis. */
export type MatchAnalysis = "events" | "diverged" | "none";

/** One match on the map, with what the filters ask about it. */
export interface AggregateMatch {
  record: StatRecord;
  /** People and AIs who played. Spectators are not counted. */
  playerCount: number;
  format: MatchFormat;
  analysis: MatchAnalysis;
}

/**
 * How a match's sides were arranged, from the ally team of every seat that
 * played. Two sides of one each is a duel. Two sides of any other size is two
 * sides. Three or more is a free for all, whether or not its sides are teams.
 */
export function matchFormat(record: StatRecord): MatchFormat {
  const sides = new Map<number, number>();
  const seat = (ally: number | undefined) => {
    if (ally !== undefined) sides.set(ally, (sides.get(ally) ?? 0) + 1);
  };
  for (const p of record.players) if (!p.spectator) seat(p.allyTeam);
  for (const a of record.ais) seat(a.allyTeam);
  if (sides.size === 2)
    return [...sides.values()].every((n) => n === 1) ? "duel" : "teams";
  return sides.size > 2 ? "ffa" : "other";
}

export interface MapMatches {
  matches: AggregateMatch[];
  /** Files left out because they are remixes: copies of a match pointed at
   *  another game, which are not a match of their own. */
  remixes: number;
  /** Files left out because another file of the same match is already in. */
  duplicates: number;
  /** Files left out because they were marked as a refight, which is a rerun
   *  of a setup and not a match, as the library's other counts say. */
  refights: number;
}

const NO_REFIGHTS: ReadonlySet<string> = new Set();

/**
 * The matches on one map, from the library's records.
 *
 * The map is matched by its name with a trailing version taken off, so every
 * version of it is here, each match carrying the full name it was recorded
 * under (`mapVersions.ts` says what counts as a version). Which versions are in
 * the picture is the page's choice, made over this list.
 *
 * One match is counted once however many files hold it. A remix carries its
 * original's game id and is left out by its own mark. Two plain files with one
 * game id are one match, and the first by file name stands for it. A record
 * with no game id cannot be compared and is kept.
 *
 * A file marked as a refight is left out, as `isGenuineMatch` leaves it out of
 * the stats page and the dossier. `refights` is the set of those file names.
 */
export function mapMatches(
  records: readonly StatRecord[],
  mapName: string,
  analyses: ReadonlyMap<string, Pick<StoredReplayAnalysis, "state">>,
  refights: ReadonlySet<string> = NO_REFIGHTS,
): MapMatches {
  return collectMatches(
    records.filter((r) => sameMapFamily(r.mapName, mapName)),
    analyses,
    refights,
  );
}

/**
 * The matches on every other map, counted by the same rules as `mapMatches`,
 * so a map's figures have the rest of the library to be set beside (#1162).
 * Every version of this map is left out, not only the exact name.
 */
export function matchesElsewhere(
  records: readonly StatRecord[],
  mapName: string,
  analyses: ReadonlyMap<string, Pick<StoredReplayAnalysis, "state">>,
  refights: ReadonlySet<string> = NO_REFIGHTS,
): MapMatches {
  return collectMatches(
    records.filter((r) => !sameMapFamily(r.mapName, mapName)),
    analyses,
    refights,
  );
}

function collectMatches(
  onMap: readonly StatRecord[],
  analyses: ReadonlyMap<string, Pick<StoredReplayAnalysis, "state">>,
  refights: ReadonlySet<string>,
): MapMatches {
  const out: MapMatches = {
    matches: [],
    remixes: 0,
    duplicates: 0,
    refights: 0,
  };
  const seen = new Set<string>();
  for (const record of [...onMap].sort((a, b) =>
    a.filename.localeCompare(b.filename),
  )) {
    if (record.remixed) {
      out.remixes++;
      continue;
    }
    if (!isGenuineMatch(record, refights)) {
      out.refights++;
      continue;
    }
    if (record.gameId) {
      if (seen.has(record.gameId)) {
        out.duplicates++;
        continue;
      }
      seen.add(record.gameId);
    }
    const stored = record.gameId ? analyses.get(record.gameId) : undefined;
    out.matches.push({
      record,
      playerCount:
        record.players.filter((p) => !p.spectator).length + record.ais.length,
      format: matchFormat(record),
      analysis: !stored
        ? "none"
        : stored.state === "diverged"
          ? "diverged"
          : "events",
    });
  }
  out.matches.sort((a, b) => a.record.startTimeMs - b.record.startTimeMs);
  return out;
}

export interface AggregateFilters {
  /** Exactly this many players, or null for any. */
  playerCount: number | null;
  /** Games and versions, as the replay names them, that are left out. */
  excludedGames: readonly string[];
  format: MatchFormat | null;
  /** `yes` keeps matches with event data, `no` keeps the ones without. */
  analysed: "any" | "yes" | "no";
  /** Local dates as `YYYY-MM-DD`, both inclusive. Empty for no bound. */
  from: string;
  to: string;
  /** Matches under a minute are left out unless this is set, as the replay
   *  list leaves them out. */
  includeShort: boolean;
}

export const NO_FILTERS: AggregateFilters = {
  playerCount: null,
  excludedGames: [],
  format: null,
  analysed: "any",
  from: "",
  to: "",
  includeShort: false,
};

/** The start of a local day, or of the one `daysOn` after it, or NaN for text
 *  that is not a date. */
function dayStart(date: string, daysOn = 0): number {
  const [y, m, d] = date.split("-").map(Number);
  return y && m && d ? new Date(y, m - 1, d + daysOn).getTime() : Number.NaN;
}

/**
 * The matches that pass the filters. `scope` is the file names of a replay
 * set's members, or null for no set.
 */
export function filterMatches(
  matches: readonly AggregateMatch[],
  filters: AggregateFilters,
  scope: ReadonlySet<string> | null = null,
): AggregateMatch[] {
  const from = filters.from ? dayStart(filters.from) : Number.NaN;
  const to = filters.to ? dayStart(filters.to, 1) : Number.NaN;
  return matches.filter((m) => {
    const r = m.record;
    if (scope && !scope.has(r.filename)) return false;
    if (!filters.includeShort && isShortReplay(r.durationSec)) return false;
    if (filters.playerCount !== null && m.playerCount !== filters.playerCount)
      return false;
    if (filters.excludedGames.includes(r.gameType)) return false;
    if (filters.format !== null && m.format !== filters.format) return false;
    if (filters.analysed === "yes" && m.analysis !== "events") return false;
    if (filters.analysed === "no" && m.analysis === "events") return false;
    if (!Number.isNaN(from) && r.startTimeMs < from) return false;
    if (!Number.isNaN(to) && r.startTimeMs >= to) return false;
    return true;
  });
}

/** What each filter can be set to, from the matches there are. */
export function filterChoices(matches: readonly AggregateMatch[]) {
  const sorted = <T>(values: Iterable<T>, by: (a: T, b: T) => number) =>
    [...new Set(values)].sort(by);
  return {
    playerCounts: sorted(
      matches.map((m) => m.playerCount),
      (a, b) => a - b,
    ),
    formats: sorted(
      matches.map((m) => m.format),
      (a, b) => a.localeCompare(b),
    ),
    short: matches.filter((m) => isShortReplay(m.record.durationSec)).length,
  };
}

// ---- the window -------------------------------------------------------------

/**
 * A window of match time, applied to each match on its own clock.
 *
 * "The first five minutes" means the same thing in every match. "The last
 * five" is each match's own last five. A stretch between two minutes is the
 * same stretch of every match, and a match that ended before it has nothing in
 * it, which the layer's count of matches shows.
 */
export type MatchWindow =
  | { kind: "whole" }
  | { kind: "first"; minutes: number }
  | { kind: "last"; minutes: number }
  | { kind: "range"; from: number; to: number };

export const WHOLE: MatchWindow = { kind: "whole" };

/** The slices of one match a window covers, both inclusive, and how many
 *  minutes of the match that is. Null when the window misses the match. */
export function windowSlices(
  window: MatchWindow,
  lastFrame: number,
): { lo: number; hi: number; minutes: number } | null {
  const frames = Math.max(0, lastFrame);
  const lastSlice = Math.floor(frames / FRAMES_PER_SLICE);
  let lo = 0;
  let hi = lastSlice;
  if (window.kind === "first") hi = Math.min(hi, window.minutes - 1);
  else if (window.kind === "last")
    lo = Math.max(0, lastSlice - window.minutes + 1);
  else if (window.kind === "range") {
    lo = window.from;
    hi = Math.min(hi, window.to - 1);
  }
  if (hi < lo) return null;
  const end = Math.min((hi + 1) * FRAMES_PER_SLICE, frames);
  const minutes = (end - lo * FRAMES_PER_SLICE) / FRAMES_PER_SLICE;
  return { lo, hi, minutes: Math.max(minutes, 0) };
}

/** A window in words, for a legend and for a picture's caption. */
export function windowLabel(window: MatchWindow): string {
  switch (window.kind) {
    case "whole":
      return t`the whole match`;
    case "first":
      return plural(window.minutes, {
        one: "the first # minute",
        other: "the first # minutes",
      });
    case "last":
      return plural(window.minutes, {
        one: "the last # minute",
        other: "the last # minutes",
      });
    case "range": {
      const { from, to } = window;
      return t`minutes ${from} to ${to}`;
    }
  }
}

// ---- what a building is for -------------------------------------------------

/** Each unit definition id's category in one build of one game. Index `id`. */
export type DefCategories = readonly (UnitCategory | undefined)[];

/**
 * The category of every unit definition id of one game build. The engine
 * numbers definitions from 1 in the dataset's order (see
 * `replayBuildOrders.ts`), and that numbering holds for this build alone.
 */
export function defCategories(
  units: readonly UnitDatasetEntry[],
): DefCategories {
  const out: (UnitCategory | undefined)[] = [undefined];
  for (const unit of units) out.push(classifyUnit(unit));
  return out;
}

// ---- adding matches up ------------------------------------------------------

/** The layers that are a density. Start positions are dots and not one. */
export const HEAT_LAYERS = [
  "buildings",
  "defence",
  "economy",
  "orders",
  "deaths",
  "damage",
] as const;
export type HeatLayerId = (typeof HEAT_LAYERS)[number];

/** The categories a layer keeps, for the layers that are one kind of building. */
const LAYER_CATEGORY: Partial<Record<HeatLayerId, UnitCategory>> = {
  defence: "defence",
  economy: "economy",
};

/**
 * How each match is scaled before the matches are added.
 *
 * - `share`: so its events add to 1. Every match gives the picture the same
 *   amount, spread the way that match spread it. The sum answers "of the
 *   building in a typical match, how much went where", and a long busy match
 *   weighs no more than a short quiet one.
 * - `peak`: so its own busiest spot is 1. Every match's hottest place counts
 *   the same, however much of the match happened there.
 * - `rate`: by its minutes in the window. The sum is events a minute, and a
 *   busy match weighs more than a quiet one, though a long one no more than a
 *   short one.
 */
export type Normalise = "share" | "peak" | "rate";

export const NORMALISE_LABEL = lazyLabels<Normalise>({
  share: msg`Share of each match`,
  peak: msg`Each match's busiest spot`,
  rate: msg`Per minute of match`,
});

export interface LayerAggregate {
  /** The mean of the scaled matches, smoothed. Null when no match has
   *  anything in the window. */
  field: HeatField | null;
  /** Matches that could have been in this layer: all that were read for a
   *  stream layer, the analysed ones for deaths, the analysed ones with damage
   *  recorded on this map's grid for damage, the ones whose game build is
   *  installed for a category layer. */
  available: number;
  /** Matches with at least one event in the window. The mean is over these. */
  contributing: number;
  /** Matches left out because no unit list that fits them is known, so nothing
   *  says what their buildings are for. Category layers only. */
  unclassified: number;
  /** Events in the window, over the contributing matches, unscaled. */
  events: number;
  /**
   * The mean field's amount within the field's radius of its brightest spot,
   * in the unit of the mode: a fraction of a match's events for `share`,
   * events a minute for `rate`. Null for `peak`, which has no such unit, and
   * for an empty layer.
   */
  atPeak: number | null;
  /**
   * The grid the field was smoothed from, for an export. Absent when `field`
   * is. Not enumerable, so the aggregate can travel as a React prop without the
   * development build walking every cell.
   */
  grid?: LayerGrid;
}

/**
 * A layer's cells before any smoothing, row-major, `width * height` each, with
 * row 0 the map's north edge and column 0 its west edge, as {@link HeatField}.
 */
export interface LayerGrid {
  width: number;
  height: number;
  /** The mean over the contributing matches of each match's scaled amount in
   *  the cell. This is the array the field is smoothed from. */
  mean: Float32Array;
  /** Events in the cell over the contributing matches, unscaled. Adds up to
   *  `events`. */
  events: Float32Array;
}

/** One match's counts for a layer, cut to the window: the cells and amounts,
 *  and their total. */
function matchCells(
  columns: CountColumns,
  lo: number,
  hi: number,
  keep: ((def: number) => boolean) | null,
  teams: ReadonlySet<number> | null,
  into: Float32Array,
  scale: number,
  unscaled?: Float32Array,
): number {
  let total = 0;
  for (let i = 0; i < columns.entries; i++) {
    const slice = columns.slice[i];
    if (slice < lo || slice > hi) continue;
    if (keep && !(columns.def && keep(columns.def[i]))) continue;
    if (teams && !teams.has(columns.team[i])) continue;
    total += columns.count[i];
    if (scale !== 0) into[columns.cell[i]] += columns.count[i] * scale;
    if (unscaled) unscaled[columns.cell[i]] += columns.count[i];
  }
  return total;
}

/** A match's own smoothed peak for a layer and window, kept so a filter
 *  change in `peak` mode does not smooth every match again. */
const ownPeaks = new WeakMap<CountColumns, Map<string, number>>();

/**
 * Add the matches up for one layer.
 *
 * `categories` gives the category table for one replay, made from the unit
 * list that replay's orders are named from, or undefined when it has none or its
 * orders do not fit it. It is only asked for a category layer.
 */
export function aggregateLayer(
  replays: readonly ReplayCounts[],
  layer: HeatLayerId,
  world: MapWorld,
  options: {
    normalise: Normalise;
    window: MatchWindow;
    categories?: (replay: ReplayCounts) => DefCategories | undefined;
    /** Count the matches and events and build no field, for a layer that is
     *  not being drawn and still has a count beside its toggle. */
    countsOnly?: boolean;
    /** Which end of a hit the damage layer counts: where it landed (the
     *  default) or where it came from. */
    damageMode?: DamageMode;
    /**
     * The engine teams to keep for each replay, by its path. Entries of other
     * teams are left out, and so is a replay with no entry here. Without it
     * every team counts.
     */
    teams?: ReadonlyMap<string, ReadonlySet<number>>;
  },
): LayerAggregate {
  const { width, height } = heatGridSize(
    world.worldWidth,
    world.worldHeight,
    MAP_GRID_RESOLUTION,
  );
  const sum = new Float32Array(width * height);
  const scratch = new Float32Array(width * height);
  const unscaled = options.countsOnly
    ? undefined
    : new Float32Array(width * height);
  const category = LAYER_CATEGORY[layer];
  let available = 0;
  let contributing = 0;
  let unclassified = 0;
  let events = 0;

  for (const replay of replays) {
    const teams = options.teams ? options.teams.get(replay.path) : null;
    if (teams === undefined) continue;
    const columns =
      layer === "orders"
        ? replay.orders
        : layer === "deaths"
          ? replay.deaths
          : layer === "damage"
            ? (replay.damage?.[options.damageMode ?? "at"] ?? null)
            : replay.buildings;
    if (!columns) continue;
    let keep: ((def: number) => boolean) | null = null;
    if (category) {
      const table = options.categories?.(replay);
      if (!table) {
        unclassified++;
        continue;
      }
      keep = (def) => table[def] === category;
    }
    available++;
    const range = windowSlices(options.window, replay.lastFrame);
    if (!range) continue;
    const total = matchCells(
      columns,
      range.lo,
      range.hi,
      keep,
      teams,
      scratch,
      0,
    );
    if (total === 0) continue;

    let scale: number;
    if (options.countsOnly) {
      // A match with an event in the window has a peak above zero, so no
      // mode needs its field to know it counts. A rate needs minutes too.
      if (options.normalise === "rate" && !(range.minutes > 0)) continue;
      contributing++;
      events += total;
      continue;
    }
    if (options.normalise === "share") scale = 1 / total;
    else if (options.normalise === "rate") {
      if (!(range.minutes > 0)) continue;
      scale = 1 / range.minutes;
    } else {
      const heldTeams = teams
        ? [...teams].sort((a, b) => a - b).join(",")
        : "*";
      const key = `${layer}:${range.lo}:${range.hi}:${width}x${height}:${heldTeams}`;
      let peaks = ownPeaks.get(columns);
      if (!peaks) {
        peaks = new Map();
        ownPeaks.set(columns, peaks);
      }
      let peak = category ? undefined : peaks.get(key);
      if (peak === undefined) {
        scratch.fill(0);
        matchCells(columns, range.lo, range.hi, keep, teams, scratch, 1);
        peak = buildHeatFieldFromCounts(scratch, world, {
          resolution: MAP_GRID_RESOLUTION,
        }).peak;
        // A category's table can change under one set of columns when a game
        // is installed, so only the layers with no table are kept.
        if (!category) peaks.set(key, peak);
      }
      if (!(peak > 0)) continue;
      scale = 1 / peak;
    }
    matchCells(columns, range.lo, range.hi, keep, teams, sum, scale, unscaled);
    contributing++;
    events += total;
  }

  if (contributing === 0 || options.countsOnly)
    return {
      field: null,
      available,
      contributing,
      unclassified,
      events,
      atPeak: null,
    };
  for (let i = 0; i < sum.length; i++) sum[i] /= contributing;
  const field = buildHeatFieldFromCounts(sum, world, {
    resolution: MAP_GRID_RESOLUTION,
    counted: events,
  });
  const out: LayerAggregate = {
    field,
    available,
    contributing,
    unclassified,
    events,
    atPeak:
      options.normalise === "peak" ? null : (field.peakWithinRadius ?? null),
  };
  if (unscaled)
    Object.defineProperty(out, "grid", {
      value: { width, height, mean: sum, events: unscaled } satisfies LayerGrid,
      enumerable: false,
    });
  return out;
}

export const LAYER_LABEL = lazyLabels<HeatLayerId>({
  buildings: msg`Building density`,
  defence: msg`Defences`,
  economy: msg`Economy`,
  orders: msg`Order density`,
  deaths: msg`Deaths`,
  damage: msg`Damage dealt`,
});

/** What the damage layer draws, for each end of a hit. The words are the
 *  replay page's (`damageLegend`). */
export const DAMAGE_MODE_LABEL = lazyLabels<DamageMode>({
  at: msg`Where damage landed`,
  origin: msg`Where damage came from`,
});

/** A count of matches in words. */
export const matchCount = (n: number) => {
  const count = formatNumber(n);
  return plural(n, { one: `${count} match`, other: `${count} matches` });
};

/** How many events a layer holds, in its own noun: "172 orders to place a
 *  building". `count` is `events` as it is written. */
export function layerEvents(
  layer: HeatLayerId,
  events: number,
  count = formatNumber(events),
): string {
  return select(layer, {
    buildings: plural(events, {
      one: `${count} order to place a building`,
      other: `${count} orders to place a building`,
    }),
    defence: plural(events, {
      one: `${count} order to place a defence`,
      other: `${count} orders to place a defence`,
    }),
    economy: plural(events, {
      one: `${count} order to place an economy building`,
      other: `${count} orders to place an economy building`,
    }),
    orders: plural(events, {
      one: `${count} order`,
      other: `${count} orders`,
    }),
    deaths: plural(events, {
      one: `${count} death`,
      other: `${count} deaths`,
    }),
    other: plural(events, {
      one: `${count} point of damage`,
      other: `${count} points of damage`,
    }),
  });
}

/** A share of what a layer holds for one match: "50% of a match's orders". */
function layerShare(layer: HeatLayerId, share: string): string {
  return select(layer, {
    buildings: `${share} of a match's orders to place a building`,
    defence: `${share} of a match's orders to place a defence`,
    economy: `${share} of a match's orders to place an economy building`,
    orders: `${share} of a match's orders`,
    deaths: `${share} of a match's deaths`,
    other: `${share} of a match's points of damage`,
  });
}

/** A fraction as a percentage a person can read: one decimal under ten. */
function percent(fraction: number): string {
  const p = fraction * 100;
  return `${p < 10 ? formatFixed(p, 1) : Math.round(p)}%`;
}

/**
 * What the legend says about a layer's brightest spot. A sum of scaled matches
 * has no count of orders to state, so it states what the scale leaves true.
 */
export function layerLegend(
  layer: HeatLayerId,
  aggregate: LayerAggregate,
  normalise: Normalise,
  window: MatchWindow,
): string {
  const { field, contributing } = aggregate;
  if (!field) return "";
  const radius = formatNumber(Math.round(field.radius));
  const reach = t`${radius} elmos`;
  const windowed = window.kind !== "whole";
  const when = windowLabel(window);
  const matches = formatNumber(contributing);
  const over = plural(contributing, {
    one: `across ${matches} match`,
    other: `across ${matches} matches`,
  });
  if (normalise === "share") {
    const share = layerShare(layer, percent(aggregate.atPeak ?? 0));
    return windowed
      ? t`on average ${share} in ${when} within ${reach} of one spot, ${over}`
      : t`on average ${share} within ${reach} of one spot, ${over}`;
  }
  if (normalise === "rate") {
    const rate = aggregate.atPeak ?? 0;
    const shown =
      rate < 10 ? formatFixed(rate, 1) : formatNumber(Math.round(rate));
    const amount = layerEvents(layer, rate, shown);
    return windowed
      ? t`on average ${amount} a minute in ${when} within ${reach} of one spot, ${over}`
      : t`on average ${amount} a minute within ${reach} of one spot, ${over}`;
  }
  return windowed
    ? t`where the most matches were at their own busiest in ${when}, ${over}. Each match is scaled to its busiest spot, so this is not a count`
    : t`where the most matches were at their own busiest, ${over}. Each match is scaled to its busiest spot, so this is not a count`;
}

// ---- start positions --------------------------------------------------------

/** One team's start in one match, with how that match went for it. */
export interface AggregateStart {
  /** The replay file, which with `team` names this start. */
  filename: string;
  gameId?: string;
  /** The engine team. */
  team: number;
  /** The side the team was on, when the record says. */
  allyTeam?: number;
  /** In elmos from the map's north west corner. */
  x: number;
  z: number;
  /** Whether its side won. Null when the match's result is not known, or the
   *  team's side is not. */
  won: boolean | null;
  /** How many players the match had, for a caller that splits by it. */
  playerCount: number;
}

/**
 * Every start position of every match, with its result (#1163 reads this).
 *
 * A dot a match, so the same place used in ten matches is ten entries. Nothing
 * here groups places or counts wins: on a map with start boxes a position is
 * anywhere in a box, and which places are "the same" is a decision this does
 * not make.
 */
export function aggregateStarts(
  matches: readonly AggregateMatch[],
  counts: ReadonlyMap<string, ReplayCounts>,
): AggregateStart[] {
  const out: AggregateStart[] = [];
  for (const m of matches) {
    const r = m.record;
    const replay = counts.get(r.path);
    if (!replay) continue;
    const allyOf = new Map<number, number>();
    for (const seat of [...r.players.filter((p) => !p.spectator), ...r.ais])
      if (seat.team !== undefined && seat.allyTeam !== undefined)
        allyOf.set(seat.team, seat.allyTeam);
    for (const start of replay.starts) {
      const allyTeam = allyOf.get(start.team);
      out.push({
        filename: r.filename,
        gameId: r.gameId,
        team: start.team,
        allyTeam,
        x: start.x,
        z: start.z,
        won:
          r.winnersKnown && allyTeam !== undefined
            ? r.winningAllyTeams.includes(allyTeam)
            : null,
        playerCount: m.playerCount,
      });
    }
  }
  return out;
}

/** How many matches have at least one start position recorded. */
export function matchesWithStarts(starts: readonly AggregateStart[]): number {
  return new Set(starts.map((s) => s.filename)).size;
}
