/**
 * The gestures of the Rooms tool on the Compile page's 3D view (issue #7502): a drag that draws, a
 * drag of a room, a side, a corner or a door, clicks that put down corners and doors, and the keys.
 *
 * What a gesture means is the caller's business. This only says where it was. It stands down when
 * a start position's marker has taken the press.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import { type ScreenPoint, turnFor } from "../../featureEdits";
import type { FloorItem } from "../../floorEdits";
import type { MapPoint } from "../../mapDoc";
import { nudgeFor } from "../../metalEdits";
import { LIFT_ELMOS } from "./boxLayer";
import { onScreen, pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import { asPress, keyTaken, onEscape } from "./toolKeys";
import { toSegment } from "./useBoxEditing";

/** What a press can take hold of. */
export type RoomPart =
  | { kind: "shape"; shape: string }
  | { kind: "side"; shape: string; from: string; on?: string }
  | { kind: "corner"; shape: string; corner: string }
  | { kind: "door"; shape: string; door: string }
  | { kind: "item"; shape: string; item: FloorItem }
  | { kind: "zoneCorner"; shape: string; item: FloorItem; at: number };

export type RoomDrag = {
  /** Shift is down, and nothing on a floor goes to the grid or to a wall. */
  free: boolean;
} & (
  | { kind: "draw"; from: MapPoint; to: MapPoint }
  | { kind: "part"; part: RoomPart; by: MapPoint; to: MapPoint; copy: boolean }
);

/** How far the pointer is on the screen from a place or a line, in pixels. */
export interface Pixels {
  to: (place: MapPoint) => number;
  toLine: (from: MapPoint, to: MapPoint) => number;
}

/** Where the pointer is. */
export interface Pointed {
  /** Its place on the ground, or the nearest one on the edge for a pointer beside the map. Null
   *  in the sky. */
  at: MapPoint | null;
  isOn: boolean;
  /** Shift is down. */
  free: boolean;
  pixels: Pixels;
}

export interface RoomEditing {
  handle: MapScene3D | null;
  /** Whether the Rooms tool is on. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** Whether a drag on the ground draws. If not, it turns the view. */
  draws: boolean;
  /** Whether a click puts something down, for the shape of the pointer. */
  placing: boolean;
  /** Corners are down, for the keys that finish them and take the last one back. */
  drafting: boolean;
  /** Whether something is selected that the keys can change. */
  hasSelection: boolean;
  /** Whether a click here selects something that no drag moves. */
  isOver: (pointed: Pointed) => boolean;
  /** What a drag from here would move, or null. */
  partAt: (pointed: Pointed) => RoomPart | null;
  /** The pointer has moved with no button down. Null once it has left. */
  onHover: (pointed: Pointed | null) => void;
  onPress: (part: RoomPart) => void;
  onDrag: (drag: RoomDrag | null) => void;
  onDrop: (drag: RoomDrag) => void;
  /** `part` is what the press took hold of. */
  onClick: (pointed: Pointed, part: RoomPart | null) => void;
  onFinish: () => void;
  onDraftUndo: () => void;
  /** How far an arrow key moves the selection, in elmos. */
  nudge: number;
  onNudge: (by: MapPoint) => void;
  /** Turn the selection by some degrees. Null where nothing is selected that turns. */
  onTurn: ((degrees: number) => void) | null;
  onDelete: () => void;
  /** Answers whether there was anything to put down. */
  onEscape: () => boolean;
}

export function useRoomEditing(opts: RoomEditing): void {
  const { handle, active } = opts;
  // Read when a gesture happens, so a new callback does not mean new listeners.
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
      from: MapPoint | null;
      /** What a drag from here moves, or null for one that draws or turns the view. */
      part: RoomPart | null;
      draws: boolean;
      travelled: boolean;
      drag: RoomDrag | null;
    } | null = null;

    const groundUnder = (
      event: PointerEvent,
      cast: typeof pointerOnGround = pointerOnGroundOrEdge,
    ) => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      return cast(event, handle, raycaster, w, h, groundAt);
    };
    const screenOf = (p: MapPoint) => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      const height = (groundAt?.(p) ?? 0) + LIFT_ELMOS;
      return onScreen(p, height, handle, w, h);
    };
    const pointed = (event: PointerEvent): Pointed => {
      const here = { x: event.clientX, y: event.clientY };
      const on = groundUnder(event, pointerOnGround);
      return {
        at: on ?? groundUnder(event),
        isOn: on !== null,
        free: event.shiftKey,
        pixels: {
          to: (place) => {
            const on = screenOf(place);
            return on
              ? Math.hypot(on.x - here.x, on.y - here.y)
              : Number.POSITIVE_INFINITY;
          },
          toLine: (from, to) => {
            const [a, b] = [screenOf(from), screenOf(to)];
            return a && b ? toSegment(here, a, b) : Number.POSITIVE_INFINITY;
          },
        },
      };
    };
    const restingCursor = (part: RoomPart | null) => {
      if (part) return "grab";
      return latest.current.placing ? "crosshair" : "";
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented || press) return;
      const { draws, partAt } = latest.current;
      const under = pointed(event);
      const part = partAt(under);
      press = {
        pointer: event.pointerId,
        at: { x: event.clientX, y: event.clientY },
        ...{ down: event, from: under.at, part },
        // A drag from the sky is not for the map.
        draws: draws && !part && under.at !== null,
        ...{ travelled: false, drag: null },
      };
      if (part) {
        latest.current.onPress(part);
        dom.style.cursor = "grabbing";
      }
      if (!part && !press.draws) return;
      // The camera orbits on this button, so it stands down for the drag.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
    };

    /** Runs after every capture listener has seen the press. One of them having taken it, as the
     *  start positions' drag does, means it was not for the tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (event.defaultPrevented) {
        press = null;
        handle.controls.enabled = true;
        return;
      }
      // The camera has seen the press, and waits until this is no click.
      if (press) handle.controls.enabled = false;
    };

    const onMove = (event: PointerEvent) => {
      if (!press) {
        // The camera is being panned with another button.
        if (event.buttons !== 0) return;
        const under = pointed(event);
        const part = latest.current.partAt(under);
        dom.style.cursor =
          !part && latest.current.isOver(under)
            ? "pointer"
            : restingCursor(part);
        latest.current.onHover(under);
        return;
      }
      if (!press.travelled) {
        if (isClick(press.at, { x: event.clientX, y: event.clientY })) return;
        press.travelled = true;
        if (!press.part && !press.draws) {
          handle.controls.enabled = true;
          latest.current.onHover(null);
        }
      }
      const { part, from, draws } = press;
      if (!from || (!part && !draws)) return;
      const to = groundUnder(event);
      if (!to) return;
      const by = { x: to.x - from.x, z: to.z - from.z };
      const free = event.shiftKey;
      press.drag = part
        ? { kind: "part", part, by, to, copy: event.altKey, free }
        : { kind: "draw", from, to, free };
      latest.current.onDrag(press.drag);
    };

    /** Ends the press, and gives the camera and the pointer back. */
    const release = () => {
      if (!press) return null;
      const ended = press;
      press = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(ended.pointer))
        dom.releasePointerCapture(ended.pointer);
      return ended;
    };

    const onUp = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const ended = release();
      if (!ended) return;
      dom.style.cursor = restingCursor(ended.part);
      if (!ended.travelled)
        latest.current.onClick(pointed(ended.down), ended.part);
      else if (ended.drag) {
        latest.current.onDrag(null);
        latest.current.onDrop(ended.drag);
      }
    };

    const stop = () => {
      const ended = release();
      if (!ended) return;
      dom.style.cursor = restingCursor(null);
      if (ended.drag) latest.current.onDrag(null);
    };

    const onLeave = () => {
      if (!press) latest.current.onHover(null);
    };

    const onKey = (event: KeyboardEvent) => {
      onEscape(event, () => {
        if (press?.drag) {
          stop();
          return true;
        }
        stop();
        return latest.current.onEscape();
      });
      if (press?.drag || keyTaken(event.target)) return;
      if (event.ctrlKey || event.metaKey) return;
      const now = latest.current;
      const deletes = event.key === "Delete" || event.key === "Backspace";
      if (now.drafting) {
        // A button with focus, such as Hall, must not be pressed by it too.
        if (event.key === "Enter") now.onFinish();
        else if (deletes) now.onDraftUndo();
        else return;
        event.preventDefault();
        return;
      }
      if (!now.hasSelection) return;
      const step = nudgeFor(event.key, now.nudge);
      const turn = now.onTurn && turnFor(event.key);
      if (turn) asPress(event, () => latest.current.onTurn?.(turn));
      else if (step) asPress(event, () => latest.current.onNudge(step));
      // A room is selected once its corner is gone, and a key held down would take it too.
      else if (deletes && !event.repeat) now.onDelete();
      else return;
      event.preventDefault();
    };

    dom.style.cursor = restingCursor(null);
    // Capture, so a press is seen before the camera takes it, and Escape before the page does.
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
