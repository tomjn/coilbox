import type { MatchStats } from "./bindings";

/** The match stats file's list of units destroyed (#5637). */
export type KillList = NonNullable<MatchStats["kills"]>;

/**
 * One unit as the kill list can name it. The list names units by engine id,
 * and the engine gives a dead unit's id to a later one, so a unit is its id
 * and the frames the track has it alive.
 */
export interface KillsLife {
  engineId: number;
  first: number;
  last: number;
}

export interface UnitKills {
  count: number;
  /** The metal the destroyed units cost. */
  metal: number;
}

/**
 * The units this unit destroyed at or before `frame` (#5652). A kill counts
 * when its killer has the unit's id and it falls inside the unit's life, so
 * another unit that had the same id before or after it keeps its own.
 */
export function killsBy(
  kills: KillList,
  life: KillsLife,
  frame: number,
): UnitKills {
  const upTo = Math.min(frame, life.last);
  let count = 0;
  let metal = 0;
  for (let i = 0; i < kills.frame.length; i++) {
    const at = kills.frame[i];
    if (kills.killer[i] !== life.engineId || at < life.first || at > upTo) {
      continue;
    }
    count++;
    metal += kills.metal[i] ?? 0;
  }
  return { count, metal };
}

/**
 * The entry in the kill list for this unit's own death, or -1 when it has
 * none. The first death of its id after it appeared is its own, because the
 * engine gives an id out again only once the unit that had it is gone. A unit
 * the track has to the match's last frame did not die, whatever came later.
 */
export function deathOf(
  kills: KillList,
  life: KillsLife,
  matchLastFrame: number,
): number {
  if (life.last >= matchLastFrame) return -1;
  let found = -1;
  for (let i = 0; i < kills.frame.length; i++) {
    if (kills.unit[i] !== life.engineId || kills.frame[i] < life.first) {
      continue;
    }
    if (found < 0 || kills.frame[i] < kills.frame[found]) found = i;
  }
  return found;
}
