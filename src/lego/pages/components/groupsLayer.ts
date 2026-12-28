/**
 * The groups of a piece's mesh, washed over the piece in the view (#7280).
 *
 * One mesh with a colour at every corner rather than a mesh for each group, so
 * a piece with hundreds of groups costs one draw call and changing one group
 * writes only that group's colours.
 */

import * as THREE from "three";

import type { MeshGroups } from "../../meshGroups";
import { groupHue } from "./groupHue";
import { FACE_COLOUR, ORIGIN_COLOUR } from "./ModelViewport";
import { overlayMaterial } from "./selectionAndHoverOutlines";

/** How strongly each group is washed. A picked one has to stand out from its
 *  neighbours, and the others still show the texture. */
const PLAIN_ALPHA = 0.35;
const HOVER_ALPHA = 0.6;
const PICKED_ALPHA = 0.7;
const PICKED_HOVER_ALPHA = 0.9;

export interface GroupsLayer {
  /** In the scene and not on the piece, so nothing that looks for the piece's
   *  own mesh finds it. */
  object: THREE.Mesh;
  /** Colour every group, with a box round the hovered one. */
  paint(picked: ReadonlySet<number>, hovered: number | null): void;
  dispose(): void;
}

/** `mesh` is the piece's own, up to date in the world. */
export function buildGroupsLayer(
  mesh: THREE.Mesh,
  { groupOf, triangles }: MeshGroups,
): GroupsLayer {
  // The triangles of a group are put next to each other, so a group is one run
  // of corners.
  const starts: number[] = [];
  let total = 0;
  for (const count of triangles) {
    starts.push(total * 3);
    total += count;
  }
  const next = [...starts];
  const from = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  const positions = new Float32Array(total * 9);
  for (let t = 0; t < groupOf.length; t++) {
    for (let n = 0; n < 3; n++) {
      const corner = index ? index.getX(t * 3 + n) : t * 3 + n;
      const at = next[groupOf[t]]++ * 3;
      positions[at] = from.getX(corner);
      positions[at + 1] = from.getY(corner);
      positions[at + 2] = from.getZ(corner);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const colours = new THREE.BufferAttribute(
    new Uint8Array(total * 12),
    4,
    true,
  );
  geometry.setAttribute("color", colours);
  const material = overlayMaterial(0xffffff, 1);
  material.vertexColors = true;
  // As the model is drawn, since a shipped one is inconsistent about winding.
  material.side = THREE.DoubleSide;
  const object = new THREE.Mesh(geometry, material);
  object.raycast = () => {};
  object.matrixAutoUpdate = false;
  object.matrix.copy(mesh.matrixWorld);

  // Drawn through the model, because a bolt in the list may be behind it.
  const bounds = new THREE.Box3();
  const box = new THREE.Box3Helper(bounds, FACE_COLOUR);
  (box.material as THREE.LineBasicMaterial).depthTest = false;
  box.raycast = () => {};
  box.visible = false;
  object.add(box);

  const colour = new THREE.Color();
  let drawn: { picked: ReadonlySet<number>; hovered: number | null } | null =
    null;
  const paintGroup = (group: number) => {
    const { picked, hovered } = drawn ?? { picked: new Set(), hovered: null };
    const isPicked = picked.has(group);
    const isHovered = hovered === group;
    if (isPicked) colour.setHex(ORIGIN_COLOUR);
    else if (isHovered) colour.setHex(FACE_COLOUR);
    else colour.setHSL(groupHue(group) / 360, 0.7, 0.5);
    const alpha = isPicked
      ? isHovered
        ? PICKED_HOVER_ALPHA
        : PICKED_ALPHA
      : isHovered
        ? HOVER_ALPHA
        : PLAIN_ALPHA;
    const end = starts[group] + triangles[group] * 3;
    for (let at = starts[group]; at < end; at++)
      colours.setXYZW(at, colour.r, colour.g, colour.b, alpha);
  };

  return {
    object,
    paint(picked, hovered) {
      const was = drawn;
      drawn = { picked, hovered };
      if (was?.picked === picked) {
        for (const group of [was.hovered, hovered])
          if (group !== null) paintGroup(group);
      } else {
        for (let group = 0; group < triangles.length; group++)
          paintGroup(group);
      }
      colours.needsUpdate = true;
      box.visible = hovered !== null;
      if (hovered !== null) {
        const at = starts[hovered] * 3;
        bounds.setFromArray(
          positions.subarray(at, at + triangles[hovered] * 9),
        );
      }
    },
    dispose() {
      object.removeFromParent();
      geometry.dispose();
      material.dispose();
      box.dispose();
    },
  };
}
