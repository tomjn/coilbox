/**
 * Drawing, dragging and deleting paths on the Compile page's 3D preview, while the Path tool
 * is on (issue #7357).
 *
 * A click on bare ground starts a path, and each click after it adds a point at the end. A
 * click on the last point, a double click or Enter ends it. A click on the line of the
 * selected path puts a point in there. A drag of a point moves it, and one on the rest of a
 * path moves all of it. A drag on bare ground turns the view, also while a path is drawn.
 * What a change does to the document is the caller's business. This stands down when a start
 * position's marker has taken the press.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import { worldToScene } from "@/placement/scene";
import { NUDGE, nearestWithin, type ScreenPoint } from "../../featureEdits";
import { landformAt } from "../../landformEdits";
import { pathPieces } from "../../landforms";
import type { MapPoint, Path } from "../../mapDoc";
import { nudgeFor } from "../../metalEdits";
import type { Heights } from "../../playability";
import { heightOn } from "../../strokeHeights";
import { LIFT_ELMOS } from "./boxLayer";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { END_ELMOS } from "./landformLayer";
import { asPress, keyTaken, onEscape } from "./toolKeys";
import { toSegment } from "./useBoxEditing";

/** How near, in pixels, a press has to be to pick a point or the line, as for a start box. */
const PICK_RADIUS_PX = 14;

/** What of a path a press is on: the point of a number, its line, or the rest of it. */
export type PathPart = number | "line" | "middle";

/** A drag that moves a point of a path, or with null all of it, by so many elmos. */
export interface PathDrag {
  id: string;
  point: number | null;
  by: MapPoint;
}

export interface PathEditing {
  handle: MapScene3D | null;
  /** Whether the Path tool is on and the ground can be changed. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  /** The ground now, with the paths on it. */
  heights: Heights | null;
  paths: readonly Path[];
  /** The id of the selected ramp or path. */
  selected: string | null;
  /** Whether a click adds a point at the end, and the last point there is. */
  adding: boolean;
  last: MapPoint | null;
  /** Select a path and one of its points, or neither. */
  onSelect: (id: string | null, point: number | null) => void;
  /** Add a point at the end, or start a path. */
  onAdd: (at: MapPoint) => void;
  /** Where a click would add a point now, or null for nowhere. */
  onHang: (at: MapPoint | null) => void;
  /** Take the last point back. */
  onTakeBack: () => void;
  onFinish: () => void;
  /** Put a point in the line of the selected path. */
  onInsert: (at: MapPoint) => void;
  /** What a drag in progress does, or null once it is over. */
  onDrag: (drag: PathDrag | null) => void;
  /** What a drag that is over did. */
  onDrop: (drag: PathDrag) => void;
  /** Move the selected path or point by this many elmos. */
  onMove: (by: MapPoint) => void;
  onDelete: () => void;
  /** Stop adding, or drop the selection. Answers whether there was either. */
  onEscape: () => boolean;
}

export function usePathEditing(opts: PathEditing): void {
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
      /** What a click is worked out from, so that a hand that is not steady does not move
       *  it. */
      down: PointerEvent;
      /** What it is on, or null for the ground, where a drag turns the view. */
      on: { id: string; part: PathPart; from: MapPoint } | null;
      travelled: boolean;
      /** The ground as it was then. A path moves the ground under the pointer. */
      ground: Heights;
    } | null = null;
    let drag: PathDrag | null = null;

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

    const screenOf = (p: MapPoint): ScreenPoint | null => {
      const { worldWidth: w, worldHeight: h, heights } = latest.current;
      if (!heights) return null;
      const rect = dom.getBoundingClientRect();
      const { x, z } = worldToScene(p, w, h, handle.scale);
      const y = heightOn(heights.words, heights, p) + LIFT_ELMOS;
      const at = new THREE.Vector3(x, y * handle.scale, z).project(
        handle.camera,
      );
      if (at.z > 1) return null;
      return {
        x: rect.left + ((at.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - at.y) / 2) * rect.height,
      };
    };

    /** Which of these points the pointer is on or near, or null. */
    const pointAt = (
      event: PointerEvent,
      points: readonly MapPoint[],
    ): number | null => {
      const here = { x: event.clientX, y: event.clientY };
      const near = nearestWithin(points.map(screenOf), here, PICK_RADIUS_PX);
      if (near !== null) return near;
      // Close up its disc is larger than that.
      const at = groundUnder(event, pointerOnGround);
      const flat = ({ x, z }: MapPoint) => ({ x, y: z });
      return at && nearestWithin(points.map(flat), flat(at), END_ELMOS);
    };

    /** What is under the pointer: a point or the line of the selected path first, then the
     *  top path there, and then one with a point near it. */
    const partAt = (event: PointerEvent) => {
      const { paths, selected } = latest.current;
      const here = { x: event.clientX, y: event.clientY };
      const own = paths.find(({ id }) => id === selected);
      if (own) {
        const n = pointAt(event, own.points);
        if (n !== null) return { id: own.id, part: n };
        const { pieces } = pathPieces(own);
        const line = pieces.slice(0, 1).map(({ from }) => screenOf(from));
        for (const { to } of pieces) {
          line.push(screenOf(to));
          const [a, b] = line.slice(-2);
          if (a && b && toSegment(here, a, b) <= PICK_RADIUS_PX)
            return { id: own.id, part: "line" as const };
        }
      }
      const at = groundUnder(event, pointerOnGround);
      const under =
        (at && landformAt(paths, at)) ??
        paths.findLast((path) => pointAt(event, path.points) !== null);
      return under ? { id: under.id, part: "middle" as const } : null;
    };

    /** Whether the pointer is on the point that was added last. */
    const isOnLast = (event: PointerEvent) => {
      const { last } = latest.current;
      return last !== null && pointAt(event, [last]) !== null;
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented || press) return;
      const { heights, adding } = latest.current;
      if (!heights) return;
      const part = adding ? null : partAt(event);
      const from = part && groundUnder(event, pointerOnGroundOrEdge);
      press = {
        pointer: event.pointerId,
        at: { x: event.clientX, y: event.clientY },
        down: event,
        on: part && from && { ...part, from },
        ...{ travelled: false, ground: heights },
      };
      if (!press.on) return;
      // The camera orbits on this button, so it stands down for the gesture.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      const { id, part: on } = press.on;
      latest.current.onSelect(id, typeof on === "number" ? on : null);
    };

    /** Runs after every capture listener has seen the press. One of them having taken
     *  it, as the start positions' drag does, means it was not for the tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (event.defaultPrevented) press = null;
      // The camera has seen the press, and waits until this is no click.
      else if (press) handle.controls.enabled = false;
    };

    const onMove = (event: PointerEvent) => {
      if (!press) {
        // The camera is being panned with another button.
        if (event.buttons !== 0) return;
        if (latest.current.adding) {
          dom.style.cursor = "crosshair";
          const at = isOnLast(event)
            ? null
            : groundUnder(event, pointerOnGroundOrEdge);
          latest.current.onHang(at);
        } else dom.style.cursor = partAt(event) ? "grab" : "crosshair";
        return;
      }
      const { on } = press;
      if (!isClick(press.at, { x: event.clientX, y: event.clientY })) {
        press.travelled = true;
        if (!on) handle.controls.enabled = true;
      }
      const { travelled } = press;
      if (!travelled || !on) return;
      dom.style.cursor = "grabbing";
      const to = groundUnder(event, pointerOnGroundOrEdge);
      if (!to) return;
      const by = { x: to.x - on.from.x, z: to.z - on.from.z };
      const point = typeof on.part === "number" ? on.part : null;
      drag = { id: on.id, point, by };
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

    const click = (event: PointerEvent, part: PathPart | null) => {
      const now = latest.current;
      if (part !== null) {
        const at = part === "line" && groundUnder(event, pointerOnGroundOrEdge);
        if (at) now.onInsert(at);
        return;
      }
      if (now.adding && isOnLast(event)) return now.onFinish();
      if (!now.adding && now.selected !== null) return now.onSelect(null, null);
      const cast = now.adding ? pointerOnGroundOrEdge : pointerOnGround;
      const at = groundUnder(event, cast);
      if (at) now.onAdd(at);
    };

    const onUp = (event: PointerEvent) => {
      if (!press || event.button !== 0) return;
      const { on, travelled, down } = press;
      release();
      if (drag) {
        const done = drag;
        drag = null;
        dom.style.cursor = "grab";
        latest.current.onDrag(null);
        latest.current.onDrop(done);
      } else if (!travelled) click(down, on ? on.part : null);
    };

    const stop = () => {
      release();
      if (!drag) return;
      drag = null;
      dom.style.cursor = "";
      latest.current.onDrag(null);
    };

    const onLeave = () => {
      if (!press && latest.current.adding) latest.current.onHang(null);
    };

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (press?.on) {
          stop();
          return true;
        }
        // Letting go of the button is no click any more.
        release();
        return latest.current.onEscape();
      });
      if (press || keyTaken(event.target)) return;
      if (event.ctrlKey || event.metaKey) return;
      const now = latest.current;
      const deletes = event.key === "Delete" || event.key === "Backspace";
      if (now.adding) {
        if (event.key === "Enter") now.onFinish();
        else if (deletes) now.onTakeBack();
        else return;
        // A button with focus, such as Add points, must not be pressed by Enter too.
        event.preventDefault();
        return;
      }
      if (now.selected === null) return;
      const step = nudgeFor(event.key, NUDGE);
      if (step) asPress(event, () => now.onMove(step));
      // The path is selected once a point is gone, and a key held down would take it too.
      else if (deletes && !event.repeat) now.onDelete();
      else return;
      event.preventDefault();
    };

    dom.style.cursor = "crosshair";
    // Capture, so a press is seen before the camera takes it, and Escape before the
    // page does.
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", stop);
    dom.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", stop);
      dom.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, { capture: true });
      stop();
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, active]);
}
