/**
 * Turning a mirror line on the Compile page's 3D view by one of its ends (issue #7372), as
 * `useStartPositionDrag` moves a start position.
 *
 * The line follows the pointer by whole degrees, and the document gets the last of them when
 * the pointer is let go, so a drag is one step for undo. Escape puts the line back.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick, type PointerPos, pointerNdc } from "@/placement/pointer";
import { STARTS_ROOT_NAME } from "@/scenario/pages/components/startsLayer";
import { isLine, type Line, lineOf, type Symmetry } from "../../symmetry";
import { discUnder, onScreen, pointerOnLevel } from "./groundCast";
import type { LineHandle, SymmetryLayer } from "./symmetryLayer";
import { onEscape } from "./toolKeys";
import type { StartPos } from "./useStartPositionMarkers";

/** A handle can be caught this near to its middle, in pixels, however small it is drawn. That
 *  makes it 24 pixels across, the least that WCAG 2.2 has for a target. */
const REACH_PX = 12;

export function useLineDrag(opts: {
  handle: MapScene3D | null;
  layer: SymmetryLayer | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  symmetry: Symmetry;
  onTurn?: (line: Line) => void;
}): void {
  const { handle, layer } = opts;
  // Read when a gesture happens, so a new callback does not mean new listeners.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!handle || !layer) return;
    const dom = handle.renderer.domElement;
    const page = dom.ownerDocument;
    const raycaster = new THREE.Raycaster();
    let drag: {
      pointer: number;
      /** The line as the document has it. */
      from: Line;
      at: PointerPos;
      /** From the pointer to the middle of the handle on the screen, in pixels. */
      reach: PointerPos;
      /** How high the handle was, in elmos, which is where the pointer is followed. */
      height: number;
      /** Null until the pointer has gone further than a click does. */
      to: Line | null;
    } | null = null;
    let isOver = false;

    const heightAt = (at: StartPos) => latest.current.groundAt?.(at) ?? 0;
    const middleOf = ({ at }: LineHandle) => {
      const { worldWidth: w, worldHeight: h } = latest.current;
      return onScreen(at, heightAt(at), handle, w, h);
    };

    /** Whether the pointer is over the marker of a start position, which has the press. */
    const overStart = (event: PointerEvent) => {
      const starts = handle.scene.getObjectByName(STARTS_ROOT_NAME);
      if (!starts) return false;
      const rect = dom.getBoundingClientRect();
      const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
      return raycaster.intersectObjects(starts.children, true).length > 0;
    };

    const handleAt = (event: PointerEvent): LineHandle | null => {
      const handles = layer.handles();
      if (handles.length === 0 || overStart(event)) return null;
      const discs = handles.map(({ object }) => object);
      const over = discUnder(event, handle, raycaster, discs);
      if (over !== null) return handles[over];
      const isNear = (one: LineHandle) => {
        const { x, y } = middleOf(one) ?? { x: Number.NaN, y: Number.NaN };
        return Math.hypot(x - event.clientX, y - event.clientY) <= REACH_PX;
      };
      return handles.find(isNear) ?? null;
    };

    const release = () => {
      if (!drag) return;
      const { pointer } = drag;
      drag = null;
      isOver = false;
      dom.style.cursor = "";
      handle.controls.enabled = true;
      if (dom.hasPointerCapture(pointer)) dom.releasePointerCapture(pointer);
    };

    const putBack = () => {
      const isTurned = drag?.to;
      release();
      if (isTurned) layer.draw(latest.current.symmetry, true);
    };

    /** Whether the drag may go on. Another symmetry, from an undo or another map, ends it,
     *  and so does a tool that is taken up. */
    const stillHeld = () => {
      const { symmetry, onTurn } = latest.current;
      if (drag?.from === symmetry && onTurn) return true;
      release();
      return false;
    };

    const onDown = (event: PointerEvent) => {
      const { symmetry } = latest.current;
      if (event.button !== 0 || event.defaultPrevented || drag) return;
      const caught = handleAt(event);
      if (!caught || !isLine(symmetry)) return;
      // The camera moves on this button, so it stands down for the drag.
      handle.controls.enabled = false;
      dom.setPointerCapture(event.pointerId);
      dom.style.cursor = "grabbing";
      const at = { x: event.clientX, y: event.clientY };
      const middle = middleOf(caught) ?? at;
      drag = {
        pointer: event.pointerId,
        from: symmetry,
        at,
        reach: { x: middle.x - at.x, y: middle.y - at.y },
        height: heightAt(caught.at),
        to: null,
      };
      event.preventDefault();
    };

    const onMove = (event: PointerEvent) => {
      if (!drag) {
        const was = isOver;
        isOver = event.target === dom && handleAt(event) !== null;
        if (isOver) dom.style.cursor = "grab";
        else if (was && dom.style.cursor === "grab" && !overStart(event))
          dom.style.cursor = "";
        return;
      }
      if (event.pointerId !== drag.pointer || !stillHeld()) return;
      dom.style.cursor = "grabbing";
      const here = { x: event.clientX, y: event.clientY };
      if (!drag.to && isClick(drag.at, here)) return;
      const { reach, height } = drag;
      const { worldWidth: w, worldHeight: h } = latest.current;
      const end = { clientX: here.x + reach.x, clientY: here.y + reach.y };
      const to = pointerOnLevel(end, handle, raycaster, w, h, height);
      if (!to) return;
      const [u, v] = [to.x - w / 2, to.z - h / 2];
      if (u === 0 && v === 0) return;
      const line = lineOf(Math.round((Math.atan2(u, -v) * 180) / Math.PI));
      if (line === drag.to) return;
      drag.to = line;
      layer.draw(line, true);
    };

    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== drag?.pointer || !stillHeld()) return;
      const { from, to } = drag;
      release();
      if (to && to !== from) latest.current.onTurn?.(to);
    };

    /** The system took the pointer, so the line goes back. */
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === drag?.pointer && stillHeld()) putBack();
    };

    const onKey = (event: KeyboardEvent) => {
      if (!drag) return;
      onEscape(event, () => {
        if (stillHeld()) putBack();
        return true;
      });
    };

    // Capture, so a press on a handle is seen before the camera takes it, and Escape before
    // the page does.
    dom.addEventListener("pointerdown", onDown, { capture: true });
    // On the page, so that they come after those of the start markers, which set the cursor.
    page.addEventListener("pointermove", onMove);
    page.addEventListener("pointerup", onUp);
    page.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      page.removeEventListener("pointermove", onMove);
      page.removeEventListener("pointerup", onUp);
      page.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, { capture: true });
      release();
    };
  }, [handle, layer]);
}
