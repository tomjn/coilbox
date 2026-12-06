import type { MatchStats, ReplayTrackHeader } from "./bindings";
import type { ReplayTrackHandle } from "./replayTrack";

/**
 * What is inside a box drawn on the replay's unit map (#5643), at one frame of
 * the recorded track. Values are in metal, as in the stats panels.
 */

/** A box on the map in elmos, with `min` at or below `max`. */
export interface WorldBox {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** The box with these two corners, in either order. */
export function boxFromCorners(
  a: { x: number; z: number },
  b: { x: number; z: number },
): WorldBox {
  return {
    minX: Math.min(a.x, b.x),
    minZ: Math.min(a.z, b.z),
    maxX: Math.max(a.x, b.x),
    maxZ: Math.max(a.z, b.z),
  };
}

const inside = (box: WorldBox, x: number, z: number) =>
  x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ;

/**
 * Each unit definition's metal cost, in the order of `header.unitDefs`. From
 * the track's own unit types (#5634), or for a track older than those from the
 * match stats file's unit types, matched by name. Null where neither knows.
 */
export function unitCosts(
  header: Pick<ReplayTrackHeader, "unitDefs" | "unitTypes">,
  statsTypes?: MatchStats["unitTypes"] | null,
): (number | null)[] {
  if (header.unitTypes.length === header.unitDefs.length) {
    return header.unitTypes.map((type) => type.metalCost);
  }
  const byName = new Map<string, number | null>();
  for (const [i, name] of (statsTypes?.name ?? []).entries()) {
    byName.set(name.toLowerCase(), statsTypes?.metal[i] ?? null);
  }
  return header.unitDefs.map((name) => byName.get(name.toLowerCase()) ?? null);
}

/** How many of one unit type a side has in the box. */
export interface TypeCount {
  /** An index in `header.unitDefs`. */
  def: number;
  count: number;
}

/** One side's units in the box. */
export interface SideCount {
  /** The ally team, as in `header.teams`. */
  allyTeam: number;
  units: number;
  /** In metal. A unit under construction counts for the part that is built. */
  value: number;
  /** Units whose cost is not known, which the value leaves out. */
  unpriced: number;
  /** Most first, then by def. */
  types: TypeCount[];
}

export interface BoxCount {
  /** Only the sides with a unit in the box, by ally team. */
  sides: SideCount[];
  wrecks: number;
  /** The wrecks' metal, or null when the track does not have it (#5633). */
  wreckMetal: number | null;
}

/**
 * Everything inside `box` at `frame`. Null while the frame's window is not
 * loaded. A carried unit is where the track puts it, which is its transport's
 * place, so it counts with its transport.
 *
 * A wreck is a feature that appeared after the track's first frame, as the map
 * draws them. Features that were on the map from the start, such as trees and
 * rocks, are not counted.
 */
export function countInBox(
  track: Pick<ReplayTrackHandle, "header" | "forEachUnit">,
  frame: number,
  box: WorldBox,
  costs: readonly (number | null)[],
): BoxCount | null {
  const { header } = track;
  const allyOf = new Map<number, number>();
  for (const team of header.teams) allyOf.set(team.id, team.allyTeam);
  const sides = new Map<
    number,
    { side: SideCount; byDef: Map<number, number> }
  >();
  const ready = track.forEachUnit(frame, (unit) => {
    if (!inside(box, unit.x, unit.z)) return;
    const allyTeam = allyOf.get(unit.team);
    if (allyTeam === undefined) return;
    let held = sides.get(allyTeam);
    if (!held) {
      held = {
        side: { allyTeam, units: 0, value: 0, unpriced: 0, types: [] },
        byDef: new Map(),
      };
      sides.set(allyTeam, held);
    }
    held.side.units++;
    const cost = costs[unit.def];
    if (cost === null || cost === undefined) held.side.unpriced++;
    else held.side.value += cost * Math.min(Math.max(unit.build, 0), 1);
    held.byDef.set(unit.def, (held.byDef.get(unit.def) ?? 0) + 1);
  });
  if (!ready) return null;

  const { features, firstFrame } = header;
  let wrecks = 0;
  let wreckMetal: number | null = 0;
  for (let i = 0; i < features.first.length; i++) {
    const first = features.first[i];
    if (first <= firstFrame || first > frame || features.last[i] < frame) {
      continue;
    }
    if (!inside(box, features.x[i], features.z[i])) continue;
    wrecks++;
    const metal = features.metal[i];
    wreckMetal =
      metal === null || metal === undefined || wreckMetal === null
        ? null
        : wreckMetal + metal;
  }

  const out: SideCount[] = [];
  for (const { side, byDef } of sides.values()) {
    side.types = [...byDef]
      .map(([def, count]) => ({ def, count }))
      .sort((a, b) => b.count - a.count || a.def - b.def);
    out.push(side);
  }
  out.sort((a, b) => a.allyTeam - b.allyTeam);
  return { sides: out, wrecks, wreckMetal };
}
