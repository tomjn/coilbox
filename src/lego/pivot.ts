/**
 * Where a piece turns.
 *
 * A piece's origin is the point its offset measures to, the point its children
 * hang from, and the point animation turns it about. In the format that origin
 * is wherever the modeller left the vertices relative to it, so a thigh can
 * pivot at the hip.
 *
 * Parts arrive recentred on their own bounding box, so a piece's origin starts
 * at the middle of its part and every joint would turn like a propeller.
 * `pivot` moves the geometry within the piece to fix that, and is expressed in
 * the part's own space, before the piece's rotation and scale.
 */

import { t } from "@lingui/core/macro";
import * as THREE from "three";

import { pieceOwnBox } from "./connectors";
import {
  childrenOf,
  type LegoPiece,
  type LegoProject,
  pieceById,
} from "./model";
import type { LegoPartInfo, LoadedPack } from "./pack";
import { ringMembers } from "./ringSet";
import type { Vec3 } from "./snapping";

export interface PivotChoice {
  id: string;
  label: string;
  position: Vec3;
}

/**
 * The places worth putting an origin: the middle, and the middle of each face.
 *
 * Corners are offered by snapping, which is about seating two parts together.
 * A joint turns about a face or the middle, so those are what this lists.
 */
export function pivotChoices(part: Pick<LegoPartInfo, "bbox">): PivotChoice[] {
  const { min, max } = part.bbox;
  const mid: Vec3 = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ];

  return [
    {
      id: "middle",
      get label() {
        return t`Middle`;
      },
      position: mid,
    },
    {
      id: "top",
      get label() {
        return t`Top`;
      },
      position: [mid[0], max[1], mid[2]],
    },
    {
      id: "bottom",
      get label() {
        return t`Bottom`;
      },
      position: [mid[0], min[1], mid[2]],
    },
    {
      id: "left",
      get label() {
        return t`Left`;
      },
      position: [min[0], mid[1], mid[2]],
    },
    {
      id: "right",
      get label() {
        return t`Right`;
      },
      position: [max[0], mid[1], mid[2]],
    },
    {
      id: "back",
      get label() {
        return t`Back`;
      },
      position: [mid[0], mid[1], min[2]],
    },
    {
      id: "front",
      get label() {
        return t`Front`;
      },
      position: [mid[0], mid[1], max[2]],
    },
  ];
}

function samePoint(a: Vec3, b: Vec3): boolean {
  return a.every((value, axis) => Math.abs(value - b[axis]) < 1e-4);
}

/** Which choice a piece's pivot currently sits on, if any. */
export function currentPivot(
  part: Pick<LegoPartInfo, "bbox">,
  pivot: Vec3 | undefined,
): string | null {
  const at = pivot ?? [0, 0, 0];
  const match = pivotChoices(part).find((choice) =>
    samePoint(choice.position, at),
  );
  return match?.id ?? null;
}

/**
 * What the "Turns about" menu offers for a piece, and which entry it shows.
 *
 * A piece of an imported mesh arrived turning about its own origin, so it can
 * always go back there. A point that is none of the entries shows as Custom,
 * which is listed only then, because picking it would do nothing.
 */
export function pivotMenu(
  part: Pick<LegoPartInfo, "bbox">,
  piece: Pick<LegoPiece, "pivot" | "meshId">,
): { value: string; choices: PivotChoice[] } {
  const choices = pivotChoices(part);
  let value = currentPivot(part, piece.pivot);

  if (piece.meshId && currentPivot(part, undefined) === null) {
    choices.push({
      id: "imported",
      get label() {
        return t`As imported`;
      },
      position: [0, 0, 0],
    });
    if (samePoint(piece.pivot ?? [0, 0, 0], [0, 0, 0])) value = "imported";
  }

  if (value === null) {
    value = "custom";
    choices.push({
      id: value,
      get label() {
        return t`Custom`;
      },
      position: piece.pivot ?? [0, 0, 0],
    });
  }

  return { value, choices };
}

/**
 * Seat a piece's mesh inside its group.
 *
 * The mesh sits back from the piece's origin by the pivot, so the origin is the
 * point the piece turns about rather than the part's middle. Every surface that
 * draws a piece has to do this, and the compound previews once did not, so they
 * drew a pivoted part displaced by its own pivot. One function, so the viewport
 * and the previews cannot disagree about it again.
 */
export function seatPieceMesh(mesh: THREE.Object3D, pivot: Vec3 | undefined) {
  const at = pivot ?? [0, 0, 0];
  mesh.position.set(-at[0], -at[1], -at[2]);
}

/**
 * Move a piece's origin without moving anything on screen.
 *
 * Shifting the origin by `d` would drag the geometry the other way, so the
 * piece's own position takes `d` back, turned and scaled into the parent's
 * frame. Children hang off the origin, so they take a plain `-d`: their offsets
 * are already in this piece's space.
 */
export function setPivot(
  project: LegoProject,
  pieceId: string,
  pivot: Vec3,
): LegoProject {
  const piece = pieceById(project, pieceId);
  if (!piece) return project;

  const was = piece.pivot ?? [0, 0, 0];
  const delta: Vec3 = [pivot[0] - was[0], pivot[1] - was[1], pivot[2] - was[2]];
  if (delta.every((value) => value === 0)) return project;

  // The piece's own rotation and scale sit between its position and its part,
  // so the compensation has to go through them.
  const moved = new THREE.Vector3(...delta).applyMatrix3(
    new THREE.Matrix3().setFromMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...piece.rotation)),
        new THREE.Vector3(...piece.scale),
      ),
    ),
  );

  const children = new Set(
    childrenOf(project, pieceId).map((child) => child.id),
  );

  return {
    ...project,
    pieces: project.pieces.map((other) => {
      if (other.id === pieceId) {
        return {
          ...other,
          pivot,
          position: [
            other.position[0] + moved.x,
            other.position[1] + moved.y,
            other.position[2] + moved.z,
          ] as Vec3,
        };
      }
      if (!children.has(other.id)) return other;
      return {
        ...other,
        position: [
          other.position[0] - delta[0],
          other.position[1] - delta[1],
          other.position[2] - delta[2],
        ] as Vec3,
      };
    }),
  };
}

/** Whether two pieces draw the same geometry, so one point means one place on
 *  both. */
function drawsTheSame(pack: LoadedPack, a: LegoPiece, b: LegoPiece): boolean {
  if (a.partId !== b.partId || a.meshId !== b.meshId) return false;
  if (!a.shape && !b.shape) return true;
  return (
    JSON.stringify(pieceOwnBox(pack, a)) ===
    JSON.stringify(pieceOwnBox(pack, b))
  );
}

/**
 * The pieces that take the same turning point as this one while symmetry holds:
 * the piece, its twin and the rest of its ring, each once.
 */
export function pivotPartners(
  project: LegoProject,
  pack: LoadedPack,
  pieceId: string,
): string[] {
  const piece = pieceById(project, pieceId);
  if (!piece) return [];
  const others = [piece.twin, ...(ringMembers(project.pieces, pieceId) ?? [])];
  const partners = others.filter((id): id is string => {
    const other = id ? pieceById(project, id) : undefined;
    return other !== undefined && drawsTheSame(pack, piece, other);
  });
  return [...new Set([pieceId, ...partners])];
}

/** `setPivot` for each of the pieces, to the same point in its own space. */
export function setPivots(
  project: LegoProject,
  pieceIds: string[],
  pivot: Vec3,
): LegoProject {
  return pieceIds.reduce((next, id) => setPivot(next, id, pivot), project);
}
