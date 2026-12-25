/**
 * Placing, picking, dragging, box selecting and removing features on the
 * Compile page's 3D preview, while the Features tool is on (issue #6081).
 *
 * The preview draws the features as instanced models, so there is nothing per
 * feature to raycast. A press is matched to a feature by where each stands on
 * screen: the nearest within a few pixels of the pointer. A click on bare ground
 * places the chosen feature. A press on a feature selects it and picks it up
 * with the rest of the selection, and the pointer moves them over the ground.
 * The move goes to `onMove` once, when the pointer is let go, so the history
 * holds the drop and not every step. A drag that starts on bare ground draws a
 * box and selects the features inside it. The arrow keys move the selection, `[`
 * and `]` turn it and Delete or Backspace removes it, unless a field has focus.
 * Escape stops a drag, then puts down the chosen feature or drops the selection.
 *
 * In Scatter mode the pointer is the brush's (`useScatterBrush`) and only the
 * keys are heard.
 *
 * What a change does to the document is the caller's business. This only reads
 * the gestures. It stands down when something else took the press: a start
 * position's marker is dragged by `useStartPositionDrag`, which marks the event
 * handled.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import { worldToScene } from "@/placement/scene";
import {
  boxSelect,
  clampMove,
  nearestWithin,
  nudgeFor,
  type ScreenPoint,
  turnFor,
} from "../../featureEdits";
import type { MapFeature, MapPoint } from "../../mapDoc";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { asPress, keyTaken, onEscape } from "./toolKeys";

/** How near, in pixels, a press has to be to a feature to pick it. */
const PICK_RADIUS_PX = 14;

/** How far above the ground, in elmos, a feature is taken to be for picking:
 *  about the middle of a tree, so a press on its crown picks it. */
const PICK_HEIGHT_ELMOS = 24;

export interface FeatureEditing {
  handle: MapScene3D | null;
  /** Whether the Features tool is on. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  features: MapFeature[];
  selected: number[];
  /** Whether a click on bare ground places a feature. */
  placing: boolean;
  /** Whether the pointer is the scatter brush's, which leaves only the keys. */
  brushing?: boolean;
  onSelect: (indices: number[]) => void;
  onPlace: (at: MapPoint) => void;
  /** Move these features by this many elmos. */
  onMove: (by: MapPoint, indices: number[]) => void;
  onDelete: () => void;
  /** Turn the selection, or the next feature placed, by this many degrees. */
  onTurn: (degrees: number) => void;
  /** Put down the chosen feature, or drop the selection. Answers whether there was either. */
  onEscape: () => boolean;
  /** Where a drag in progress would put the selection, or null once it is over. */
  onPreview?: (by: MapPoint | null) => void;
}

export function useFeatureEditing(opts: FeatureEditing): void {
  const { handle, active } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new
  // listeners and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: (ScreenPoint & { pointer: number }) | null = null;
    let drag: {
      /** The feature the press landed on. */
      index: number;
      /** What moves with it: the selection if it was in it. */
      indices: number[];
      from: MapPoint;
      by: MapPoint;
      travelled: boolean;
    } | null = null;
    let box: { travelled: boolean } | null = null;
    let boxEl: HTMLDivElement | null = null;

    /** Where each feature stands on screen, in client pixels, or null for one
     *  behind the camera. */
    const screenPoints = (): (ScreenPoint | null)[] => {
      const {
        features,
        worldWidth: w,
        worldHeight: h,
        groundAt,
      } = latest.current;
      const rect = dom.getBoundingClientRect();
      handle.camera.updateMatrixWorld();
      const at = new THREE.Vector3();
      return features.map((f) => {
        const scene = worldToScene(f, w, h, handle.scale);
        const ground = groundAt?.(f) ?? 0;
        at.set(scene.x, (ground + PICK_HEIGHT_ELMOS) * handle.scale, scene.z);
        at.project(handle.camera);
        if (at.z > 1) return null;
        return {
          x: rect.left + ((at.x + 1) / 2) * rect.width,
          y: rect.top + ((1 - at.y) / 2) * rect.height,
        };
      });
    };

    /** The feature under the pointer. */
    const featureAt = (event: PointerEvent): number | null =>
      nearestWithin(
        screenPoints(),
        { x: event.clientX, y: event.clientY },
        PICK_RADIUS_PX,
      );

    const groundUnder = (
      event: PointerEvent,
      cast: typeof pointerOnGround,
    ): MapPoint | null => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      return cast(event, handle, raycaster, w, h, groundAt);
    };

    const drawBox = (from: ScreenPoint, to: ScreenPoint) => {
      if (!boxEl) {
        boxEl = document.createElement("div");
        boxEl.dataset.featureBox = "";
        Object.assign(boxEl.style, {
          position: "fixed",
          pointerEvents: "none",
          zIndex: "50",
          border: "1px dashed #fef08a",
          background: "rgba(254, 240, 138, 0.12)",
        });
        document.body.appendChild(boxEl);
      }
      Object.assign(boxEl.style, {
        left: `${Math.min(from.x, to.x)}px`,
        top: `${Math.min(from.y, to.y)}px`,
        width: `${Math.abs(to.x - from.x)}px`,
        height: `${Math.abs(to.y - from.y)}px`,
      });
    };
    const removeBox = () => {
      boxEl?.remove();
      boxEl = null;
    };

    const onDown = (event: PointerEvent) => {
      if (latest.current.brushing) return;
      if (event.button !== 0 || event.defaultPrevented) return;
      const { clientX: x, clientY: y, pointerId: pointer } = event;
      press = { x, y, pointer };
      const index = featureAt(event);
      const grabbed = index !== null ? latest.current.features[index] : null;
      // The camera orbits on this button, so it stands down for the gesture.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      if (index === null || !grabbed) {
        box = { travelled: false };
        return;
      }
      const { selected } = latest.current;
      const indices = selected.includes(index) ? selected : [index];
      if (indices !== selected) latest.current.onSelect(indices);
      dom.style.cursor = "grabbing";
      drag = {
        index,
        indices,
        from: groundUnder(event, pointerOnGroundOrEdge) ?? {
          x: grabbed.x,
          z: grabbed.z,
        },
        by: { x: 0, z: 0 },
        travelled: false,
      };
      event.preventDefault();
    };

    /** Runs after every capture listener has seen the press. One of them having
     *  taken it, as the start positions' drag does, means it was not for the
     *  tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (!event.defaultPrevented || drag) return;
      press = null;
      box = null;
      handle.controls.enabled = true;
    };

    const onMove = (event: PointerEvent) => {
      if (latest.current.brushing) return;
      const here = { x: event.clientX, y: event.clientY };
      if (!drag && !box) {
        dom.style.cursor = featureAt(event) !== null ? "grab" : "crosshair";
        return;
      }
      if (press && !isClick(press, here)) {
        if (drag) drag.travelled = true;
        if (box) box.travelled = true;
      }
      if (box?.travelled && press) drawBox(press, here);
      if (!drag?.travelled) return;
      const at = groundUnder(event, pointerOnGroundOrEdge);
      if (!at) return;
      const { features, worldWidth: w, worldHeight: h } = latest.current;
      drag.by = clampMove(
        features,
        drag.indices,
        {
          x: Math.round(at.x - drag.from.x),
          z: Math.round(at.z - drag.from.z),
        },
        w,
        h,
      );
      latest.current.onPreview?.(drag.by);
    };

    const release = (pointer: number) => {
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
    };

    const onUp = (event: PointerEvent) => {
      const begun = press;
      press = null;
      if (drag) {
        const { index, indices, by, travelled } = drag;
        drag = null;
        release(event.pointerId);
        dom.style.cursor = "grab";
        latest.current.onPreview?.(null);
        if (travelled) {
          if (by.x !== 0 || by.z !== 0) latest.current.onMove(by, indices);
        } else if (indices.length > 1) {
          // A click on one of several narrows the selection to it.
          latest.current.onSelect([index]);
        }
        return;
      }
      if (box) {
        const { travelled } = box;
        box = null;
        removeBox();
        release(event.pointerId);
        if (!begun || event.button !== 0) return;
        const here = { x: event.clientX, y: event.clientY };
        if (travelled) {
          latest.current.onSelect(boxSelect(screenPoints(), begun, here));
          return;
        }
        const at = groundUnder(event, pointerOnGround);
        if (!at) return;
        if (latest.current.placing) {
          latest.current.onPlace({ x: Math.round(at.x), z: Math.round(at.z) });
        } else if (latest.current.selected.length > 0) {
          latest.current.onSelect([]);
        }
      }
    };

    const stop = (pointer: number) => {
      press = null;
      box = null;
      removeBox();
      if (drag) {
        drag = null;
        latest.current.onPreview?.(null);
      }
      dom.style.cursor = "crosshair";
      release(pointer);
    };
    const onCancel = (event: PointerEvent) => stop(event.pointerId);

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (!press) return latest.current.onEscape();
        stop(press.pointer);
        return true;
      });
      if (press || keyTaken(event.target)) return;
      if (event.ctrlKey || event.metaKey) return;
      const { selected, features, placing } = latest.current;
      const any = selected.some((i) => features[i]);
      const turn = turnFor(event.key);
      if (turn !== null) {
        if (!any && !placing) return;
        event.preventDefault();
        asPress(event, () => latest.current.onTurn(turn));
        return;
      }
      if (!any) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        latest.current.onDelete();
        return;
      }
      const step = nudgeFor(event.key);
      if (!step) return;
      event.preventDefault();
      asPress(event, () => latest.current.onMove(step, selected));
    };

    dom.style.cursor = "crosshair";
    // Capture, so a press on a feature is seen before the camera takes it, and Escape
    // before the page does.
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, { capture: true });
      removeBox();
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, active]);
}
