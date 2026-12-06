import type { ReplayTrackHeader } from "../bindings";
import {
  type ProjectileValue,
  projectileAt,
  type TransformValue,
  transformAt,
} from "./curves";
import { TARGET_KIND, type TrackWindow } from "./trackWindow";

/**
 * What one unit is aiming at or working on at a frame (#5653). The same object
 * is passed to every visit, as `UnitMark` is, so read it inside the callback.
 */
export interface TargetMark {
  /** The serial of the unit doing it. */
  from: number;
  /** The serial of the unit it is aimed at, or -1 for a place, a feature or a
   *  projectile. */
  to: number;
  /** True for builder work: building, repairing, reclaiming, resurrecting or
   *  capturing. False for a weapon's aim. */
  builder: boolean;
  /** Where the target is, in elmos. */
  x: number;
  z: number;
}

const UNIT_KINDS = new Set<number>([
  TARGET_KIND.unit,
  TARGET_KIND.buildUnit,
  TARGET_KIND.reclaimUnit,
  TARGET_KIND.captureUnit,
]);

const FEATURE_KINDS = new Set<number>([
  TARGET_KIND.feature,
  TARGET_KIND.reclaimFeature,
  TARGET_KIND.resurrectFeature,
]);

const at: TransformValue = {
  x: 0,
  z: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 0,
  fx: 0,
  fz: 0,
};
const shot: ProjectileValue = { x: 0, z: 0, vx: 0, vz: 0 };
const mark: TargetMark = { from: 0, to: -1, builder: false, x: 0, z: 0 };
/** The ends a unit's weapons have drawn to, three numbers each. */
const drawn: number[] = [];

/** The key target track `t` holds at `frame`, or -1 before its first key. */
function keyAt(w: TrackWindow, t: number, frame: number): number {
  let lo = w.targetKeyStart[t];
  let hi = w.targetKeyStart[t + 1];
  // The last key at or before `frame`.
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (w.targetFrame[mid] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo > w.targetKeyStart[t] ? lo - 1 : -1;
}

/** Puts where key `k`'s target is at `frame` in {@link mark}. False when it
 *  has none: no target, or a unit or projectile not alive then. */
function placeTarget(
  w: TrackWindow,
  features: ReplayTrackHeader["features"],
  k: number,
  frame: number,
): boolean {
  const kind = w.targetKind[k];
  const ref = w.targetReference[k];
  mark.to = -1;
  if (UNIT_KINDS.has(kind)) {
    if (ref >= w.unitCount) return false;
    if (w.unitFirst[ref] > frame || w.unitLast[ref] < frame) return false;
    if (!transformAt(w, ref, frame, at)) return false;
    mark.to = w.unitSerial[ref];
    mark.x = at.x;
    mark.z = at.z;
    return true;
  }
  if (FEATURE_KINDS.has(kind)) {
    if (ref >= features.x.length) return false;
    mark.x = features.x[ref];
    mark.z = features.z[ref];
    return true;
  }
  if (kind === TARGET_KIND.projectile) {
    if (ref >= w.projectileCount) return false;
    if (w.projectileFirst[ref] > frame || w.projectileLast[ref] < frame) {
      return false;
    }
    if (!projectileAt(w, ref, frame, shot)) return false;
    mark.x = shot.x;
    mark.z = shot.z;
    return true;
  }
  if (kind === TARGET_KIND.position || kind === TARGET_KIND.terraform) {
    mark.x = w.targetX[k];
    mark.z = w.targetZ[k];
    return true;
  }
  return false;
}

/**
 * Calls `visit` for every target a unit alive at `frame` has then, in window
 * `w`. A unit whose weapons share one target is visited once for them, and
 * once more for its builder work.
 */
export function forEachTargetIn(
  w: TrackWindow,
  features: ReplayTrackHeader["features"],
  frame: number,
  visit: (target: TargetMark) => void,
): void {
  for (let i = 0; i < w.unitCount; i++) {
    if (w.unitFirst[i] > frame) break;
    if (w.unitLast[i] < frame) continue;
    const start = w.unitTargetStart[i];
    const end = w.unitTargetStart[i + 1];
    if (start === end) continue;
    drawn.length = 0;
    mark.from = w.unitSerial[i];
    for (let t = start; t < end; t++) {
      const k = keyAt(w, t, frame);
      if (k < 0 || !placeTarget(w, features, k, frame)) continue;
      mark.builder = w.targetWeapon[t] === 0;
      if (!mark.builder) {
        let again = false;
        for (let d = 0; d < drawn.length; d += 3) {
          if (
            drawn[d] === mark.to &&
            drawn[d + 1] === mark.x &&
            drawn[d + 2] === mark.z
          ) {
            again = true;
            break;
          }
        }
        if (again) continue;
        drawn.push(mark.to, mark.x, mark.z);
      }
      visit(mark);
    }
  }
}
