import { useEffect, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { boxFromCorners, type WorldBox } from "./replayBoxCount";
import { groundPoint } from "./replayMapView/groundMarks3d";
import type { DotGround } from "./replayMapView/unitDots3d";

/**
 * A box drawn on the replay's 3D ground with Shift held and a drag (#5741), as
 * on the flat map. Each corner is the ground under the pointer, in elmos, so
 * the box is the flat map's and counts the same units. `onBox` is told the box
 * as the drag draws it. A Shift click that does not move draws nothing.
 *
 * The press is taken before the camera's controls see it, so a Shift drag
 * neither orbits nor pans the camera, and picks no unit.
 */
export function useGroundBox3d(
  view: MapScene3D | null,
  ground: DotGround | null,
  onBox: (box: WorldBox) => void,
): void {
  const onBoxRef = useRef(onBox);
  onBoxRef.current = onBox;

  useEffect(() => {
    const canvas = view?.renderer?.domElement;
    const host = canvas?.parentElement;
    if (!view || !canvas || !host || !ground) return;
    const toWorld = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return groundPoint(
        view.camera,
        event.clientX - rect.left,
        event.clientY - rect.top,
        rect.width,
        rect.height,
        view.scale,
        ground,
      );
    };
    let start: { x: number; z: number } | null = null;
    let pointer = -1;
    const onDown = (event: PointerEvent) => {
      if (!event.shiftKey || event.button !== 0 || start) return;
      if (event.target !== canvas) return;
      const at = toWorld(event);
      if (!at) return;
      // The controls listen on the canvas, under this.
      event.stopPropagation();
      event.preventDefault();
      host.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
      start = at;
      pointer = event.pointerId;
      host.setPointerCapture?.(pointer);
    };
    const onMove = (event: PointerEvent) => {
      if (!start || event.pointerId !== pointer) return;
      event.stopPropagation();
      const at = toWorld(event);
      if (!at) return;
      const next = boxFromCorners(start, at);
      if (next.maxX === next.minX || next.maxZ === next.minZ) return;
      onBoxRef.current(next);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      event.stopPropagation();
      if (host.hasPointerCapture?.(pointer))
        host.releasePointerCapture(pointer);
      start = null;
      pointer = -1;
    };
    const capture = { capture: true };
    host.addEventListener("pointerdown", onDown, capture);
    host.addEventListener("pointermove", onMove, capture);
    host.addEventListener("pointerup", onUp, capture);
    host.addEventListener("pointercancel", onUp, capture);
    return () => {
      host.removeEventListener("pointerdown", onDown, capture);
      host.removeEventListener("pointermove", onMove, capture);
      host.removeEventListener("pointerup", onUp, capture);
      host.removeEventListener("pointercancel", onUp, capture);
    };
  }, [view, ground]);
}
