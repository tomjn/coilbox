import type { MatchStats } from "./bindings";
import { figuresAt } from "./matchStatsFigures";

/**
 * What each player owned at one frame of a match stats file, for the replay
 * page's Armies tab (#5649). The rules are the hub's Armies tab
 * (`app/Domain/Replays/Armies.php` in coilbox-hub), so the two agree on the
 * same replay. Values are in metal.
 */

/** The composition's `why` values this reads. */
const STARTED = 0;
const LOST = 2;
const REPLACED = 5;

/** The bar's segments, in order: the stats grid's value groups, then value
 *  still in production. */
export const ARMY_SEGMENTS = [
  "army",
  "economy",
  "other",
  "production",
] as const;
export type ArmySegment = (typeof ARMY_SEGMENTS)[number];
export type ArmyBar = Record<ArmySegment, number>;

/** One unit type's counts for a team at a frame. */
export interface ArmyTile {
  alive: number;
  building: number;
  lost: number;
}

/** Where each class's tiles go after the start unit. Then come the other
 *  buildings, then the units that move. A file before version 3 does not say
 *  which types move, so every other class goes with the units that move. */
const PLACE: Record<string, number> = { factory: 1, economy: 2, defence: 3 };
const OTHER_BUILDINGS = 4;
const MOBILE = 5;

/**
 * Each team's unit types in tile order: what the team started with, then
 * factories, economy, defence, other buildings, then the units that move.
 * Within each, by metal cost, cheapest first, then by name. A team lists every
 * type it had at any time in the match.
 */
export function armyOrder(stats: MatchStats): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const types = stats.unitTypes;
  const c = stats.composition;
  if (!types || !c) return out;
  const had = new Map<number, Set<number>>();
  const replacedAt = new Map<number, Set<number>>();
  for (let r = 0; r < c.frame.length; r++) {
    const team = c.team[r];
    if (!had.has(team)) had.set(team, new Set());
    had.get(team)?.add(c.type[r]);
    if (c.why[r] === REPLACED) {
      if (!replacedAt.has(team)) replacedAt.set(team, new Set());
      replacedAt.get(team)?.add(c.frame[r]);
    }
  }
  // The team's first unit, and one the game's script put in place of a start
  // unit on the same frame.
  const first = new Map<number, Set<number>>();
  for (let r = 0; r < c.frame.length; r++) {
    if (c.why[r] !== STARTED) continue;
    const team = c.team[r];
    if (!first.has(team) || replacedAt.get(team)?.has(c.frame[r])) {
      if (!first.has(team)) first.set(team, new Set());
      first.get(team)?.add(c.type[r]);
    }
  }
  for (const [team, set] of [...had].sort(([a], [b]) => a - b)) {
    const place = (t: number) =>
      first.get(team)?.has(t)
        ? 0
        : (PLACE[types.class[t]] ??
          ((types.mobile?.[t] ?? true) ? MOBILE : OTHER_BUILDINGS));
    const list = [...set].sort(
      (a, b) =>
        place(a) - place(b) ||
        (types.metal[a] ?? 0) - (types.metal[b] ?? 0) ||
        (types.name[a] < types.name[b]
          ? -1
          : types.name[a] > types.name[b]
            ? 1
            : 0),
    );
    out.set(team, list);
  }
  return out;
}

/**
 * Each team's tiles at the end of `frame`: for every unit type it had at the
 * frame or before, how many were alive, being built and lost. A unit given away
 * leaves the giver's counts and joins the receiver's on the frame it was given,
 * and it is no loss.
 */
export function armyTiles(
  stats: MatchStats,
  frame: number,
  teams: readonly number[],
): Map<number, Map<number, ArmyTile>> {
  const out = new Map<number, Map<number, ArmyTile>>();
  for (const team of teams) out.set(team, new Map());
  const c = stats.composition;
  if (!c) return out;
  for (let r = 0; r < c.frame.length && c.frame[r] <= frame; r++) {
    const tiles = out.get(c.team[r]);
    if (!tiles) continue;
    let tile = tiles.get(c.type[r]);
    if (!tile) {
      tile = { alive: 0, building: 0, lost: 0 };
      tiles.set(c.type[r], tile);
    }
    tile.alive += c.built[r];
    tile.building += c.building[r];
    if (c.why[r] === LOST) tile.lost++;
  }
  return out;
}

/**
 * Each team's value at the end of `frame`, split as the bar draws it: the
 * stats grid's army, economy and other values, and the metal value of what is
 * still being built. Null when the file has no value part.
 */
export function armyBars(
  stats: MatchStats,
  frame: number,
  teams: readonly number[],
): Map<number, ArmyBar> | null {
  const value = stats.value;
  if (!value) return null;
  const figures = figuresAt(stats, frame, teams);
  const out = new Map<number, ArmyBar>();
  for (const team of teams) {
    const f = figures.get(team);
    out.set(team, {
      army: f?.army ?? 0,
      economy: f?.economy ?? 0,
      other: f?.other ?? 0,
      production: 0,
    });
  }
  const samples = value.production.metal[0]?.length ?? 0;
  if (samples > 0) {
    const i = Math.max(
      0,
      Math.min(
        samples - 1,
        Math.floor((frame - stats.firstFrame) / value.step),
      ),
    );
    value.teams.forEach((team, t) => {
      const bar = out.get(team);
      if (bar) bar.production = value.production.metal[t][i] ?? 0;
    });
  }
  return out;
}
