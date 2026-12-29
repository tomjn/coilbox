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
import { LIFT_ELMOS } from "./boxLayer";
import { onScreen, pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { END_ELMOS } from "./landformLayer";
import { asPress, keyTaken, onEscape } from "./toolKeys";

/** How near, in pixels, a press has to be to pick an end, as for a start box. */
const PICK_RADIUS_PX = 14;

/** What of a ramp a press is on. */
export type RampPart = "from" | "to" | "middle";

/** What a drag does: draws a ramp between two places of `ground`, the ground as it was before,
 *  or moves a part of one by so many elmos. */
export type RampDrag =
  | { make: { from: MapPoint; to: MapPoint; ground: Heights } }
  | { id: string; part: RampPart; by: MapPoint };

/** Whether a place is on the middle third of a ramp, which is not for its ends however short
 *  it is. */
function isBetweenEnds(ramp: Ramp, at: MapPoint): boolean {
  const { from, to } = ramp;
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  const along = (at.x - from.x) * dx + (at.z - from.z) * dz;
  const share = along / (dx * dx + dz * dz);
  return isOnMiddle(ramp, at) && share > 1 / 3 && share < 2 / 3;
}

/**
 * What a press is on: an end of the selected ramp first, then the top ramp under it, and then
 * the nearest end of another. `at` is its place on the ground, or null beside the map, and
 * `pixelsTo` how far a place is from it on the screen.
 */
export function rampPartAt(
  ramps: readonly Ramp[],
  selected: string | null,
  at: MapPoint | null,
  pixelsTo: (place: MapPoint) => number,
): { id: string; part: RampPart } | null {
  /** The nearer end, and how far that is. */
  const endOf = (ramp: Ramp, awayFrom: (place: MapPoint) => number) => {
    if (at && isBetweenEnds(ramp, at))
      return { part: "to", away: Infinity } as const;
    const [from, to] = [awayFrom(ramp.from), awayFrom(ramp.to)];
    return to <= from
      ? ({ part: "to", away: to } as const)
      : ({ part: "from", away: from } as const);
  };
  const elmosTo = (place: MapPoint) =>
    at ? Math.hypot(at.x - place.x, at.z - place.z) : Infinity;
  const endNear = (ramp: Ramp) => {
    const { part, away } = endOf(ramp, pixelsTo);
    return away <= PICK_RADIUS_PX ? part : null;
  };
  const onRamp = (ramp: Ramp): RampPart | null => {
    const { part, away } = endOf(ramp, elmosTo);
    if (away <= END_ELMOS) return part;
    return at && isOnMiddle(ramp, at) ? (endNear(ramp) ?? "middle") : null;
  };

  const own = ramps.find(({ id }) => id === selected);
  if (own) {
    const part = endNear(own) ?? onRamp(own);
    if (part && part !== "middle") return { id: own.id, part };
  }
  const others = ramps.filter((ramp) => ramp !== own).toReversed();
  for (const ramp of [...others, ...(own ? [own] : [])]) {
    const part = onRamp(ramp);
    if (part) return { id: ramp.id, part };
  }
  const [nearest] = others
    .map((ramp) => ({ id: ramp.id, ...endOf(ramp, pixelsTo) }))
    .sort((a, b) => a.away - b.away);
  return nearest && nearest.away <= PICK_RADIUS_PX
    ? { id: nearest.id, part: nearest.part }
    : null;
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
    const partAt = (event: PointerEvent) => {
      const { worldWidth: w, worldHeight: h, heights } = latest.current;
      const { ramps, selected } = latest.current;
      if (!heights) return null;
      const at = groundUnder(event, pointerOnGround);
      return rampPartAt(ramps, selected, at, (place) => {
        const height = heightOn(heights.words, heights, place) + LIFT_ELMOS;
        const on = onScreen(place, height, handle, w, h);
        return on
          ? Math.hypot(on.x - event.clientX, on.y - event.clientY)
          : Infinity;
      });
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented || press) return;
      const { heights } = latest.current;
      const on = partAt(event);
      const from = groundUnder(
        event,
        on ? pointerOnGroundOrEdge : pointerOnGround,
      );
      if (!heights || !from) return;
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
        dom.style.cursor = partAt(event) ? "grab" : "";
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
