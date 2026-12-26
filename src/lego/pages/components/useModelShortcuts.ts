import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
} from "react";
import { formatNumber } from "../../measure";
import { isShortcut } from "../../shortcuts";
import { isTyping } from "../../useEditShortcuts";
import { focusSelection, showView } from "./cameraFraming";
import { type DrawMode, nextDrawMode } from "./drawMode";
import { attachGizmo } from "./gizmoCommit";
import type { GizmoMode } from "./ModelViewport";
import type { SceneState } from "./sceneState";
import { snappingActive } from "./snapAnchorsShown";

export interface ModelShortcutsDeps {
  selectedIdsRef: RefObject<string[]>;
  setSnapped: Dispatch<SetStateAction<boolean>>;
  setSnappedTo: Dispatch<SetStateAction<string | null>>;
  setSteppedBy: Dispatch<SetStateAction<string | null>>;
  setSlidBy: Dispatch<SetStateAction<string | null>>;
  setMode: Dispatch<SetStateAction<GizmoMode>>;
  setShortcutsOpen: Dispatch<SetStateAction<boolean>>;
  setDrawMode: Dispatch<SetStateAction<DrawMode>>;
  /** Flips the skeleton overlay from whatever it is showing now. */
  toggleSkeleton: () => void;
  /** Whether snapping is switched on in the Show menu. Alt still frees a drag. */
  snapEnabled: boolean;
  /** Flips snapping from whatever it is now. */
  toggleSnapping: () => void;
  /** Switches between one view and four. */
  toggleFourViews: () => void;
}

/**
 * Wire the scene's snap feedback into local state, and the window's keyboard
 * shortcuts into the gizmo mode, the snap hold and the shortcuts sheet.
 *
 * Both run once, on mount, and stay together because they were declared next
 * to each other before this hook existed and neither depends on a prop.
 */
export function useModelShortcuts(
  sceneRef: RefObject<SceneState | null>,
  {
    selectedIdsRef,
    setSnapped,
    setSnappedTo,
    setSteppedBy,
    setSlidBy,
    setMode,
    setShortcutsOpen,
    setDrawMode,
    toggleSkeleton,
    snapEnabled,
    toggleSnapping,
    toggleFourViews,
  }: ModelShortcutsDeps,
) {
  const altHeld = useRef(false);
  const enabled = useRef(snapEnabled);
  /** Brings the scene's snapping into line with the menu and the Alt key. */
  const applySnapping = useRef(() => {});
  applySnapping.current = () => {
    const state = sceneRef.current;
    const on = snappingActive(enabled.current, altHeld.current);
    if (!state || state.snapping === on) return;
    state.snapping = on;
    // A joined piece's handle shows two axes while it slides and three once
    // snapping is off. Not mid-drag, because that would swap what is held.
    if (state.dragging) return;
    attachGizmo(
      state,
      state.projectRef.current,
      state.selectedIdsRef.current,
      state.placingAnchorRef.current,
    );
    state.render();
  };
  useEffect(() => {
    enabled.current = snapEnabled;
    applySnapping.current();
  }, [snapEnabled]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.onSnapChange = (on, anchorName, step, slide) => {
      setSnapped(on);
      setSnappedTo(anchorName ?? null);
      setSteppedBy(step == null ? null : formatNumber(step));
      // A string, so a drag that has not changed the offset is not a re-render.
      // A dot, because many languages write a comma inside a number.
      setSlidBy(slide ? slide.map(formatNumber).join(" · ") : null);
    };
  }, [sceneRef, setSnapped, setSnappedTo, setSteppedBy, setSlidBy]);

  // Alt is held rather than toggled: letting go of snapping is a deliberate act
  // for the one piece that has to sit off the grid.
  useEffect(() => {
    const setAlt = (held: boolean) => {
      altHeld.current = held;
      applySnapping.current();
    };
    const down = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      if (isShortcut("snap-hold", event)) setAlt(true);
      if (isShortcut("snapping", event)) toggleSnapping();
      if (isShortcut("translate", event)) setMode("translate");
      if (isShortcut("rotate", event)) setMode("rotate");
      if (isShortcut("scale", event)) setMode("scale");
      if (isShortcut("frame", event)) {
        const state = sceneRef.current;
        if (state) focusSelection(state, selectedIdsRef.current);
      }
      for (const view of ["front", "side", "top"] as const) {
        if (!isShortcut(`view-${view}`, event)) continue;
        const state = sceneRef.current;
        if (state) showView(state, view, selectedIdsRef.current);
      }
      if (isShortcut("four-views", event)) toggleFourViews();
      if (isShortcut("draw-mode", event)) setDrawMode(nextDrawMode);
      if (isShortcut("skeleton", event)) toggleSkeleton();
      if (isShortcut("shortcuts", event)) setShortcutsOpen(true);
    };
    const up = (event: KeyboardEvent) => {
      if (!isShortcut("snap-hold", event)) setAlt(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [
    sceneRef,
    selectedIdsRef,
    setMode,
    setShortcutsOpen,
    setDrawMode,
    toggleSkeleton,
    toggleSnapping,
    toggleFourViews,
  ]);
}
