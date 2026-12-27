import { type RefObject, useEffect } from "react";
import * as THREE from "three";

import type { LegoProject } from "../../model";
import { attachGizmo } from "./gizmoCommit";
import type { SceneState } from "./sceneState";
import { type OtherClicks, useClickTool } from "./useClickTool";

/** Put the handles back on whatever has them now. */
export function reattach(state: SceneState) {
  attachGizmo(
    state,
    state.projectRef.current,
    state.selectedIdsRef.current,
    state.placingAnchorRef.current,
  );
  state.render();
}

/**
 * The turning point tool in the scene: the marker on the piece's origin, the
 * handles on the marker, and Escape to leave.
 *
 * `scene` is only a dependency to pick up the fresh scene `useCanvas3D` builds
 * when it rebuilds. This has to be called after the hook that puts the
 * document's pieces into the scene, since it reads where a piece's group is.
 */
export function usePivotTool(
  sceneRef: RefObject<SceneState | null>,
  scene: unknown,
  {
    pieceId,
    project,
    onStop,
    ...others
  }: {
    /** The piece the tool is on, or null while it is off. */
    pieceId: string | null;
    project: LegoProject;
    onStop: () => void;
  } & OtherClicks,
) {
  useClickTool(sceneRef, pieceId, onStop, "pivot-stop", others);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scene is only here to rerun the effect on a rebuilt scene
  useEffect(() => {
    const state = sceneRef.current;
    if (!state || !pieceId) return;
    return () => {
      state.editPivotId = null;
      state.pivotFrom = null;
      state.pivotMark.visible = false;
      reattach(state);
    };
  }, [sceneRef, scene, pieceId]);

  // Follows the document, so an undo takes the marker back with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scene and project are what the marker is moved for
  useEffect(() => {
    const state = sceneRef.current;
    // A field that loses focus as a drag starts makes an edit, and the marker
    // must not jump from under the pointer.
    if (!state || !pieceId || state.dragging) return;
    const group = state.groups.get(pieceId);
    state.editPivotId = pieceId;
    state.pivotMark.visible = group !== undefined;
    if (group) {
      group.updateWorldMatrix(true, false);
      // The piece's own turn, so each handle changes one of the three numbers.
      group.matrixWorld.decompose(
        state.pivotMark.position,
        state.pivotMark.quaternion,
        new THREE.Vector3(),
      );
      state.pivotFrom = state.pivotMark.position.toArray();
    }
    reattach(state);
  }, [sceneRef, scene, pieceId, project]);
}
