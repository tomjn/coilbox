import type { MatchStats } from "./bindings";
import { compareFigures, type SortDirection } from "./replayMatchFigures";

/**
 * How each unit type did over the whole match (#5660), from the replay's match
 * stats file: a row for each unit type of one team or one side from
 * `teamUnitTypes`, with value lost from `kills`, and for one row what it killed
 * and what killed it from `matchups`. The rules are the hub's Units tab, so the
 * two agree on the same replay. Values are in metal.
 */

/**
 * The first logger version that wrote `unit_damage` lines. A file made from an
 * older log has 0 for every type's damage, which is not the same as no damage.
 * Rust's `UNIT_DAMAGE_SINCE`.
 */
export const UNIT_DAMAGE_LOGGER_VERSION = 5;

export interface UnitStatRow {
  type: number;
  built: number;
  lost: number;
  kills: number;
  killedMetal: number;
  lostMetal: number;
  damageDealt: number;
  damageTaken: number;
  /** Value killed for each metal spent on the units built. Null when none were
   *  built or the type costs no metal. */
  perMetal: number | null;
}

export const UNIT_STAT_COLUMNS = [
  "name",
  "built",
  "lost",
  "kills",
  "killedMetal",
  "lostMetal",
  "dealt",
  "taken",
  "perMetal",
] as const;
export type UnitStatColumn = (typeof UNIT_STAT_COLUMNS)[number];

export interface UnitStatSort {
  column: UnitStatColumn;
  dir: SortDirection;
}

export const DEFAULT_UNIT_STAT_SORT: UnitStatSort = {
  column: "killedMetal",
  dir: "desc",
};

/** Whether the file's damage dealt and taken by unit type were recorded. */
export function unitDamageRecorded(stats: MatchStats): boolean {
  return stats.loggerVersion >= UNIT_DAMAGE_LOGGER_VERSION;
}

/** The teams with a row in `teamUnitTypes`. */
export function teamsWithUnitStats(stats: MatchStats): Set<number> {
  return new Set(stats.teamUnitTypes?.team ?? []);
}

/**
 * A row for each unit type any of `teams` had, added up over those teams, in
 * type order. A type a team had without building it, such as its start unit,
 * has a row with 0 built. Null when the file has no `teamUnitTypes`.
 */
export function unitStatRows(
  stats: MatchStats,
  teams: ReadonlySet<number>,
): UnitStatRow[] | null {
  const table = stats.teamUnitTypes;
  if (!table) return null;
  const byType = new Map<number, UnitStatRow>();
  for (let i = 0; i < table.team.length; i++) {
    if (!teams.has(table.team[i])) continue;
    const type = table.type[i];
    let row = byType.get(type);
    if (!row) {
      row = {
        type,
        built: 0,
        lost: 0,
        kills: 0,
        killedMetal: 0,
        lostMetal: 0,
        damageDealt: 0,
        damageTaken: 0,
        perMetal: null,
      };
      byType.set(type, row);
    }
    row.built += table.built[i];
    row.lost += table.lost[i];
    row.kills += table.kills[i];
    row.killedMetal += table.killedMetal[i];
    row.damageDealt += table.damageDealt[i];
    row.damageTaken += table.damageTaken[i];
  }
  const kills = stats.kills;
  if (kills) {
    for (let i = 0; i < kills.team.length; i++) {
      if (!teams.has(kills.team[i])) continue;
      const row = byType.get(kills.type[i]);
      if (row) row.lostMetal += kills.metal[i];
    }
  }
  const metal = stats.unitTypes?.metal ?? [];
  const rows = [...byType.values()].sort((a, b) => a.type - b.type);
  for (const row of rows) {
    const cost = metal[row.type] ?? null;
    const spent = cost === null ? 0 : row.built * cost;
    row.perMetal = spent > 0 ? row.killedMetal / spent : null;
  }
  return rows;
}

/** Rows in the order a sort asks for. A row with no figure goes last either
 *  way, and rows that tie are in name order. */
export function sortUnitStatRows(
  rows: readonly UnitStatRow[],
  sort: UnitStatSort,
  name: (type: number) => string,
): UnitStatRow[] {
  const byName = (a: UnitStatRow, b: UnitStatRow) =>
    name(a.type).localeCompare(name(b.type)) || a.type - b.type;
  return [...rows].sort((a, b) => {
    if (sort.column === "name")
      return sort.dir === "asc" ? byName(a, b) : byName(b, a);
    const value = (row: UnitStatRow) =>
      sort.column === "dealt"
        ? row.damageDealt
        : sort.column === "taken"
          ? row.damageTaken
          : (row[
              sort.column as Exclude<UnitStatColumn, "name" | "dealt" | "taken">
            ] ?? undefined);
    return compareFigures(value(a), value(b), sort.dir) || byName(a, b);
  });
}

/** The sort after choosing a column: a new column starts most first, names A
 *  to Z, and the same column again turns round. */
export function nextUnitStatSort(
  current: UnitStatSort,
  column: UnitStatColumn,
): UnitStatSort {
  if (current.column !== column)
    return { column, dir: column === "name" ? "asc" : "desc" };
  return { column, dir: current.dir === "desc" ? "asc" : "desc" };
}

export interface UnitMatchup {
  /** The other unit type. */
  type: number;
  kills: number;
  killedMetal: number;
  /** Null when the file has no matchup damage. */
  damage: number | null;
}

export interface UnitMatchups {
  /** What the unit type killed or hurt, by the type it hit. */
  killed: UnitMatchup[];
  /** What killed or hurt it, by the attacker's type. */
  killedBy: UnitMatchup[];
}

/** Whether the file's matchups have damage. */
export function matchupDamageRecorded(stats: MatchStats): boolean {
  return (
    stats.matchups?.damage !== undefined &&
    !stats.missing.includes("matchups.damage")
  );
}

/**
 * What `teams`' units of one type killed, by the type killed, and what killed
 * them, by the killer's type, each added up over every other team. Most value
 * killed first, then most kills, then most damage, then type order. Null when
 * the file has no matchups.
 */
export function unitMatchups(
  stats: MatchStats,
  teams: ReadonlySet<number>,
  type: number,
): UnitMatchups | null {
  const table = stats.matchups;
  if (!table) return null;
  const damage = matchupDamageRecorded(stats) ? table.damage : undefined;
  const killed = new Map<number, UnitMatchup>();
  const killedBy = new Map<number, UnitMatchup>();
  const add = (into: Map<number, UnitMatchup>, other: number, i: number) => {
    let entry = into.get(other);
    if (!entry) {
      entry = {
        type: other,
        kills: 0,
        killedMetal: 0,
        damage: damage ? 0 : null,
      };
      into.set(other, entry);
    }
    entry.kills += table.kills[i];
    entry.killedMetal += table.killedMetal[i];
    if (damage && entry.damage !== null) entry.damage += damage[i];
  };
  for (let i = 0; i < table.team.length; i++) {
    if (teams.has(table.team[i]) && table.type[i] === type)
      add(killed, table.targetType[i], i);
    if (teams.has(table.targetTeam[i]) && table.targetType[i] === type)
      add(killedBy, table.type[i], i);
  }
  const order = (a: UnitMatchup, b: UnitMatchup) =>
    b.killedMetal - a.killedMetal ||
    b.kills - a.kills ||
    (b.damage ?? 0) - (a.damage ?? 0) ||
    a.type - b.type;
  return {
    killed: [...killed.values()].sort(order),
    killedBy: [...killedBy.values()].sort(order),
  };
}
