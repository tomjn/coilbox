import { type RefObject, useEffect, useRef } from "react";
import * as THREE from "three";

import type { LegoProject } from "../../model";
import { isShortcut } from "../../shortcuts";
import { isTyping } from "../../useEditShortcuts";
import { attachGizmo } from "./gizmoCommit";
import type { SceneState } from "./sceneState";

function reattach(state: SceneState) {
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
    measuring,
    stopMeasuring,
    pickingGuide,
    stopPickingGuide,
  }: {
    /** The piece the tool is on, or null while it is off. */
    pieceId: string | null;
    project: LegoProject;
    onStop: () => void;
    measuring: boolean;
    stopMeasuring: () => void;
    pickingGuide: boolean;
    stopPickingGuide: () => void;
  },
) {
  const stopRef = useRef(onStop);
  stopRef.current = onStop;

  // Measuring and picking a guide take the click too, so the last one chosen
  // wins: the tool coming on leaves them, and either of them coming on ends it.
  const other = measuring || pickingGuide;
  const otherWas = useRef(other);
  useEffect(() => {
    const came = other && !otherWas.current;
    otherWas.current = other;
    if (came && pieceId) stopRef.current();
  }, [other, pieceId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the tool coming on leaves the others
  useEffect(() => {
    if (!pieceId) return;
    stopMeasuring();
    stopPickingGuide();
  }, [pieceId]);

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

  useEffect(() => {
    if (!pieceId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcut("pivot-stop", event)) return;
      // A field puts its text back, and an open menu has used the key already.
      if (isTyping(event.target) || event.defaultPrevented) return;
      // Taking the handles off mid drag would lose their `mouseUp`, and leave
      // orbiting switched off.
      if (sceneRef.current?.dragging) return;
      event.preventDefault();
      stopRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sceneRef, pieceId]);
}
