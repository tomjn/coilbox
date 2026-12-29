/**
 * Drawing, dragging and deleting ramps on the Compile page's 3D preview, while the Ramp tool
 * is on (issue #7356).
 *
 * A drag on bare ground draws a ramp from where it starts to where it ends. A press on a ramp
 * picks it, and a drag of an end or of the middle moves that. What a change does to the
 * document is the caller's business. This stands down when a start position's marker has taken
 * the press.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import { NUDGE, type ScreenPoint } from "../../featureEdits";
import { isOnMiddle } from "../../landforms";
import type { MapPoint, Ramp } from "../../mapDoc";
import { nudgeFor } from "../../metalEdits";
import type { Heights } from "../../playability";
import { heightOn } from "../../strokeHeights";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { END_ELMOS } from "./landformLayer";
import { asPress, keyTaken, onEscape } from "./toolKeys";

/** What of a ramp a press is on. */
export type RampPart = "from" | "to" | "middle";

/** What a drag does: draws a ramp between two places of `ground`, the ground as it was before,
 *  or moves a part of one by so many elmos. */
export type RampDrag =
  | { make: { from: MapPoint; to: MapPoint; ground: Heights } }
  | { id: string; part: RampPart; by: MapPoint };

/** What is at a place: an end of the selected ramp first, and then the top ramp there. */
export function rampPartAt(
  ramps: readonly Ramp[],
  selected: string | null,
  at: MapPoint,
): { id: string; part: RampPart } | null {
  const endAt = ({ from, to }: Ramp): RampPart | null => {
    // The ends of a short ramp leave room between them for its middle.
    const reach = Math.min(
      END_ELMOS,
      Math.hypot(to.x - from.x, to.z - from.z) / 3,
    );
    const away = (end: MapPoint) => Math.hypot(at.x - end.x, at.z - end.z);
    if (away(to) <= reach) return "to";
    return away(from) <= reach ? "from" : null;
  };
  const own = ramps.find(({ id }) => id === selected);
  for (const ramp of [...(own ? [own] : []), ...ramps.toReversed()]) {
    const end = endAt(ramp);
    if (end) return { id: ramp.id, part: end };
    if (ramp !== own && isOnMiddle(ramp, at))
      return { id: ramp.id, part: "middle" };
  }
  return own && isOnMiddle(own, at) ? { id: own.id, part: "middle" } : null;
}

export interface RampEditing {
  handle: MapScene3D | null;
  /** Whether the Ramp tool is on and the ground can be changed. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  /** The ground now, with the ramps on it. */
  heights: Heights | null;
  ramps: readonly Ramp[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** What a drag in progress does, or null once it is over. */
  onDrag: (drag: RampDrag | null) => void;
  /** What a drag that is over did. */
  onDrop: (drag: RampDrag) => void;
  /** Move the selected ramp by this many elmos. */
  onMove: (by: MapPoint) => void;
  onDelete: () => void;
  /** Drop the selection. Answers whether there was one. */
  onEscape: () => boolean;
}

export function useRampEditing(opts: RampEditing): void {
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
      from: MapPoint;
      /** What it is on, or null for bare ground. */
      on: ReturnType<typeof rampPartAt>;
      /** The ground as it was then. A ramp moves the ground under the pointer. */
      ground: Heights;
    } | null = null;
    let drag: RampDrag | null = null;

    const groundUnder = (event: PointerEvent, cast: typeof pointerOnGround) => {
      const { worldWidth: w, worldHeight: h, heights } = latest.current;
      const ground = press?.ground ?? heights;
      return (
        ground &&
        cast(event, handle, raycaster, w, h, (at) =>
          heightOn(ground.words, ground, at),
        )
      );
    };
    const partAt = (at: MapPoint) =>
      rampPartAt(latest.current.ramps, latest.current.selected, at);

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented || press) return;
      const { heights } = latest.current;
      const from = groundUnder(event, pointerOnGround);
      if (!heights || !from) return;
      const on = partAt(from);
      press = {
        pointer: event.pointerId,
        at: { x: event.clientX, y: event.clientY },
        ...{ from, on, ground: heights },
      };
      // The camera orbits on this button, so it stands down for the gesture.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      if (on) latest.current.onSelect(on.id);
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
        dom.style.cursor = at && partAt(at) ? "grab" : "";
        return;
      }
      const { at: began, from, on, ground } = press;
      if (!drag) {
        if (isClick(began, { x: event.clientX, y: event.clientY })) return;
        dom.style.cursor = on ? "grabbing" : "";
      }
      const to = groundUnder(event, pointerOnGroundOrEdge);
      if (!to) return;
      drag = on
        ? { ...on, by: { x: to.x - from.x, z: to.z - from.z } }
        : { make: { from, to, ground } };
      latest.current.onDrag(drag);
    };

    /** Ends the press, and gives the camera and the pointer back. */
    const release = () => {
      if (!press) return;
      const { pointer } = press;
      press = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
    };

    const onUp = (event: PointerEvent) => {
      if (!press || event.button !== 0) return;
      const { at, on } = press;
      release();
      if (drag) {
        const done = drag;
        drag = null;
        dom.style.cursor = "grab";
        latest.current.onDrag(null);
        latest.current.onDrop(done);
      } else if (!on && isClick(at, { x: event.clientX, y: event.clientY }))
        latest.current.onSelect(null);
    };

    const stop = () => {
      release();
      if (!drag) return;
      drag = null;
      dom.style.cursor = "";
      latest.current.onDrag(null);
    };

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (!press) return latest.current.onEscape();
        stop();
        return true;
      });
      if (keyTaken(event.target) || event.ctrlKey || event.metaKey) return;
      const { selected, onDelete, onMove } = latest.current;
      if (selected === null || press) return;
      const step = nudgeFor(event.key, NUDGE);
      if (event.key === "Delete" || event.key === "Backspace") onDelete();
      else if (step) asPress(event, () => onMove(step));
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
