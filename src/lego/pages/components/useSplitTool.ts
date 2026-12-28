import { type RefObject, useEffect, useRef } from "react";
import * as THREE from "three";

import type { MeshGroups } from "../../meshGroups";
import type { LegoProject } from "../../model";
import { buildGroupsLayer, type GroupsLayer } from "./groupsLayer";
import type { HoverStore } from "./hoverStore";
import type { SceneState } from "./sceneState";
import { showSelection } from "./selectionAndHoverOutlines";
import { type OtherClicks, useClickTool } from "./useClickTool";
import { reattach } from "./usePivotTool";

/** The split tool as the page holds it (#7280). */
export interface SplitTool {
  pieceId: string;
  groups: MeshGroups;
  picked: ReadonlySet<number>;
  /** The group under the pointer, in the view or in the list, as text. */
  hover: HoverStore;
  /** Pick a group, or let go of one that is picked. */
  onToggle: (group: number) => void;
  onStop: () => void;
}

const NONE: ReadonlySet<number> = new Set();

/**
 * The split tool in the scene: each group of the piece in a colour, the picked
 * ones as a selected piece is, and no move handles in the way of the clicks.
 *
 * This has to be called after the hooks that put the document's pieces and the
 * selection into the scene, since it reads the first and changes the second.
 */
export function useSplitTool(
  sceneRef: RefObject<SceneState | null>,
  scene: unknown,
  tool: SplitTool | null,
  project: LegoProject,
  selectedIds: string[],
  others: OtherClicks,
) {
  useClickTool(
    sceneRef,
    tool?.pieceId ?? null,
    () => tool?.onStop(),
    "split-stop",
    others,
  );

  const toggleRef = useRef(tool?.onToggle);
  toggleRef.current = tool?.onToggle;
  const layerRef = useRef<GroupsLayer | null>(null);
  const pieceId = tool?.pieceId;
  const groups = tool?.groups;
  const hover = tool?.hover;
  const picked = tool?.picked ?? NONE;
  const pickedRef = useRef(picked);
  pickedRef.current = picked;

  // Built again when the document changes, since the piece may have moved.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scene is only here to rerun the effect on a rebuilt scene
  useEffect(() => {
    const state = sceneRef.current;
    if (!state || !pieceId || !groups || !hover) return;
    const mesh = state.groups
      .get(pieceId)
      ?.children.find((child) => child instanceof THREE.Mesh);
    if (!mesh) return;
    mesh.updateWorldMatrix(true, false);
    const layer = buildGroupsLayer(mesh, groups);
    layerRef.current = layer;
    state.scene.add(layer.object);
    state.splitTool = {
      pieceId,
      groupOf: groups.groupOf,
      hover,
      onToggle: (group) => toggleRef.current?.(group),
    };
    const paint = () => {
      const over = hover.get();
      layer.paint(pickedRef.current, over === null ? null : Number(over));
      state.render();
    };
    showSelection(state, project, selectedIds);
    reattach(state);
    paint();
    const unsubscribe = hover.subscribe(paint);
    return () => {
      unsubscribe();
      layer.dispose();
      layerRef.current = null;
      state.splitTool = null;
      // The scene may have gone first, when the page closes.
      if (sceneRef.current !== state) return;
      showSelection(state, project, selectedIds);
      reattach(state);
    };
  }, [sceneRef, scene, pieceId, groups, hover, project, selectedIds]);

  useEffect(() => {
    const over = hover?.get() ?? null;
    layerRef.current?.paint(picked, over === null ? null : Number(over));
    sceneRef.current?.render();
  }, [sceneRef, picked, hover]);
}
