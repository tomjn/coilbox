/**
 * Dragging the start positions on the Compile page's 3D preview.
 *
 * `useStartPositionMarkers` draws them. A press on a marker takes the pointer
 * from the camera, the marker moves with the pointer, and the new position goes to
 * the form when the pointer is let go. One write per drag, so the form's history is
 * the drop and not every step on the way. A click moves nothing.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import {
  clampToMap,
  isClick,
  type PointerPos,
  pointerNdc,
} from "@/placement/pointer";
import { worldToScene } from "@/placement/scene";
import { pointerOnGroundOrEdge } from "./groundCast";
import {
  type StartPos,
  useStartPositionMarkers,
} from "./useStartPositionMarkers";

/** How high a dragged marker floats, in elmos, as the starts layer draws it. */
const LIFT_ELMOS = 6;

export function useStartPositionDrag(opts: {
  handle: MapScene3D | null;
  /** One slot per team. Null is a row without both coordinates, not drawn. */
  starts: (StartPos | null)[];
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  onMove: (team: number, pos: StartPos) => void;
  /** False while a tool wants presses on a marker for itself. */
  draggable?: boolean;
}): void {
  const { handle } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new
  // listeners and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;
  const { layer, drawnTeams } = useStartPositionMarkers(opts);

  useEffect(() => {
    if (!handle || !layer) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let drag: {
      team: number;
      pointer: number;
      /** The list the start was taken from. */
      starts: (StartPos | null)[];
      /** Where the start is, and where the pointer went down. */
      from: StartPos;
      at: PointerPos;
      /** From the pointer to where the start is on the screen, in pixels. A marker
       *  stands above its start, so the ground under the pointer is not the start. */
      reach: PointerPos;
      /** From the ground seen there to the start, which a hill can hide. */
      behind: StartPos;
      /** Null until the pointer has gone further than a click does. */
      to: StartPos | null;
    } | null = null;

    const aim = (event: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
    };

    /** The team whose marker is under the pointer. */
    const teamAt = (event: PointerEvent): number | null => {
      aim(event);
      const hit = raycaster.intersectObjects(layer.root.children, true)[0];
      if (!hit) return null;
      let marker: THREE.Object3D | null = hit.object;
      while (marker && marker.parent !== layer.root) marker = marker.parent;
      if (!marker) return null;
      return drawnTeams.current[layer.root.children.indexOf(marker)] ?? null;
    };

    const groundUnder = (at: PointerPos): StartPos | null => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      const event = { clientX: at.x, clientY: at.y };
      return pointerOnGroundOrEdge(event, handle, raycaster, w, h, groundAt);
    };

    /** A position in the scene, this many elmos over the ground. */
    const inScene = (pos: StartPos, lift: number): THREE.Vector3 => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      const { x, z } = worldToScene(pos, w, h, handle.scale);
      return new THREE.Vector3(
        x,
        ((groundAt?.(pos) ?? 0) + lift) * handle.scale,
        z,
      );
    };

    /** Where the ground at a position is on the screen. Null behind the camera. */
    const onScreen = (pos: StartPos): PointerPos | null => {
      const rect = dom.getBoundingClientRect();
      const at = inScene(pos, 0).project(handle.camera);
      if (at.z > 1) return null;
      return {
        x: rect.left + ((at.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - at.y) / 2) * rect.height,
      };
    };

    /** Stand a team's marker at a position. The markers are drawn anew when the
     *  ground is read, so it is looked up each time. */
    const putMarker = (team: number, pos: StartPos) => {
      const marker = layer.root.children[drawnTeams.current.indexOf(team)];
      if (!marker) return;
      marker.position.copy(inScene(pos, LIFT_ELMOS));
      handle.render();
    };

    const release = () => {
      if (!drag) return;
      const { pointer } = drag;
      drag = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture(pointer)) dom.releasePointerCapture(pointer);
    };

    /** Whether the drag may go on. Other starts, from an undo or another map, end
     *  it, so that it does not write an old position over them. */
    const stillHeld = () => {
      if (drag?.starts === latest.current.starts) return true;
      release();
      dom.style.cursor = "";
      return false;
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || latest.current.draggable === false) return;
      const team = teamAt(event);
      if (team === null) return;
      const { starts } = latest.current;
      const from = starts[team];
      if (!from) return;
      // The camera orbits on this button, so it stands down for the drag.
      handle.controls.enabled = false;
      dom.setPointerCapture(event.pointerId);
      dom.style.cursor = "grabbing";
      const at = { x: event.clientX, y: event.clientY };
      const foot = onScreen(from) ?? at;
      const seen = groundUnder(foot) ?? from;
      drag = {
        team,
        pointer: event.pointerId,
        starts,
        from,
        at,
        reach: { x: foot.x - at.x, y: foot.y - at.y },
        behind: { x: from.x - seen.x, z: from.z - seen.z },
        to: null,
      };
      event.preventDefault();
    };

    const onMove = (event: PointerEvent) => {
      if (!drag) {
        if (latest.current.draggable === false) return;
        dom.style.cursor = teamAt(event) === null ? "" : "grab";
        return;
      }
      if (!stillHeld()) return;
      const here = { x: event.clientX, y: event.clientY };
      if (!drag.to && isClick(drag.at, here)) return;
      const { team, reach, behind } = drag;
      const seen = groundUnder({ x: here.x + reach.x, y: here.y + reach.y });
      if (!seen) return;
      const { worldWidth: w, worldHeight: h } = latest.current;
      drag.to = clampToMap(
        { x: seen.x + behind.x, z: seen.z + behind.z },
        w,
        h,
      );
      putMarker(team, drag.to);
    };

    const onUp = () => {
      if (!drag || !stillHeld()) return;
      const { team, from, to } = drag;
      release();
      dom.style.cursor = "grab";
      if (!to) return;
      const at = { x: Math.round(to.x), z: Math.round(to.z) };
      if (at.x === Math.round(from.x) && at.z === Math.round(from.z)) {
        putMarker(team, from);
        return;
      }
      latest.current.onMove(team, at);
    };

    /** The system took the pointer, so the marker goes back. */
    const onCancel = () => {
      if (!drag || !stillHeld()) return;
      const { team, from } = drag;
      release();
      dom.style.cursor = "";
      putMarker(team, from);
    };

    // Capture, so a press on a marker is seen before the camera takes it.
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onCancel);
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onCancel);
      release();
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, layer, drawnTeams]);
}
