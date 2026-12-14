import * as THREE from "three";
import { createBend } from "./bend";

/**
 * Picking on a globe. The pointer's ray is straight in the drawn world, where
 * the land is bent onto the planet, but the hit targets and the ground are
 * flat in memory. So the ray is walked as a path in the flat world: points
 * sampled along it, each taken back through the bend.
 */

/**
 * How far apart the samples along the drawn ray are, in world units.
 * pointer.test.ts checks the pointer meets the ground within half a pixel of a
 * path sampled 20 times finer, from the ground, mid zoom and orbit. A spacing
 * of 2 fails it, where a grazing ray steps over a hilltop, and 1.5 passes.
 */
export const POINTER_STEP = 1;

/**
 * Where `ray` enters and leaves the sphere of `size` about `centre`, as
 * distances along it, or null if it misses.
 */
function throughSphere(
  ray: THREE.Ray,
  centre: THREE.Vector3,
  size: number,
): [number, number] | null {
  const toOrigin = ray.origin.clone().sub(centre);
  const b = toOrigin.dot(ray.direction);
  const disc = b * b - (toOrigin.lengthSq() - size * size);
  if (disc < 0) return null;
  return [-b - Math.sqrt(disc), -b + Math.sqrt(disc)];
}

/**
 * The drawn `ray` as a path in the flat world, through the part of it that
 * lies between sea level and `ceiling` above it on a planet of `radius`. The
 * path is empty when the ray misses that shell. It ends one step under sea
 * level when it reaches it, since land is never lower. `step` is the
 * spacing of its points.
 */
export function pointerPath(
  ray: THREE.Ray,
  radius: number,
  ceiling: number,
  step = POINTER_STEP,
): THREE.Vector3[] {
  const centre = new THREE.Vector3(0, -radius, 0);
  const shell = throughSphere(ray, centre, radius + ceiling);
  if (!shell || shell[1] <= 0) return [];
  const start = Math.max(0, shell[0]);
  const sea = throughSphere(ray, centre, radius);
  const exit =
    sea && sea[0] > start ? Math.min(shell[1], sea[0] + step) : shell[1];
  const steps = Math.max(1, Math.ceil((exit - start) / step));
  const { unbend } = createBend(radius);
  const path: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = start + ((exit - start) * i) / steps;
    path.push(unbend(ray.at(t, new THREE.Vector3())));
  }
  return path;
}

/** How many times a segment that crosses the ground is halved to find where. */
const CROSSING_HALVINGS = 24;

/** What a walk along a pointer path met. */
export interface PathPick {
  /** The instance of `targets` met first, or -1. */
  instanceId: number;
  /**
   * A ray straight down onto the point where the path met the ground, or null
   * if it never did. Straight down, since `rayToMap` samples a ray every half
   * cell and can step over the thin wedge of hill a grazing segment cuts.
   */
  ground: THREE.Ray | null;
}

/**
 * Walk `path` one segment at a time. A segment that meets `targets` ends the
 * walk with that hit. The first segment to end below the ground, by
 * `groundAt`, ends it at the point where it crosses.
 */
export function walkPointerPath(
  path: readonly THREE.Vector3[],
  targets: THREE.Object3D,
  groundAt: (x: number, z: number) => number,
): PathPick {
  const below = (p: THREE.Vector3) => p.y < groundAt(p.x, p.z);
  if (path.length === 0 || below(path[0])) {
    return { instanceId: -1, ground: null };
  }
  const raycaster = new THREE.Raycaster();
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    const direction = to.clone().sub(from);
    const length = direction.length();
    if (length === 0) continue;
    direction.divideScalar(length);
    raycaster.set(from, direction);
    raycaster.far = length;
    const hit = raycaster.intersectObject(targets, false)[0];
    if (hit) return { instanceId: hit.instanceId ?? -1, ground: null };
    if (below(to)) {
      let lo = 0;
      let hi = length;
      const at = new THREE.Vector3();
      for (let k = 0; k < CROSSING_HALVINGS; k++) {
        const mid = (lo + hi) / 2;
        if (below(at.copy(from).addScaledVector(direction, mid))) hi = mid;
        else lo = mid;
      }
      at.copy(from).addScaledVector(direction, hi);
      const top = groundAt(at.x, at.z) + 1;
      return {
        instanceId: -1,
        ground: new THREE.Ray(
          new THREE.Vector3(at.x, top, at.z),
          new THREE.Vector3(0, -1, 0),
        ),
      };
    }
  }
  return { instanceId: -1, ground: null };
}
