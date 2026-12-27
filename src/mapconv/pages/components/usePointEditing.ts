/**
 * Placing, picking, dragging and removing points on the Compile page's 3D
 * preview, for the tools that do so, such as the Metal tool (issue #6075).
 *
 * The tool's layer draws the points. A click on the ground places one, a press
 * on a point's disc selects it and picks it up, and the pointer moves it over
 * the ground in 16 elmo steps. The new position goes to `onMove` once, when the
 * pointer is let go, so the history holds the drop and not every step on the
 * way. The arrow keys move the selected point and Delete or Backspace removes
 * it, unless a field has focus. Escape stops a drag, then drops the selection.
 *
 * What a change does to the document is the caller's business. This only reads
 * the gestures. It stands down when something else took the press: a start
 * position's marker is dragged by `useStartPositionDrag`, which marks the event
 * handled.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick, pointerNdc } from "@/placement/pointer";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { NUDGE, nudgeFor, snapToCell } from "../../metalEdits";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { asPress, keyTaken, onEscape } from "./toolKeys";

export interface PointEditing {
  handle: MapScene3D | null;
  /** What can be picked up: one disc for each of `points`, in their order. */
  layer: { discs: () => THREE.Object3D[] } | null;
  /** Whether the tool is on. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  points: MapPoint[];
  selected: number | null;
  /** Whether a click on the ground can place a point now. */
  canPlace: boolean;
  onSelect: (index: number | null) => void;
  onPlace: (at: MapPoint) => void;
  onMove: (index: number, to: MapPoint) => void;
  onDelete: (index: number) => void;
  /** A click on the ground while `canPlace` is false. */
  onRefused: () => void;
  /** Drop the selection. Answers whether there was one. */
  onEscape: () => boolean;
}

export function usePointEditing(opts: PointEditing): void {
  const { handle, layer, active } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new
  // listeners and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!handle || !layer || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: { x: number; y: number } | null = null;
    let drag: {
      pointer: number;
      index: number;
      from: MapPoint;
      to: MapPoint;
      travelled: boolean;
    } | null = null;

    const aim = (event: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
    };

    /** The point under the pointer. */
    const pointAt = (event: PointerEvent): number | null => {
      aim(event);
      const discs = layer.discs();
      const hit = raycaster.intersectObjects(discs, false)[0];
      if (!hit) return null;
      const index = discs.indexOf(hit.object);
      return index < 0 ? null : index;
    };

    const groundUnder = (
      event: PointerEvent,
      cast: typeof pointerOnGround,
    ): MapPoint | null => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      return cast(event, handle, raycaster, w, h, groundAt);
    };

    /** Stand a point's marker on the ground at `at`. It is looked up each time,
     *  because a press that selects a point has the layer draw new discs. */
    const putDisc = (index: number, at: MapPoint) => {
      const group = layer.discs()[index]?.parent;
      if (!group) return;
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      const scene = worldToScene(at, w, h, handle.scale);
      const height = groundAt?.(at) ?? 0;
      group.position.set(scene.x, height * handle.scale, scene.z);
      handle.render();
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      press = { x: event.clientX, y: event.clientY };
      const index = pointAt(event);
      if (index === null) return;
      const point = latest.current.points[index];
      if (!point) return;
      latest.current.onSelect(index);
      // The camera orbits on this button, so it stands down for the drag.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      dom.style.cursor = "grabbing";
      drag = {
        pointer: event.pointerId,
        index,
        from: { x: point.x, z: point.z },
        to: { x: point.x, z: point.z },
        travelled: false,
      };
      event.preventDefault();
    };

    /** Runs after every capture listener has seen the press. One of them having
     *  taken it, as the start positions' drag does, means it was not a click on
     *  the ground. */
    const onDownTaken = (event: PointerEvent) => {
      if (event.defaultPrevented && !drag) press = null;
    };

    const onMove = (event: PointerEvent) => {
      if (!drag) {
        dom.style.cursor = pointAt(event) !== null ? "grab" : "crosshair";
        return;
      }
      if (press && !isClick(press, { x: event.clientX, y: event.clientY })) {
        drag.travelled = true;
      }
      if (!drag.travelled) return;
      const at = groundUnder(event, pointerOnGroundOrEdge);
      if (!at) return;
      const { worldWidth: w, worldHeight: h } = latest.current;
      const to = snapToCell(at, w, h);
      putDisc(drag.index, to);
      drag.to = to;
    };

    const onUp = (event: PointerEvent) => {
      const begun = press;
      press = null;
      if (drag) {
        const { index, from, to, travelled } = drag;
        drag = null;
        handle.controls.enabled = true;
        if (dom.hasPointerCapture?.(event.pointerId))
          dom.releasePointerCapture(event.pointerId);
        dom.style.cursor = "grab";
        if (travelled && (to.x !== from.x || to.z !== from.z)) {
          latest.current.onMove(index, to);
        } else if (travelled) {
          // Dropped where it began, so the document does not change and the
          // disc goes back to where it is drawn from.
          putDisc(index, from);
        }
        return;
      }
      if (
        !begun ||
        event.button !== 0 ||
        !isClick(begun, { x: event.clientX, y: event.clientY })
      ) {
        return;
      }
      const at = groundUnder(event, pointerOnGround);
      if (!at) return;
      const { canPlace, worldWidth: w, worldHeight: h } = latest.current;
      if (!canPlace) {
        latest.current.onRefused();
        return;
      }
      latest.current.onPlace(snapToCell(at, w, h));
    };

    const stop = () => {
      press = null;
      if (!drag) return;
      const { pointer, index, from } = drag;
      drag = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
      dom.style.cursor = "crosshair";
      putDisc(index, from);
    };

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (!drag) {
          // Letting go of the button is no click any more.
          press = null;
          return latest.current.onEscape();
        }
        stop();
        return true;
      });
      const { selected, points } = latest.current;
      if (drag || selected === null || !points[selected]) return;
      if (keyTaken(event.target) || event.ctrlKey || event.metaKey) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        latest.current.onDelete(selected);
        return;
      }
      const step = nudgeFor(event.key, NUDGE);
      if (!step) return;
      event.preventDefault();
      const point = points[selected];
      const to = { x: point.x + step.x, z: point.z + step.z };
      asPress(event, () => latest.current.onMove(selected, to));
    };

    dom.style.cursor = "crosshair";
    // Capture, so a press on a point is seen before the camera takes it, and Escape before
    // the page does.
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", onKey, { capture: true });
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, layer, active]);
}
