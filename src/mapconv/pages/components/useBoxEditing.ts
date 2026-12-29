/**
 * Drawing, picking, dragging and removing start boxes on the Compile page's 3D
 * preview, while the Start boxes tool is on (issue #6078).
 *
 * A press is matched to a corner or a start point by where each stands on
 * screen, then to an edge. A drag on a corner or a start point moves it, and the
 * move goes to the page once, when the pointer is let go. A click on an edge
 * adds a corner there. A drag on anything else draws a rectangle. While a shape
 * is being drawn each click adds a corner, a click on the first closes it, and a
 * drag turns the view once a corner is down. Enter closes the shape. The arrow
 * keys move what is selected, and Delete or Backspace removes it or the last
 * corner drawn, unless a field has focus. Escape stops a drag, then what is being
 * added, or drops the selection.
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
  type BoxSelection,
  type CornerRef,
  insideBox,
  MIN_CORNERS,
  type PointRef,
  rectangle,
} from "../../boxEdits";
import { nearestWithin, type ScreenPoint } from "../../featureEdits";
import type { MapPoint, StartBox } from "../../mapDoc";
import { NUDGE, nudgeFor } from "../../metalEdits";
import { alongEdge, LIFT_ELMOS } from "./boxLayer";
import { pointerOnGroundOrEdge } from "./groundCast";
import { asPress, keyTaken, onEscape } from "./toolKeys";

/** How near, in pixels, a press has to be to pick something. */
const PICK_RADIUS_PX = 14;

export type BoxHandle =
  | ({ kind: "corner" } & CornerRef)
  | ({ kind: "point" } & PointRef);

export interface BoxEditing {
  handle: MapScene3D | null;
  /** Whether the Start boxes tool is on. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  boxes: StartBox[];
  selected: BoxSelection;
  /** Whether clicks add corners to a new shape, and the corners so far. */
  drawing: boolean;
  draft: MapPoint[];
  /** Whether a click adds a start point to the selected box. */
  addingPoint: boolean;
  onSelect: (selected: BoxSelection) => void;
  onDraftCorner: (at: MapPoint) => void;
  onDraftUndo: () => void;
  /** Close the shape being drawn. */
  onClose: () => void;
  onRectangle: (corners: MapPoint[]) => void;
  /** Add a corner on the edge after `ref.corner`. */
  onInsert: (ref: CornerRef, at: MapPoint) => void;
  onMove: (handle: BoxHandle, to: MapPoint) => void;
  /** Move what is selected by this many elmos, which are as many as for a metal spot. */
  onNudge: (by: MapPoint) => void;
  onAddPoint: (at: MapPoint) => void;
  onDelete: () => void;
  /** Stop adding a box or start points, or drop the selection. Answers whether there was
   *  either. */
  onEscape: () => boolean;
  /** Draw a drag in progress, or what it is once over with null. */
  onPreview: (
    drag:
      | { handle: BoxHandle; to: MapPoint }
      | { rectangle: MapPoint[] }
      | null,
  ) => void;
}

/** The distance from `p` to the line segment from `a` to `b`. */
export function toSegment(
  p: ScreenPoint,
  a: ScreenPoint,
  b: ScreenPoint,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length
    ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length))
    : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The point of the edge from `a` to `b` nearest `p`. */
function onEdge(p: MapPoint, a: MapPoint, b: MapPoint): MapPoint {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = dx * dx + dz * dz;
  const t = length
    ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / length))
    : 0;
  return { x: a.x + t * dx, z: a.z + t * dz };
}

export function useBoxEditing(opts: BoxEditing): void {
  const { handle, active } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new
  // listeners and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: {
      pointer: number;
      at: ScreenPoint;
      down: PointerEvent;
      /** What a drag from here does. Null turns the view. */
      drag:
        | { kind: "move"; handle: BoxHandle; to: MapPoint | null }
        | { kind: "rectangle"; from: MapPoint; to: MapPoint | null }
        | null;
      travelled: boolean;
    } | null = null;

    const screenOf = (p: MapPoint): ScreenPoint | null => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      const rect = dom.getBoundingClientRect();
      const scene = worldToScene(p, w, h, handle.scale);
      const at = new THREE.Vector3(
        scene.x,
        ((groundAt?.(p) ?? 0) + LIFT_ELMOS) * handle.scale,
        scene.z,
      ).project(handle.camera);
      if (at.z > 1) return null;
      return {
        x: rect.left + ((at.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - at.y) / 2) * rect.height,
      };
    };

    /** The corner or start point under the pointer. Start points come first,
     *  as they are drawn on top. */
    const handleAt = (here: ScreenPoint): BoxHandle | null => {
      const points: BoxHandle[] = [];
      const corners: BoxHandle[] = [];
      const pointPlaces: (ScreenPoint | null)[] = [];
      const cornerPlaces: (ScreenPoint | null)[] = [];
      latest.current.boxes.forEach((b, box) => {
        b.startPoints.forEach((p, point) => {
          points.push({ kind: "point", box, point });
          pointPlaces.push(screenOf(p));
        });
        b.boxes.forEach((s, shape) => {
          s.forEach((c, corner) => {
            corners.push({ kind: "corner", box, shape, corner });
            cornerPlaces.push(screenOf(c));
          });
        });
      });
      const point = nearestWithin(pointPlaces, here, PICK_RADIUS_PX);
      if (point !== null) return points[point];
      const corner = nearestWithin(cornerPlaces, here, PICK_RADIUS_PX);
      return corner === null ? null : corners[corner];
    };

    /** The edge under the pointer, named by the corner it starts at. */
    const edgeAt = (here: ScreenPoint): CornerRef | null => {
      let best: CornerRef | null = null;
      let bestDistance = PICK_RADIUS_PX;
      latest.current.boxes.forEach((b, box) => {
        b.boxes.forEach((s, shape) => {
          s.forEach((from, corner) => {
            const to = s[(corner + 1) % s.length];
            const path = [...alongEdge(from, to), to].map(screenOf);
            for (let i = 1; i < path.length; i++) {
              const a = path[i - 1];
              const c = path[i];
              if (!a || !c) continue;
              const d = toSegment(here, a, c);
              if (d <= bestDistance) {
                best = { box, shape, corner };
                bestDistance = d;
              }
            }
          });
        });
      });
      return best;
    };

    const groundPoint = (event: PointerEvent): MapPoint | null => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      // Boxes often run to the edge of the map, so past it means the edge.
      const on = pointerOnGroundOrEdge(
        event,
        handle,
        raycaster,
        w,
        h,
        groundAt,
      );
      return on && { x: Math.round(on.x), z: Math.round(on.z) };
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const here = { x: event.clientX, y: event.clientY };
      const { drawing, draft, addingPoint } = latest.current;
      press = {
        pointer: event.pointerId,
        at: here,
        down: event,
        drag: null,
        travelled: false,
      };
      // With corners down, a drag turns the view and a click adds another.
      if (drawing && draft.length > 0) return;
      const under = drawing ? null : handleAt(here);
      if (under) {
        press.drag = { kind: "move", handle: under, to: null };
        latest.current.onSelect(under);
        dom.style.cursor = "grabbing";
        event.preventDefault();
      } else {
        if (addingPoint || (!drawing && edgeAt(here))) return;
        const from = groundPoint(event);
        if (!from) return;
        press.drag = { kind: "rectangle", from, to: null };
      }
      // The camera orbits on this button, so it stands down for the drag.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
    };

    /** Runs after every capture listener has seen the press. One of them having
     *  taken it, as the start positions' drag does, means it was not for the
     *  tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (!event.defaultPrevented) {
        // The camera has seen the press, and waits until this is no click.
        if (press) handle.controls.enabled = false;
        return;
      }
      if (press?.drag?.kind === "move") return;
      press = null;
      handle.controls.enabled = true;
    };

    const onMove = (event: PointerEvent) => {
      const here = { x: event.clientX, y: event.clientY };
      if (!press) {
        dom.style.cursor =
          !latest.current.drawing && handleAt(here) ? "grab" : "crosshair";
        return;
      }
      const { drag } = press;
      if (!isClick(press.at, here)) {
        press.travelled = true;
        if (!drag) handle.controls.enabled = true;
      }
      if (!press.travelled || !drag) return;
      const to = groundPoint(event);
      if (!to) return;
      drag.to = to;
      if (drag.kind === "move") {
        latest.current.onPreview({ handle: drag.handle, to });
      } else {
        latest.current.onPreview({
          rectangle: rectangle(drag.from, to) ?? [],
        });
      }
    };

    const release = (pointer: number) => {
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
    };

    const click = (event: PointerEvent, here: ScreenPoint) => {
      const now = latest.current;
      const at = groundPoint(event);
      if (!at) return;
      if (now.drawing) {
        const first = now.draft[0] ? screenOf(now.draft[0]) : null;
        if (first && nearestWithin([first], here, PICK_RADIUS_PX) === 0) {
          if (now.draft.length >= MIN_CORNERS) now.onClose();
          return;
        }
        now.onDraftCorner(at);
        return;
      }
      if (now.addingPoint) {
        now.onAddPoint(at);
        return;
      }
      const edge = edgeAt(here);
      if (edge) {
        const shape = now.boxes[edge.box].boxes[edge.shape];
        const to = shape[(edge.corner + 1) % shape.length];
        now.onInsert(edge, onEdge(at, shape[edge.corner], to));
        return;
      }
      const box = now.boxes.findIndex((b) => insideBox(b, at));
      now.onSelect(box < 0 ? null : { kind: "box", box });
    };

    const onUp = (event: PointerEvent) => {
      const begun = press;
      press = null;
      if (!begun) return;
      release(event.pointerId);
      const { drag, travelled, at, down } = begun;
      if (drag?.kind === "move") {
        dom.style.cursor = "grab";
        latest.current.onPreview(null);
        if (travelled && drag.to) latest.current.onMove(drag.handle, drag.to);
        return;
      }
      if (travelled) {
        if (!drag) return;
        latest.current.onPreview(null);
        const corners = drag.to ? rectangle(drag.from, drag.to) : null;
        if (corners) latest.current.onRectangle(corners);
        return;
      }
      if (event.button === 0) click(down, at);
    };

    const stop = () => {
      if (!press) return;
      const { pointer } = press;
      press = null;
      release(pointer);
      dom.style.cursor = "crosshair";
      latest.current.onPreview(null);
    };

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (!press?.drag) {
          // Letting go of the button is no click any more.
          press = null;
          handle.controls.enabled = true;
          return latest.current.onEscape();
        }
        stop();
        return true;
      });
      if (press?.drag || keyTaken(event.target)) return;
      if (event.ctrlKey || event.metaKey) return;
      const { drawing, draft, addingPoint, selected } = latest.current;
      if (event.key === "Enter") {
        if (!drawing || draft.length === 0) return;
        // A button with focus, such as Add box, must not be pressed by it too.
        event.preventDefault();
        if (draft.length >= MIN_CORNERS) latest.current.onClose();
        return;
      }
      const deletes = event.key === "Delete" || event.key === "Backspace";
      if (drawing) {
        if (!deletes || draft.length === 0) return;
        event.preventDefault();
        latest.current.onDraftUndo();
        return;
      }
      if (addingPoint || !selected) return;
      const step = nudgeFor(event.key, NUDGE);
      if (step) asPress(event, () => latest.current.onNudge(step));
      // The box is selected once a corner is gone, and a key held down would take it too.
      else if (deletes && !event.repeat) latest.current.onDelete();
      else return;
      event.preventDefault();
    };

    dom.style.cursor = "crosshair";
    // Capture, so a press on a corner is seen before the camera takes it, and Escape
    // before the page does.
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
  }, [handle, active]);
}
