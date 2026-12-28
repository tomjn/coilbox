/**
 * The vertices of a piece's mesh.
 *
 * A mesh sits back from its piece's origin by the pivot and nothing else
 * (`seatPieceMesh`), so the numbers in its `position` attribute are already in
 * the space a pivot is stored in. They are read as they are: a trip through the
 * world and back would add rounding.
 */

import * as THREE from "three";

import type { Vec3 } from "./snapping";

export function vertexAt(geometry: THREE.BufferGeometry, index: number): Vec3 {
  const at = geometry.getAttribute("position");
  return [at.getX(index), at.getY(index), at.getZ(index)];
}

/** The corner of a triangle nearest to `point`, which is in the mesh's own
 *  space. */
export function nearestCorner(
  geometry: THREE.BufferGeometry,
  face: Pick<THREE.Face, "a" | "b" | "c">,
  point: THREE.Vector3,
): Vec3 {
  const away = (corner: Vec3) =>
    point.distanceToSquared(new THREE.Vector3(...corner));
  const second = vertexAt(geometry, face.b);
  const third = vertexAt(geometry, face.c);
  let nearest = vertexAt(geometry, face.a);
  for (const corner of [second, third]) {
    if (away(corner) < away(nearest)) nearest = corner;
  }
  return nearest;
}
