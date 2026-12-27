import * as THREE from "three";
import { nearestCorner } from "../../meshVertices";
import type { Vec3 } from "../../snapping";
import {
  clearMeasureVertex,
  measurePoint,
  placeAnchor,
} from "./anchorsAndSnapping";
import {
  beginFaceDrag,
  endFaceDrag,
  highlightHandle,
  moveFaceDrag,
} from "./collisionHandles";
import { pickGround } from "./drivePlayback";
import { pieceIdOf } from "./gizmoCommit";
import { endsOnScreen, groundPoint, type MeasureEndRef } from "./measureLayer";
import {
  beginPackDrag,
  endPackDrag,
  highlightPlate,
  movePackDrag,
} from "./packHandles";
import { firstPieceHit, hoverPlaceFace, placeOnClick } from "./placeByFace";
import { handleUnderPointer } from "./proportionHandles";
import type { SceneState } from "./sceneState";
import { setHoveredAndNotify } from "./selectionAndHoverOutlines";
import { grabStandIn, letGoOfStandIn, moveStandIn } from "./standInDrag";
import { activeViewBounds, aimFromPointer } from "./viewLayout";

/**
 * Wire up the canvas's own pointer handling: sizing a collision face,
 * clicking to select or to place an anchor, and hovering a piece.
 *
 * Split out of the mount effect that builds the scene, camera and gizmo,
 * because those are lifetime-managed together while this is just DOM
 * listeners on the finished canvas. The gizmo's own `mouseDown`/`mouseUp`
 * listeners stay behind in that effect: they read and write `state.dragging`
 * for the same reason this file's handlers do, so splitting them here as well
 * would only move the sharing problem rather than remove it.
 *
 * Returns a function that removes every listener this attaches, including
 * the face-drag ones: an earlier version of this dispose, both before and
 * straight after the split, mirrored the caller's own `dispose` and missed
 * those four. See #2544.
 */
/** How far, in CSS pixels, the pointer may travel between press and release
 *  and still be a click. */
const CLICK_TRAVEL = 4;

/** The first of a piece's hits that is on a triangle: a line has no corners.
 *  Undefined when `front`, the first piece hit, is another piece. */
function triangleHit(
  state: SceneState,
  raycaster: THREE.Raycaster,
  front: THREE.Intersection | undefined,
  pieceId: string,
): THREE.Intersection | undefined {
  if (pieceIdOf(front?.object ?? null) !== pieceId) return undefined;
  return raycaster
    .intersectObject(state.root, true)
    .find((other) => other.face && pieceIdOf(other.object) === pieceId);
}

/** With the split tool on, the group of its piece under the pointer, or null
 *  for none. */
function groupUnderPointer(
  state: SceneState,
  raycaster: THREE.Raycaster,
  front: THREE.Intersection | undefined,
): number | null {
  const tool = state.splitTool;
  if (!tool) return null;
  const hit = triangleHit(state, raycaster, front, tool.pieceId);
  return tool.groupOf[hit?.faceIndex ?? -1] ?? null;
}

/**
 * With the turning point tool on, put the point on the vertex nearest to a
 * click on its piece. False for a click anywhere else, which selects as usual.
 */
function putPivotOnVertex(
  state: SceneState,
  raycaster: THREE.Raycaster,
  front: THREE.Intersection | undefined,
): boolean {
  const pieceId = state.editPivotId;
  if (!pieceId || pieceIdOf(front?.object ?? null) !== pieceId) return false;
  const hit = triangleHit(state, raycaster, front, pieceId);
  if (hit?.face) {
    const mesh = hit.object as THREE.Mesh;
    const point = mesh.worldToLocal(hit.point.clone());
    state.onPivotChangeRef.current?.(
      pieceId,
      nearestCorner(mesh.geometry, hit.face, point),
    );
  }
  return true;
}

export function attachPointerHandlers(state: SceneState): () => void {
  const { renderer } = state;
  const raycaster = new THREE.Raycaster();

  // Through the camera of the quadrant the press started in, in four views.
  const aimAt = (event: { clientX: number; clientY: number }) =>
    aimFromPointer(state, raycaster, event.clientX, event.clientY);

  // Sizing the volume by its faces. Registered before the selection
  // handlers below, so a press that grabbed a plate is already known by the
  // time they run. The orbit registered before all of them and has already
  // taken this press, which is why the drag switches it off rather than
  // asking it not to start: the same thing TransformControls does.
  const onFaceDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    aimAt(event);
    if (!beginFaceDrag(state, raycaster) && !beginPackDrag(state, raycaster))
      return;
    state.dragging = true;
    setHoveredAndNotify(state, null);
    renderer.domElement.setPointerCapture(event.pointerId);
    state.render();
  };
  const onFaceMove = (event: PointerEvent) => {
    if (!state.collisionDrag && !state.packDrag) return;
    aimAt(event);
    if (state.packDrag) movePackDrag(state, raycaster);
    else moveFaceDrag(state, raycaster);
  };
  const onFaceUp = (event: PointerEvent) => {
    if (!state.collisionDrag && !state.packDrag) return;
    if (state.packDrag) endPackDrag(state);
    else endFaceDrag(state);
    state.dragging = false;
    if (renderer.domElement.hasPointerCapture(event.pointerId))
      renderer.domElement.releasePointerCapture(event.pointerId);
  };
  renderer.domElement.addEventListener("pointerdown", onFaceDown);
  renderer.domElement.addEventListener("pointermove", onFaceMove);
  renderer.domElement.addEventListener("pointerup", onFaceUp);
  renderer.domElement.addEventListener("pointercancel", onFaceUp);

  // Dragging the stand-in a scenario aims at, the same way: the orbit is
  // switched off once the press is known to be on it.
  const onStandInDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    aimAt(event);
    if (!grabStandIn(state, raycaster)) return;
    state.dragging = true;
    setHoveredAndNotify(state, null);
    renderer.domElement.setPointerCapture(event.pointerId);
  };
  const onStandInMove = (event: PointerEvent) => {
    if (!state.standInDrag) return;
    aimAt(event);
    moveStandIn(state, raycaster);
  };
  const onStandInUp = (event: PointerEvent) => {
    if (!state.standInDrag) return;
    letGoOfStandIn(state);
    state.dragging = false;
    if (renderer.domElement.hasPointerCapture(event.pointerId))
      renderer.domElement.releasePointerCapture(event.pointerId);
  };
  renderer.domElement.addEventListener("pointerdown", onStandInDown);
  renderer.domElement.addEventListener("pointermove", onStandInMove);
  renderer.domElement.addEventListener("pointerup", onStandInUp);
  renderer.domElement.addEventListener("pointercancel", onStandInUp);

  // Where the pointer is for the measure tool: on the model where the ray hit
  // it, else on the ground, then snapped as a drag is.
  const measureAt = (hit: THREE.Intersection | undefined) => {
    const raw = hit
      ? ([hit.point.x, hit.point.y, hit.point.z] as Vec3)
      : groundPoint(state, raycaster);
    return raw
      ? measurePoint(state, raw, pieceIdOf(hit?.object ?? null))
      : null;
  };

  // A measurement's end pressed while measuring. It moves once the pointer
  // has travelled as far as a click may, and a press that goes nowhere is a
  // click on that end, which measures from or to it.
  let grab: (MeasureEndRef & { moved: boolean }) | null = null;

  const grabMeasureEnd = (event: PointerEvent) => {
    const rect = activeViewBounds(state);
    const end = handleUnderPointer(
      endsOnScreen(state.measure.lines.lines),
      state.camera,
      rect,
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
    );
    if (!end) return;
    grab = { id: end.id, end: end.end, moved: false };
    // The orbit has already taken this press, so it is switched off rather
    // than asked not to start, as the collision plates do.
    state.controls.enabled = false;
    renderer.domElement.setPointerCapture(event.pointerId);
  };
  const moveMeasureEnd = (event: PointerEvent) => {
    if (!grab) return;
    if (
      !grab.moved &&
      pressedAt &&
      Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) <=
        CLICK_TRAVEL
    )
      return;
    grab.moved = true;
    state.dragging = true;
    aimAt(event);
    const at = measureAt(firstPieceHit(state, raycaster));
    if (at) state.measure.onMoveEnd?.({ id: grab.id, end: grab.end }, at);
  };
  /** Let go of the end. True when it was dragged rather than clicked. */
  const dropMeasureEnd = (event: PointerEvent): boolean => {
    const held = grab;
    grab = null;
    if (!held) return false;
    state.controls.enabled = true;
    state.dragging = false;
    if (renderer.domElement.hasPointerCapture(event.pointerId))
      renderer.domElement.releasePointerCapture(event.pointerId);
    if (held.moved) {
      clearMeasureVertex(state);
      return true;
    }
    const clicked = state.measure.measurements.find((m) => m.id === held.id);
    if (clicked) state.measure.onPick?.(clicked[held.end]);
    return true;
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (grab) grab.moved = true;
    dropMeasureEnd(event);
    pressedAt = null;
  };

  // Selection happens on release, not on press, and only when the pointer
  // barely moved. Selecting on press meant a click that missed a gizmo handle
  // by a pixel cleared the selection and detached the gizmo before the drag
  // could start, and dragging empty space to orbit cleared it too.
  let pressedAt: { x: number; y: number } | null = null;
  let pressedOnGizmo = false;

  const onPointerDown = (event: PointerEvent) => {
    pressedAt = { x: event.clientX, y: event.clientY };
    // Whether a handle was grabbed has to be read now rather than on release.
    // TransformControls registered its listeners on this canvas first, so its
    // pointerdown has already set these, and its pointerup clears them again
    // before this handler's pointerup would ever see them.
    pressedOnGizmo =
      state.gizmo.dragging ||
      state.gizmo.axis !== null ||
      state.collisionDrag !== null ||
      state.packDrag !== null ||
      state.standInDrag !== null;
    if (state.measure.active && !pressedOnGizmo && event.button === 0)
      grabMeasureEnd(event);
  };
  const onPointerUp = (event: PointerEvent) => {
    const from = pressedAt;
    const onGizmo = pressedOnGizmo;
    pressedAt = null;
    pressedOnGizmo = false;
    if (dropMeasureEnd(event)) return;
    if (!from || onGizmo) return;
    // Anything past a few pixels was an orbit or a drag, not a click.
    if (
      Math.hypot(event.clientX - from.x, event.clientY - from.y) > CLICK_TRAVEL
    )
      return;

    aimAt(event);
    const hit = firstPieceHit(state, raycaster);
    if (state.measure.active) {
      const at = measureAt(hit);
      if (at) state.measure.onPick?.(at);
      return;
    }
    const pickGuide = state.onPickGuideRef.current;
    if (pickGuide) {
      pickGuide(hit ? ([hit.point.x, hit.point.y, hit.point.z] as Vec3) : null);
      return;
    }
    // Held keys do not matter, since every click adds a group or takes it out.
    const group = groupUnderPointer(state, raycaster, hit);
    if (group !== null) {
      state.splitTool?.onToggle(group);
      return;
    }
    // Clearing the selection would end the tool and lose every group picked.
    if (state.splitTool && pieceIdOf(hit?.object ?? null) === null) return;
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    if (!additive && putPivotOnVertex(state, raycaster, hit)) return;
    if (state.placingAnchorRef.current) {
      placeAnchor(state, hit);
      return;
    }
    if (state.placingPartRef.current) {
      placeOnClick(state, hit);
      return;
    }
    // A click that misses the unit while the panel takes points for a path
    // puts one on the ground there. One on the unit still selects.
    const pick = state.onGroundPickRef.current;
    if (pick && !hit) {
      const at = pickGround(state, raycaster);
      if (at) pick(at);
      return;
    }
    state.onSelectRef.current(pieceIdOf(hit?.object ?? null), additive);
  };
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerCancel);

  // Raycasting on every `pointermove` would run it far more often than the
  // screen can show a result, so a move only records where the pointer is
  // and asks for a frame. The frame itself does the one raycast that
  // frame gets, and only re-renders if the hovered piece actually changed.
  let hoverFrame = 0;
  let hoverAt: { clientX: number; clientY: number } | null = null;

  const checkHover = () => {
    hoverFrame = 0;
    if (!hoverAt || state.dragging) return;
    aimAt(hoverAt);
    if (state.measure.active) {
      state.measure.onHover?.(measureAt(firstPieceHit(state, raycaster)));
      return;
    }
    // Placing a part: the face under the pointer is what matters, not the piece.
    if (state.placingPartRef.current) {
      setHoveredAndNotify(state, null);
      hoverPlaceFace(state, firstPieceHit(state, raycaster));
      return;
    }
    // The plates sit over the model, so they answer first: a face about to
    // be grabbed is not a piece about to be picked.
    const plate = state.collisionHandles.visible
      ? raycaster.intersectObjects(state.collisionHandles.children, false)[0]
      : undefined;
    const packPlate = state.packHandles.visible
      ? raycaster.intersectObjects(state.packHandles.children, false)[0]
      : undefined;
    const lit = highlightHandle(state, plate?.object ?? null);
    if (highlightPlate(state, packPlate?.object ?? null) || lit) state.render();
    if (plate || packPlate) {
      setHoveredAndNotify(state, null);
      return;
    }
    const under = firstPieceHit(state, raycaster);
    const group = groupUnderPointer(state, raycaster, under);
    state.splitTool?.hover.set(group === null ? null : String(group));
    setHoveredAndNotify(state, pieceIdOf(under?.object ?? null));
  };
  const onPointerMove = (event: PointerEvent) => {
    if (grab) {
      moveMeasureEnd(event);
      return;
    }
    if (state.dragging) return;
    hoverAt = { clientX: event.clientX, clientY: event.clientY };
    if (!hoverFrame) hoverFrame = requestAnimationFrame(checkHover);
  };
  const onPointerLeave = () => {
    hoverAt = null;
    if (state.measure.active) {
      clearMeasureVertex(state);
      state.measure.onHover?.(null);
      state.render();
    }
    state.splitTool?.hover.set(null);
    if (!state.dragging) setHoveredAndNotify(state, null);
  };
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerleave", onPointerLeave);

  return () => {
    cancelAnimationFrame(hoverFrame);
    renderer.domElement.removeEventListener("pointerdown", onFaceDown);
    renderer.domElement.removeEventListener("pointermove", onFaceMove);
    renderer.domElement.removeEventListener("pointerup", onFaceUp);
    renderer.domElement.removeEventListener("pointercancel", onFaceUp);
    renderer.domElement.removeEventListener("pointerdown", onStandInDown);
    renderer.domElement.removeEventListener("pointermove", onStandInMove);
    renderer.domElement.removeEventListener("pointerup", onStandInUp);
    renderer.domElement.removeEventListener("pointercancel", onStandInUp);
    renderer.domElement.removeEventListener("pointerdown", onPointerDown);
    renderer.domElement.removeEventListener("pointerup", onPointerUp);
    renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
    renderer.domElement.removeEventListener("pointermove", onPointerMove);
    renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
  };
}
