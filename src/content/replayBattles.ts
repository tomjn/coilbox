import type { MatchStats } from "./bindings";
import {
  clampZoom,
  MAX_ZOOM,
  type MapZoom,
  scales,
} from "./replayMapView/zoom";

/**
 * The match's battles from its stats file, for the replay page's Battles tab,
 * its timeline lane and the map's outline (#5656). The rules are the hub's
 * Battles view (`app/Domain/Replays/Battles.php` in coilbox-hub), so the two
 * agree on the same replay. Values are in metal.
 */

/** Teams the roster puts on no side. */
export const NO_SIDE = -1;

/** A box in elmos from the map's north west corner. */
export interface BattleBox {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** Where and when a battle was. `index` is its row of the file's `battles`,
 *  which is how another panel names it. */
export interface BattleSpan {
  index: number;
  start: number;
  end: number;
  box: BattleBox;
  /** The box widened by the rules' margin, the distance a unit still counted
   *  as there from, which is what the map zooms to. */
  area: BattleBox;
}

/** A unit type a side brought or lost in a battle. */
export interface BattleTile {
  type: number;
  present: number;
  lost: number;
}

/** One side's part in a battle, its teams added up. */
export interface BattleSide {
  side: number;
  teams: number[];
  lost: number;
  lostMetal: number;
  present: number;
  presentMetal: number;
  /** Most brought first, then most lost, then by name. */
  types: BattleTile[];
}

export interface Battle extends BattleSpan {
  wreckMetal: number | null;
  /** The roster's sides in order, then teams on no side. */
  sides: BattleSide[];
  /** The side that lost the least metal, or null when fewer than two sides
   *  were there or two lost the same. Teams on no side do not count. */
  least: number | null;
}

/** Each battle's place and time, in time order. Empty for a file with no
 *  battles part. */
export function battleSpans(stats: MatchStats): BattleSpan[] {
  const b = stats.battles;
  if (!b) return [];
  const margin = stats.battleRules?.margin ?? 0;
  return b.start.map((start, index) => {
    const box = {
      minX: b.minX[index],
      minZ: b.minZ[index],
      maxX: b.maxX[index],
      maxZ: b.maxZ[index],
    };
    return {
      index,
      start,
      end: b.end[index],
      box,
      area: {
        minX: box.minX - margin,
        minZ: box.minZ - margin,
        maxX: box.maxX + margin,
        maxZ: box.maxZ + margin,
      },
    };
  });
}

/**
 * Each battle with its sides' losses and what they brought, by unit type.
 * `sideOf` gives each team's side, and a team it does not name goes on
 * {@link NO_SIDE}.
 */
export function listBattles(
  stats: MatchStats,
  sideOf: ReadonlyMap<number, number>,
): Battle[] {
  const b = stats.battles;
  if (!b) return [];
  const names = stats.unitTypes?.name ?? [];
  const out: Battle[] = battleSpans(stats).map((span) => ({
    ...span,
    wreckMetal: b.wreckMetal[span.index] ?? null,
    sides: [],
    least: null,
  }));
  const sides = out.map(() => new Map<number, BattleSide>());
  const tiles = out.map(() => new Map<number, Map<number, BattleTile>>());
  const sideIn = (i: number, team: number) => {
    const side = sideOf.get(team) ?? NO_SIDE;
    let entry = sides[i].get(side);
    if (!entry) {
      entry = {
        side,
        teams: [],
        lost: 0,
        lostMetal: 0,
        present: 0,
        presentMetal: 0,
        types: [],
      };
      sides[i].set(side, entry);
    }
    return entry;
  };

  const t = b.teams;
  for (let r = 0; r < t.battle.length; r++) {
    const i = t.battle[r];
    if (!out[i]) continue;
    const entry = sideIn(i, t.team[r]);
    if (!entry.teams.includes(t.team[r])) entry.teams.push(t.team[r]);
    entry.lost += t.lost[r];
    entry.lostMetal += t.lostMetal[r];
    entry.present += t.present[r];
    entry.presentMetal += t.presentMetal[r];
  }

  const ty = b.types;
  for (let r = 0; r < ty.battle.length; r++) {
    const i = ty.battle[r];
    if (!out[i]) continue;
    const side = sideIn(i, ty.team[r]).side;
    let bySide = tiles[i].get(side);
    if (!bySide) {
      bySide = new Map();
      tiles[i].set(side, bySide);
    }
    const type = ty.type[r];
    let tile = bySide.get(type);
    if (!tile) {
      tile = { type, present: 0, lost: 0 };
      bySide.set(type, tile);
    }
    tile.present += ty.present[r];
    tile.lost += ty.lost[r];
  }

  const name = (type: number) => names[type] ?? String(type);
  out.forEach((battle, i) => {
    battle.sides = [...sides[i].values()].sort(
      (a, c) =>
        Number(a.side === NO_SIDE) - Number(c.side === NO_SIDE) ||
        a.side - c.side,
    );
    for (const entry of battle.sides) {
      entry.teams.sort((a, c) => a - c);
      entry.types = [...(tiles[i].get(entry.side)?.values() ?? [])].sort(
        (a, c) =>
          c.present - a.present ||
          c.lost - a.lost ||
          name(a.type).localeCompare(name(c.type)),
      );
    }
    battle.least = leastLost(battle.sides);
  });
  return out;
}

function leastLost(sides: readonly BattleSide[]): number | null {
  const counted = sides.filter((s) => s.side !== NO_SIDE);
  if (counted.length < 2) return null;
  const least = Math.min(...counted.map((s) => s.lostMetal));
  const at = counted.filter((s) => s.lostMetal === least);
  return at.length === 1 ? at[0].side : null;
}

/**
 * The battle going on at `frame`, or null. Where two overlap, as a long front
 * and a fight inside it can, the one that started last, which is the one a
 * viewer has most likely just stepped to.
 */
export function battleAt(
  spans: readonly BattleSpan[],
  frame: number,
): number | null {
  let found: BattleSpan | null = null;
  for (const span of spans) {
    if (span.start <= frame && frame <= span.end) {
      if (!found || span.start >= found.start) found = span;
    }
  }
  return found ? found.index : null;
}

/**
 * The map view that shows `box` whole and centred, for a map `worldWidth` by
 * `worldHeight` elmos in a box of the shape `aspect` (see {@link MapZoom}).
 * Held between the whole map and the largest zoom, and inside the map's edge.
 */
export function zoomToBox(
  box: BattleBox,
  worldWidth: number,
  worldHeight: number,
  aspect = 1,
): MapZoom {
  if (!(worldWidth > 0) || !(worldHeight > 0)) {
    return clampZoom({ zoom: 1, x: 0, y: 0, aspect });
  }
  const x0 = box.minX / worldWidth;
  const x1 = box.maxX / worldWidth;
  const y0 = box.minZ / worldHeight;
  const y1 = box.maxZ / worldHeight;
  // The scales at a zoom of 1, which the zoom multiplies.
  const unit = scales({ zoom: 1, x: 0, y: 0, aspect });
  const least = 1 / MAX_ZOOM;
  const zoom = Math.min(
    MAX_ZOOM,
    Math.max(
      1,
      Math.min(
        1 / (unit.across * Math.max(x1 - x0, least)),
        1 / (unit.down * Math.max(y1 - y0, least)),
      ),
    ),
  );
  const { across, down } = scales({ zoom, x: 0, y: 0, aspect });
  return clampZoom({
    zoom,
    x: (x0 + x1) / 2 - 0.5 / across,
    y: (y0 + y1) / 2 - 0.5 / down,
    aspect,
  });
}
