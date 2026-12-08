import {
  type StatusValue,
  shieldAt,
  statusAt,
  statusKeyAt,
  type TransformValue,
  teamAt,
  transformAt,
} from "./curves";
import { TARGET_KIND, type TrackWindow } from "./trackWindow";
import { type WindowGeometry, windowOfFrame } from "./windowStore";

/** One unit over the whole match (#5652). */
export interface UnitLife {
  serial: number;
  /** The engine's unit id, which the match stats file names units by. */
  engineId: number;
  /** An index in the header's `unitDefs`. */
  def: number;
  team: number;
  /** The first and last frame the track has it. */
  first: number;
  last: number;
  /** Where it was at `last`, in elmos. */
  lastX: number;
  lastZ: number;
}

/** What one of a unit's weapons is aimed at. */
export interface UnitTarget {
  /** From 1. */
  weapon: number;
  /** See `TARGET_KIND`. */
  kind: number;
  /** For a unit kind, the target's serial, def and team. */
  unit: { serial: number; def: number; team: number } | null;
}

/** A unit at one frame, for the selected unit's card (#5652). */
export interface UnitDetail {
  /** The team that has it at this frame. */
  team: number;
  /** 0 to 1. */
  health: number;
  /** 0 to 1, with 1 for complete. */
  build: number;
  /** 0 to 1 of the unit type's `shieldPower`. */
  shield: number;
  stockpile: number;
  flags: number;
  /** One for each weapon with a target, by weapon. */
  targets: UnitTarget[];
}

const WEAPON_KINDS = new Set<number>([
  TARGET_KIND.unit,
  TARGET_KIND.feature,
  TARGET_KIND.projectile,
  TARGET_KIND.position,
]);

const UNIT_KINDS = new Set<number>([
  TARGET_KIND.unit,
  TARGET_KIND.buildUnit,
  TARGET_KIND.reclaimUnit,
  TARGET_KIND.captureUnit,
]);

const status: StatusValue = { health: 1, build: 1 };
const place: TransformValue = {
  x: 0,
  z: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 0,
  fx: 0,
  fz: 0,
};

/** The unit with `serial` in window `w`, or -1. */
export function unitIndex(w: TrackWindow, serial: number): number {
  return w.unitSerial.indexOf(serial);
}

/**
 * The unit with `serial` at `frame` in window `w`, which must hold `frame`.
 * Null when the unit is not alive then.
 */
export function unitDetailIn(
  w: TrackWindow,
  serial: number,
  frame: number,
): UnitDetail | null {
  const i = unitIndex(w, serial);
  if (i < 0 || w.unitFirst[i] > frame || w.unitLast[i] < frame) return null;
  // A unit with no status keys is whole and complete.
  status.health = 1;
  status.build = 1;
  statusAt(w, i, frame, status);
  const key = statusKeyAt(w, i, frame);
  const targets: UnitTarget[] = [];
  for (let t = w.unitTargetStart[i]; t < w.unitTargetStart[i + 1]; t++) {
    const weapon = w.targetWeapon[t];
    if (weapon === 0) continue;
    let k = -1;
    for (let g = w.targetKeyStart[t]; g < w.targetKeyStart[t + 1]; g++) {
      if (w.targetFrame[g] > frame) break;
      k = g;
    }
    if (k < 0 || !WEAPON_KINDS.has(w.targetKind[k])) continue;
    const kind = w.targetKind[k];
    const ref = w.targetReference[k];
    targets.push({
      weapon,
      kind,
      unit:
        UNIT_KINDS.has(kind) && ref < w.unitCount
          ? {
              serial: w.unitSerial[ref],
              def: w.unitDef[ref],
              team: teamAt(w, ref, frame),
            }
          : null,
    });
  }
  targets.sort((a, b) => a.weapon - b.weapon);
  return {
    team: teamAt(w, i, frame),
    health: status.health,
    build: status.build,
    shield: shieldAt(w, i, frame),
    stockpile: key < 0 ? 0 : w.statusStockpile[key],
    flags: key < 0 ? 0 : w.statusFlags[key],
    targets,
  };
}

/**
 * The whole life of the unit with `serial`, which is alive at `frame`. A unit
 * is in every window from the one it appears in to the one it goes in, so the
 * first and last of those are found by halving, loading a handful of windows
 * however long the match. Null when no window at `frame` holds it.
 */
export async function findUnitLife(
  geometry: WindowGeometry,
  window: (index: number) => Promise<TrackWindow>,
  serial: number,
  frame: number,
): Promise<UnitLife | null> {
  const seen = new Map<number, Promise<TrackWindow>>();
  const get = (k: number) => {
    let w = seen.get(k);
    if (!w) {
      w = window(k);
      seen.set(k, w);
    }
    return w;
  };
  const holds = async (k: number) => unitIndex(await get(k), serial) >= 0;

  const start = windowOfFrame(geometry, frame);
  if (!(await holds(start))) return null;
  let lo = 0;
  let hi = start;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await holds(mid)) hi = mid;
    else lo = mid + 1;
  }
  const firstWindow = await get(lo);
  lo = start;
  hi = geometry.windowCount - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (await holds(mid)) lo = mid;
    else hi = mid - 1;
  }
  const lastWindow = await get(lo);

  const a = unitIndex(firstWindow, serial);
  const b = unitIndex(lastWindow, serial);
  const last = lastWindow.unitLast[b];
  const at = transformAt(lastWindow, b, last, place);
  return {
    serial,
    engineId: firstWindow.unitEngineId[a],
    def: firstWindow.unitDef[a],
    team: teamAt(lastWindow, b, last),
    first: firstWindow.unitFirst[a],
    last,
    lastX: at ? place.x : Number.NaN,
    lastZ: at ? place.z : Number.NaN,
  };
}
