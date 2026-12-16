/**
 * The Measure tool (issue #6071). One click sets the first point, a second the
 * other, and a third starts again. A drag still turns the view. The points are
 * not saved, and go when the tool is left.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import type { MapPoint } from "../../mapDoc";
import { pointOnGround } from "./groundPoint";
import { createMeasureLayer } from "./measureLayer";

export interface MeasureState {
  /** None, the first point, or both. */
  points: MapPoint[];
  groundAt: ((pos: MapPoint) => number) | null;
}

const NONE: MapPoint[] = [];

export function useMeasureTool(opts: {
  handle: MapScene3D | null;
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
}): MeasureState & { reset: () => void } {
  const { handle, active, worldWidth, worldHeight, groundAt } = opts;
  const [points, setPoints] = useState<MapPoint[]>(NONE);
  const reset = useCallback(() => setPoints(NONE), []);
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!active) reset();
  }, [active, reset]);

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      press =
        event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
      dom.style.cursor = "crosshair";
    };
    const onMove = () => {
      dom.style.cursor = "crosshair";
    };
    const onUp = (event: PointerEvent) => {
      const begun = press;
      press = null;
      if (!begun || !isClick(begun, { x: event.clientX, y: event.clientY })) {
        return;
      }
      const { worldWidth: w, worldHeight: h } = latest.current;
      const at = pointOnGround(
        event,
        handle,
        raycaster,
        w,
        h,
        latest.current.groundAt,
      );
      // A click off the map is not a point on it.
      if (!at || at.x < 0 || at.z < 0 || at.x > w || at.z > h) return;
      const point = { x: Math.round(at.x), z: Math.round(at.z) };
      setPoints((now) => (now.length === 1 ? [now[0], point] : [point]));
    };
    dom.addEventListener("pointerdown", onDown);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    return () => {
      dom.removeEventListener("pointerdown", onDown);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.style.cursor = "";
    };
  }, [handle, active]);

  const [layer, setLayer] = useState<ReturnType<
    typeof createMeasureLayer
  > | null>(null);
  useEffect(() => {
    if (!handle || !groundAt) return;
    const made = createMeasureLayer({
      handle,
      worldWidth,
      worldHeight,
      groundAt,
    });
    setLayer(made);
    return () => {
      setLayer(null);
      made.dispose();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, groundAt]);
  useEffect(() => {
    layer?.draw(active ? points : NONE);
  }, [layer, active, points]);

  return { points, groundAt, reset };
}
