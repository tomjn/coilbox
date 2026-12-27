/**
 * Making a new piece out of part of an imported one (#7280).
 *
 * The meshes are cut and written first (`cutGroups`, `addMeshes`). This is the
 * edit of the document that follows, and the only part undo covers. Both halves
 * name new meshes, so a duplicate that shares the old mesh keeps it, and so
 * does the document undo goes back to.
 */

import { disconnectPiece, resolveConnections, same } from "./connectors";
import {
  type LegoPiece,
  type LegoProject,
  pieceById,
  uniquePieceName,
} from "./model";
import type { LoadedPack } from "./pack";
import type { RawMesh } from "./rawGeometry";
import { framesAgree, worldMatrix } from "./reparent";
import type { Vec3 } from "./snapping";

function middleOf({ min, max }: RawMesh["bbox"]): Vec3 {
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

/** The half that stays, and the new piece hanging off it. */
function halves(
  piece: LegoPiece,
  meshes: { rest: RawMesh; cut: RawMesh },
  made: { id: string; name: string },
): [LegoPiece, LegoPiece] {
  const pivot = middleOf(meshes.cut.bbox);
  const from = piece.pivot ?? [0, 0, 0];
  // The new piece is still part of the module the old one came in, so an update
  // of that module replaces both. It has no `fp`, which would say where it was
  // when the module went in.
  const { fp: _fp, ...module } = piece.module ?? {};
  return [
    { ...piece, meshId: meshes.rest.id, meshBox: meshes.rest.bbox },
    {
      id: made.id,
      name: made.name,
      parentId: piece.id,
      partId: null,
      meshId: meshes.cut.id,
      meshBox: meshes.cut.bbox,
      // Both meshes are in the old one's space, and a piece hangs from its
      // parent's turning point, so this puts every vertex where it was.
      position: [pivot[0] - from[0], pivot[1] - from[1], pivot[2] - from[2]],
      pivot,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      ...(piece.lifted ? { lifted: piece.lifted } : {}),
      ...(piece.ownMesh ? { ownMesh: piece.ownMesh } : {}),
      ...(piece.uvFlip !== undefined ? { uvFlip: piece.uvFlip } : {}),
      ...(piece.uvMirror !== undefined ? { uvMirror: piece.uvMirror } : {}),
      ...(piece.normalsAngle !== undefined
        ? { normalsAngle: piece.normalsAngle }
        : {}),
      ...(piece.module
        ? { module: module as NonNullable<LegoPiece["module"]> }
        : {}),
    },
  ];
}

/**
 * The document with every piece whose join would now put it somewhere else
 * freed where it stands. Null when one of them would change shape, because a
 * free piece takes its parent's scale and a joined one does not. That needs a
 * parent scaled unevenly and a turned join.
 */
export function freeMovedJoins(
  project: LegoProject,
  pack: LoadedPack,
): LegoProject | null {
  const placed = resolveConnections(project, pack).project;
  const moved = project.pieces.filter((before, index) => {
    const after = placed.pieces[index];
    return !(
      same(before.position, after.position) &&
      same(before.rotation, after.rotation)
    );
  });
  const freed = moved.reduce(
    (next, { id }) => disconnectPiece(next, id),
    project,
  );
  return moved.every(({ id }) =>
    framesAgree(worldMatrix(freed, id), worldMatrix(project, id)),
  )
    ? freed
    : null;
}

/**
 * The document with `pieceId` split into the two meshes. Nothing moves.
 *
 * A join sits on the box round a mesh, and the box of the half that stays may
 * be smaller. A piece whose join would now put it somewhere else is freed where
 * it stands. When it cannot be, the half that stays keeps the old box instead,
 * and every join stays as it was.
 *
 * The document comes back as it was when the piece has gone or draws another
 * mesh now, because the meshes were cut from the one it had.
 */
export function splitPiece(
  project: LegoProject,
  pack: LoadedPack,
  pieceId: string,
  from: string,
  meshes: { rest: RawMesh; cut: RawMesh },
  newId: string,
): LegoProject {
  const piece = pieceById(project, pieceId);
  if (piece?.meshId !== from) return project;
  const name = uniquePieceName(
    piece.name,
    project.pieces.map((other) => other.name),
  );
  const split: LegoProject = {
    ...project,
    pieces: project.pieces.flatMap((other) =>
      other.id === pieceId
        ? halves(other, meshes, { id: newId, name })
        : [other],
    ),
  };

  return (
    freeMovedJoins(split, pack) ?? {
      ...split,
      pieces: split.pieces.map((other) =>
        other.id === pieceId ? { ...other, meshBox: piece.meshBox } : other,
      ),
    }
  );
}
