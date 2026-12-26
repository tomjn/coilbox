/** Where the camera of a map's 3D view is, and the ground that it is to see. */

import { Vector3 } from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { fitView } from "./fitView";
import type { MapSides } from "./useSizeOutline";

/** Places looked at along each side of the ground, so that its hills are in view too. */
const PLACES = 16;

/** Nearer than this, in scene units, two views are one. A render can move a camera by its
 *  rounding. */
const SAME = 1e-3;

export interface View {
  position: Vector3;
  target: Vector3;
}

export const viewOf = ({ camera, controls }: MapScene3D): View => ({
  position: camera.position.clone(),
  target: controls.target.clone(),
});

export const sameView = (a: View, b: View) =>
  a.position.distanceTo(b.position) < SAME &&
  a.target.distanceTo(b.target) < SAME;

/** Whether two scenes are of maps of one size. The size is read from the scene, because the
 *  page can have the next map's size while the scene is still the last one's. */
export const sameSize = (a: MapScene3D, b: MapScene3D) =>
  a.scale === b.scale &&
  a.planeWidth === b.planeWidth &&
  a.planeDepth === b.planeDepth;

export function putView(handle: MapScene3D, { position, target }: View): void {
  const { camera, controls } = handle;
  controls.target.copy(target);
  camera.position.copy(position);
  controls.update();
}

export interface GroundPlaces {
  points: Vector3[];
  middle: Vector3;
}

/** Places on the ground between two corners, in the scene of a map of `size`. */
export function groundPlaces(
  from: MapPoint,
  to: MapPoint,
  size: MapSides,
  scale: number,
  heightAt: (at: MapPoint) => number,
): GroundPlaces {
  const place = (across: number, down: number) => {
    const at = {
      x: from.x + (to.x - from.x) * across,
      z: from.z + (to.z - from.z) * down,
    };
    const { x, z } = worldToScene(at, size.width, size.height, scale);
    return new Vector3(x, heightAt(at) * scale, z);
  };
  const shares = Array.from({ length: PLACES + 1 }, (_, n) => n / PLACES);
  return {
    points: shares.flatMap((down) =>
      shares.map((across) => place(across, down)),
    ),
    middle: place(0.5, 0.5),
  };
}

/** Moves the camera back until it sees the places, however far that is. `maxDistance` is how
 *  far it can go otherwise. */
export function fitPlaces(
  handle: MapScene3D,
  { points, middle }: GroundPlaces,
  maxDistance: number,
): void {
  const fit = fitView(handle.camera, points, middle);
  handle.controls.maxDistance = Math.max(
    maxDistance,
    fit.position.distanceTo(fit.target),
  );
  putView(handle, fit);
}
