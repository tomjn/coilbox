/**
 * What on a unit is about one piece and is lost when the piece goes (#7281).
 *
 * Deleting a piece asks nothing, because the game maker meant it to go. A merge
 * keeps the triangles, so it is easy to miss that the piece itself does not
 * stay.
 */

import { t } from "@lingui/core/macro";

import { actionPieces } from "./actions";
import { roleLabel } from "./animPresets";
import { loadoutPieceIds } from "./loadouts";
import { declaredPieces } from "./luaPieces";
import { type LegoPiece, type LegoProject, pieceById } from "./model";

/**
 * The piece names a compiled script asks for. The header is 32-bit words: the
 * number of pieces is the third, and the ninth is where the list of offsets to
 * their names starts (`crates/tauri-plugin-coilbox-anim/src/cob.rs`). A file
 * that ends early names the pieces read so far.
 */
export function cobPieceNames(bytes: number[]): string[] {
  const view = new DataView(new Uint8Array(bytes).buffer);
  const word = (at: number) =>
    at + 4 <= view.byteLength ? view.getUint32(at, true) : null;
  const count = word(2 * 4);
  const list = word(8 * 4);
  if (count === null || list === null) return [];
  const names: string[] = [];
  for (let n = 0; n < count; n++) {
    const start = word(list + n * 4);
    if (start === null) break;
    const end = bytes.indexOf(0, start);
    names.push(
      String.fromCharCode(...bytes.slice(start, end < 0 ? undefined : end)),
    );
  }
  return names;
}

/** Whether a script somebody owns, or the game's compiled one, names the piece.
 *  The generated script is written again from the roles, poses and actions. */
function scriptNames(project: LegoProject, piece: LegoPiece): boolean {
  // A loadout has a script of its own, and a piece of the chassis is in all.
  const parked = loadoutPieceIds(project).has(piece.id)
    ? []
    : (project.loadouts ?? []).map((loadout) => loadout.content?.script);
  if (
    [project.script, ...parked].some(
      (lua) => lua !== undefined && declaredPieces(lua).includes(piece.name),
    )
  )
    return true;
  return (
    project.script === undefined &&
    project.compiledScript !== undefined &&
    cobPieceNames(project.compiledScript.bytes).some(
      (name) => name.toLowerCase() === piece.name,
    )
  );
}

/** Everything that uses the piece, each as a few words. Empty when nothing
 *  does. */
export function pieceUses(project: LegoProject, pieceId: string): string[] {
  const piece = pieceById(project, pieceId);
  if (!piece) return [];
  const uses: string[] = [];
  if (scriptNames(project, piece)) uses.push(t`the script`);
  for (const pose of project.poses ?? []) {
    const poseName = pose.name;
    if (pose.pieces[pieceId]) uses.push(t`pose ${poseName}`);
  }
  for (const action of project.actions ?? []) {
    const actionName = action.name;
    if (actionPieces(action, project).some((moved) => moved.id === pieceId))
      uses.push(t`action ${actionName}`);
  }
  if (piece.role) {
    const roleName = roleLabel(piece.role);
    uses.push(t`role ${roleName}`);
  }
  if (piece.weapon) uses.push(t`a weapon`);
  if (piece.collision) uses.push(t`a collision shape`);
  if (piece.limits) uses.push(t`turn limits`);
  if (piece.mountPoints?.length) uses.push(t`a mount point`);
  if (piece.customAnchors?.length) uses.push(t`anchors`);
  if (piece.bone) uses.push(t`the skeleton`);
  return uses;
}
