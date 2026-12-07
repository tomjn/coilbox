import { useEffect, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { PickedUnit } from "./replayMapView/unitDots3d";
import type { UnitPicker } from "./useUnitDots3d";

/**
 * Pointing and clicking units on the replay's 3D view (#5740), as on the flat
 * map. Moving the pointer over a unit tells `onPoint` which, and null off one.
 * A click tells `onChoose` the unit under it, or null on empty ground.
 *
 * A drag orbits the camera and chooses nothing: a press during which the
 * camera moved is a drag, as a press that moved the flat map is. Only the
 * primary button picks, so a Shift press is left for other uses.
 */
export function useUnitPicking3d(
  view: MapScene3D | null,
  picker: UnitPicker | null,
  onPoint: (unit: PickedUnit | null) => void,
  onChoose: (unit: PickedUnit | null) => void,
): void {
  const onPointRef = useRef(onPoint);
  onPointRef.current = onPoint;
  const onChooseRef = useRef(onChoose);
  onChooseRef.current = onChoose;

  useEffect(() => {
    const canvas = view?.renderer?.domElement;
    if (!view || !canvas || !picker) return;
    const at = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      return picker.pick(event.clientX - box.left, event.clientY - box.top);
    };
    let pressed: number | null = null;
    let moved = false;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.shiftKey || pressed !== null) return;
      pressed = event.pointerId;
      moved = false;
    };
    const onCameraMoved = () => {
      if (pressed !== null) moved = true;
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pressed) return;
      pressed = null;
      if (moved) return;
      onChooseRef.current(at(event));
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === pressed) pressed = null;
    };
    const onMove = (event: PointerEvent) => {
      if (pressed !== null) return;
      onPointRef.current(at(event));
    };
    const onLeave = () => onPointRef.current(null);

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    view.controls?.addEventListener("change", onCameraMoved);
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      view.controls?.removeEventListener("change", onCameraMoved);
    };
  }, [view, picker]);
}
