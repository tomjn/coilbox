import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { clampToMap, pointerNdc } from "@/placement/pointer";
import { sceneToWorld } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";

/** The map position under the pointer, on the relief rather than sea level. */
export function groundPoint(
  event: PointerEvent,
  handle: MapScene3D,
  raycaster: THREE.Raycaster,
  worldWidth: number,
  worldHeight: number,
  groundAt: ((pos: MapPoint) => number) | null,
): MapPoint | null {
  const rect = handle.renderer.domElement.getBoundingClientRect();
  const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
  raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
  const ground = groundAt ?? (() => 0);
  const cross = (height: number): MapPoint | null => {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
    const at = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return at ? sceneToWorld(at, worldWidth, worldHeight, handle.scale) : null;
  };
  const flat = cross(0);
  if (!flat) return null;
  const relief = cross(
    ground(clampToMap(flat, worldWidth, worldHeight)) * handle.scale,
  );
  return clampToMap(relief ?? flat, worldWidth, worldHeight);
}
