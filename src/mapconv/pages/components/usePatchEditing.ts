/**
 * Picking, dragging, turning and deleting patches on the Compile page's 3D preview, while
 * the Patches tool is on (issue #6655).
 *
 * A press on a patch picks it and a drag moves it. A drag on bare ground turns the camera,
 * as with the Select tool. What a change does to the document is the caller's business. This
 * stands down when a start position's marker has taken the press.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import { NUDGE, type ScreenPoint, turnFor } from "../../featureEdits";
import type { MapPatch, MapPoint } from "../../mapDoc";
import { nudgeFor } from "../../metalEdits";
import { patchAt } from "../../patchEdits";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { asPress, keyTaken, onEscape } from "./toolKeys";

export interface PatchEditing {
  handle: MapScene3D | null;
  /** Whether the Patches tool is on. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  patches: MapPatch[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** How far a drag in progress has moved this patch, or null once it is over. */
  onDrag: (id: string, by: MapPoint | null) => void;
  /** Move this patch by this many elmos. */
  onMove: (id: string, by: MapPoint) => void;
  /** Turn the selected patch by this many degrees clockwise. */
  onTurn: (by: number) => void;
  onDelete: () => void;
  /** Drop the selection. Answers whether there was one. */
  onEscape: () => boolean;
}

export function usePatchEditing(opts: PatchEditing): void {
  const { handle, active } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new listeners
  // and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: {
      pointer: number;
      at: ScreenPoint;
      /** The patch the press landed on, and where on the map that was. */
      on: { id: string; from: MapPoint } | null;
      /** The ground as it was then. One with heights moves the ground under the pointer. */
      groundAt: PatchEditing["groundAt"];
    } | null = null;
    let drag: { id: string; by: MapPoint } | null = null;

    const groundUnder = (
      event: PointerEvent,
      cast: typeof pointerOnGround,
    ): MapPoint | null => {
      const { worldWidth: w, worldHeight: h } = latest.current;
      const { groundAt } = press ?? latest.current;
      return cast(event, handle, raycaster, w, h, groundAt);
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const from = groundUnder(event, pointerOnGround);
      const patch = from && patchAt(latest.current.patches, from);
      press = {
        pointer: event.pointerId,
        at: { x: event.clientX, y: event.clientY },
        on: patch ? { id: patch.id, from } : null,
        groundAt: latest.current.groundAt,
      };
      if (!patch) return;
      // The camera orbits on this button, so it stands down for the gesture.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      latest.current.onSelect(patch.id);
    };

    /** Runs after every capture listener has seen the press. One of them having taken
     *  it, as the start positions' drag does, means it was not for the tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (event.defaultPrevented) press = null;
    };

    const onMove = (event: PointerEvent) => {
      if (!press) {
        // The camera is being panned with another button.
        if (event.buttons !== 0) return;
        const at = groundUnder(event, pointerOnGround);
        const over = at && patchAt(latest.current.patches, at);
        dom.style.cursor = over ? "grab" : "";
        return;
      }
      if (!press.on) return;
      const { id, from } = press.on;
      if (!drag) {
        if (isClick(press.at, { x: event.clientX, y: event.clientY })) return;
        drag = { id, by: { x: 0, z: 0 } };
        dom.style.cursor = "grabbing";
      }
      const at = groundUnder(event, pointerOnGroundOrEdge);
      if (!at) return;
      drag.by = { x: at.x - from.x, z: at.z - from.z };
      latest.current.onDrag(id, drag.by);
    };

    /** Ends the press, and gives the camera and the pointer back. */
    const release = () => {
      if (!press) return;
      const { pointer, on } = press;
      press = null;
      if (!on) return;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
    };

    const onUp = (event: PointerEvent) => {
      if (!press || event.button !== 0) return;
      const { at, on } = press;
      release();
      if (drag) {
        const { id, by } = drag;
        drag = null;
        dom.style.cursor = "grab";
        latest.current.onDrag(id, null);
        latest.current.onMove(id, by);
      } else if (!on && isClick(at, { x: event.clientX, y: event.clientY }))
        latest.current.onSelect(null);
    };

    const stop = () => {
      release();
      if (!drag) return;
      const { id } = drag;
      drag = null;
      dom.style.cursor = "";
      latest.current.onDrag(id, null);
    };

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (!press?.on) {
          press = null;
          return latest.current.onEscape();
        }
        stop();
        return true;
      });
      if (keyTaken(event.target) || event.ctrlKey || event.metaKey) return;
      const { selected, onDelete, onMove, onTurn } = latest.current;
      if (selected === null || press) return;
      const turn = turnFor(event.key);
      const step = nudgeFor(event.key, NUDGE);
      // A feature's degrees go the other way round, and the keys turn both the same way.
      if (turn !== null) asPress(event, () => onTurn(-turn));
      else if (event.key === "Delete" || event.key === "Backspace") onDelete();
      else if (step) asPress(event, () => onMove(selected, step));
      else return;
      event.preventDefault();
    };

    // Capture, so a press is seen before the camera takes it, and Escape before the
    // page does.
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
      stop();
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, active]);
}
