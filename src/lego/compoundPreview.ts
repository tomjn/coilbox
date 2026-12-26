/**
 * A saved compound as a three.js object, for the tray to draw.
 *
 * Kept out of the picker component so a test can inspect the graph without a
 * canvas, the way `buildGlbScene` is kept out of the exporter. The pieces are
 * placed exactly as the viewport places them, mesh seating included, because a
 * preview that puts a part somewhere the builder would not is worse than no
 * preview at all.
 */

import * as THREE from "three";

import { type LegoPiece, type LegoProject, orderedPieces } from "./model";
import { seatPieceMesh } from "./pivot";
import { worldMatrix } from "./reparent";

/**
 * One compound, ready to be dropped into a cell.
 *
 * The holder carries the cell's placement, and its child carries the compound
 * itself, shifted so the assembly's middle sits on the holder's origin. Two
 * objects rather than one, because the shift has to happen before the holder
 * scales and turns it. `fit` is how big the compound should end up, in the
 * units the cell is laid out in.
 *
 * The geometry arrives as a lookup rather than a pack, so this stays clear of
 * the loader and a test can hand it a shape of its own. It is asked with the
 * piece, because a piece lifted from a game has a mesh rather than a part.
 */
export function buildCompoundHolder(
  compound: LegoProject,
  geometryFor: (piece: LegoPiece) => THREE.BufferGeometry | null,
  material: THREE.Material | ((piece: LegoPiece) => THREE.Material),
  fit: number,
): THREE.Group {
  const holder = new THREE.Group();
  const centred = new THREE.Group();
  holder.add(centred);

  const assembly = new THREE.Group();
  centred.add(assembly);

  // Each piece goes straight under the assembly, where the unit would draw it.
  // Nested groups would hand a joined piece its parent's scale.
  for (const piece of orderedPieces(compound)) {
    const group = new THREE.Group();
    group.userData.pieceId = piece.id;
    group.matrixAutoUpdate = false;
    group.matrix.copy(worldMatrix(compound, piece.id));
    // Without this three.js leaves the matrix out when the box is measured.
    group.matrixWorldNeedsUpdate = true;
    assembly.add(group);

    const geometry = geometryFor(piece);
    if (!geometry) continue;
    const mesh = new THREE.Mesh(
      geometry,
      typeof material === "function" ? material(piece) : material,
    );
    seatPieceMesh(mesh, piece.pivot);
    group.add(mesh);
  }

  // A compound of nothing but empty pieces has no size to fit, and dividing by
  // it would send the holder to infinity.
  const box = new THREE.Box3().setFromObject(assembly);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    holder.scale.setScalar(fit / Math.max(size.x, size.y, size.z, 0.001));
    centred.position.copy(centre).negate();
  }
  return holder;
}
