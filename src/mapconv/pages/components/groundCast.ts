/**
 * Where the pointer's ray first meets the ground (issue #6071).
 *
 * Crossing the ray with a plane at a guessed height lands beside a tall hill
 * seen at a low angle, or off the map altogether, so this walks the ray.
 */

import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { clampToMap, pointerNdc } from "@/placement/pointer";
import { sceneToWorld, worldToScene } from "@/placement/scene";
import type { ScreenPoint } from "../../featureEdits";
import type { MapPoint } from "../../mapDoc";

/** Elmos of flat travel between samples: the spacing of the heightmap. */
const STEP_ELMOS = 8;
/** Halvings of the last step, which take it under an elmo. */
const HALVINGS = 4;

/** The map position the ray through the pointer first meets, or null when it
 *  meets no ground: the sky, or the side of the map. */
export function pointerOnGround(
  event: { clientX: number; clientY: number },
  handle: MapScene3D,
  raycaster: THREE.Raycaster,
  worldWidth: number,
  worldHeight: number,
  groundAt: ((pos: MapPoint) => number) | null,
): MapPoint | null {
  const rect = handle.renderer.domElement.getBoundingClientRect();
  const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
  raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
  const { origin, direction } = raycaster.ray;
  const ground = groundAt ?? (() => 0);

  // The stretch of the ray that is over the map.
  let near = 0;
  let far = Number.POSITIVE_INFINITY;
  for (const [from, along, size] of [
    [origin.x, direction.x, worldWidth],
    [origin.z, direction.z, worldHeight],
  ]) {
    const half = (size * handle.scale) / 2;
    if (along === 0) {
      if (Math.abs(from) > half) return null;
      continue;
    }
    const a = (-half - from) / along;
    const b = (half - from) / along;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  if (near > far) return null;

  const at = (t: number) =>
    sceneToWorld(
      {
        x: origin.x + direction.x * t,
        z: origin.z + direction.z * t,
      },
      worldWidth,
      worldHeight,
      handle.scale,
    );
  const under = (t: number) =>
    origin.y + direction.y * t <= ground(at(t)) * handle.scale;

  const flat = Math.hypot(direction.x, direction.z);
  // Straight down, the ray stays over one point, so one look at it is enough.
  if (flat * far < 1e-9 || !Number.isFinite(far)) {
    const point = at(near);
    return direction.y < 0 ? point : null;
  }
  // Already under the ground where it reaches the map: that is its side.
  if (under(near)) return null;
  const step = (STEP_ELMOS * handle.scale) / flat;
  for (let last = near; last < far; last += step) {
    let t = Math.min(far, last + step);
    if (!under(t)) continue;
    let above = last;
    for (let i = 0; i < HALVINGS; i++) {
      const middle = (above + t) / 2;
      if (under(middle)) t = middle;
      else above = middle;
    }
    return at(t);
  }
  return null;
}

/** Where a place `height` elmos up is on the screen, in client pixels, or null for one
 *  behind the camera. */
export function onScreen(
  place: MapPoint,
  height: number,
  handle: MapScene3D,
  worldWidth: number,
  worldHeight: number,
): ScreenPoint | null {
  const rect = handle.renderer.domElement.getBoundingClientRect();
  const { x, z } = worldToScene(place, worldWidth, worldHeight, handle.scale);
  const at = new THREE.Vector3(x, height * handle.scale, z);
  at.project(handle.camera);
  if (at.z > 1) return null;
  return {
    x: rect.left + ((at.x + 1) / 2) * rect.width,
    y: rect.top + ((1 - at.y) / 2) * rect.height,
  };
}

/** Which of `discs` the pointer is over, or null. */
export function discUnder(
  event: { clientX: number; clientY: number },
  handle: MapScene3D,
  raycaster: THREE.Raycaster,
  discs: THREE.Object3D[],
): number | null {
  const rect = handle.renderer.domElement.getBoundingClientRect();
  const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
  raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
  const hit = raycaster.intersectObjects(discs, false)[0];
  const index = hit ? discs.indexOf(hit.object) : -1;
  return index < 0 ? null : index;
}

/** Where the ray through the pointer crosses the level of `height`, in elmos, on
 *  the map or beside it. Null for the sky. */
export function pointerOnLevel(
  event: { clientX: number; clientY: number },
  handle: MapScene3D,
  raycaster: THREE.Raycaster,
  worldWidth: number,
  worldHeight: number,
  height: number,
): MapPoint | null {
  const rect = handle.renderer.domElement.getBoundingClientRect();
  const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
  raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
  const at = raycaster.ray.intersectPlane(
    new THREE.Plane(new THREE.Vector3(0, 1, 0), -height * handle.scale),
    new THREE.Vector3(),
  );
  return at && sceneToWorld(at, worldWidth, worldHeight, handle.scale);
}

/** `pointerOnGround` for a gesture that may run past the edge of the map, such
 *  as a drag: a pointer beyond the map gives the nearest point on its edge,
 *  taken where the ray crosses sea level. Null for the sky. */
export function pointerOnGroundOrEdge(
  ...args: Parameters<typeof pointerOnGround>
): MapPoint | null {
  const on = pointerOnGround(...args);
  if (on) return on;
  const [, handle, raycaster, worldWidth, worldHeight] = args;
  const at = raycaster.ray.intersectPlane(
    new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
    new THREE.Vector3(),
  );
  if (!at) return null;
  const flat = sceneToWorld(at, worldWidth, worldHeight, handle.scale);
  const edge = clampToMap(flat, worldWidth, worldHeight);
  // A crossing inside the map is under ground the ray did not meet.
  return edge.x === flat.x && edge.z === flat.z ? null : edge;
}
