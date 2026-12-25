/**
 * The scatter brush on the Compile page's 3D preview (issue #6084): a circle on
 * the ground that follows the pointer, and a drag that sweeps it. Holding Shift
 * as the drag starts removes in place of adding.
 *
 * The document is not touched while a drag is under way, so the features it
 * will add are drawn as dots and the ones it will remove as red dots, and the
 * whole stroke goes to `commit` once, when the pointer is let go. Rebuilding the
 * feature models on every pointer move would be far slower than the dots.
 *
 * It stands down when something else took the press, as a start position's
 * marker does.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import type { Stroke } from "../../scatter";
import { pointerOnGround } from "./groundCast";
import { onEscape } from "./toolKeys";

const RING_SEGMENTS = 64;
/** How far the circle and dots sit above the ground, in elmos. */
const LIFT_ELMOS = 8;
const ADD_COLOR = 0xffffff;
const REMOVE_COLOR = 0xf87171;
/** A dot's width in pixels. */
const DOT_PX = 5;

export interface ScatterBrush {
  handle: MapScene3D | null;
  /** Whether the Features tool is on in Scatter mode. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The brush's radius in elmos. */
  radius: number;
  /** Start a stroke, or null when the settings allow none. */
  begin: (erase: boolean) => Stroke | null;
  commit: (stroke: Stroke) => void;
}

export function useScatterBrush(opts: ScatterBrush): void {
  const { handle, active, radius } = opts;
  const latest = useRef(opts);
  latest.current = opts;
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const root = new THREE.Group();
    root.name = "map-scatter-brush";
    handle.scene.add(root);

    const ringMaterial = new LineMaterial({
      color: ADD_COLOR,
      linewidth: 2,
      depthTest: false,
    });
    const ringGeometry = new LineSegmentsGeometry();
    const ring = new LineSegments2(ringGeometry, ringMaterial);
    ring.visible = false;
    ring.renderOrder = 5;
    ring.frustumCulled = false;
    root.add(ring);

    const dotMaterial = new THREE.PointsMaterial({
      size: DOT_PX,
      sizeAttenuation: false,
      depthTest: false,
    });
    let dots: THREE.Points | null = null;
    let positions: number[] = [];
    let drawn = 0;

    let stroke: Stroke | null = null;
    let pointer: number | null = null;
    let hover: MapPoint | null = null;
    let erasing = false;

    const scenePoint = (p: MapPoint): [number, number, number] => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      const at = worldToScene(p, w, h, handle.scale);
      return [at.x, ((groundAt?.(p) ?? 0) + LIFT_ELMOS) * handle.scale, at.z];
    };

    const drawRing = () => {
      ring.visible = hover !== null;
      if (!hover) return;
      const r = latest.current.radius;
      const at: number[] = [];
      for (let i = 0; i < RING_SEGMENTS; i++) {
        for (const k of [i, i + 1]) {
          const angle = (k / RING_SEGMENTS) * Math.PI * 2;
          at.push(
            ...scenePoint({
              x: hover.x + Math.cos(angle) * r,
              z: hover.z + Math.sin(angle) * r,
            }),
          );
        }
      }
      ringGeometry.setPositions(at);
      ringMaterial.color.set(erasing ? REMOVE_COLOR : ADD_COLOR);
      handle.renderer.getSize(ringMaterial.resolution);
    };

    const clearDots = () => {
      dots?.removeFromParent();
      dots?.geometry.dispose();
      dots = null;
      positions = [];
      drawn = 0;
    };

    /** Add dots for what the stroke has changed since the last call. Both lists
     *  only grow, and a set keeps the order things were added in. */
    const drawDots = () => {
      if (!stroke) return;
      const changed = stroke.erase ? stroke.removed : stroke.added;
      const total = stroke.erase ? stroke.removed.size : stroke.added.length;
      if (total === drawn) return;
      let i = 0;
      for (const feature of changed) {
        if (i++ >= drawn) positions.push(...scenePoint(feature));
      }
      drawn = total;
      dots?.removeFromParent();
      dots?.geometry.dispose();
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3),
      );
      dotMaterial.color.set(stroke.erase ? REMOVE_COLOR : ADD_COLOR);
      dots = new THREE.Points(geometry, dotMaterial);
      dots.renderOrder = 5;
      dots.frustumCulled = false;
      root.add(dots);
    };

    const draw = () => {
      drawRing();
      handle.render();
    };
    redraw.current = draw;

    const under = (event: PointerEvent) => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      return pointerOnGround(event, handle, raycaster, w, h, groundAt);
    };

    /** Let go of the pointer and give it back to the camera. */
    const release = () => {
      stroke = null;
      clearDots();
      handle.controls.enabled = true;
      if (pointer !== null && dom.hasPointerCapture?.(pointer))
        dom.releasePointerCapture(pointer);
      pointer = null;
    };

    // Capture, so the camera is stood down before it sees the press.
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      handle.controls.enabled = false;
      pointer = event.pointerId;
      dom.setPointerCapture?.(event.pointerId);
    };

    /** Runs after every capture listener has seen the press, so a press another
     *  one took starts no stroke. */
    const onDownTaken = (event: PointerEvent) => {
      // A press the brush never took is someone else's, camera and all.
      if (event.button !== 0 || pointer === null) return;
      if (event.defaultPrevented) {
        release();
        return;
      }
      erasing = event.shiftKey;
      stroke = latest.current.begin(erasing);
      hover = under(event);
      if (hover) stroke?.to(hover);
      drawDots();
      draw();
    };

    const onMove = (event: PointerEvent) => {
      if (!stroke) erasing = event.shiftKey;
      hover = under(event);
      if (hover) stroke?.to(hover);
      drawDots();
      draw();
    };

    const onUp = () => {
      if (pointer === null) return;
      const finished = stroke;
      release();
      if (finished) latest.current.commit(finished);
      draw();
    };

    const onCancel = () => {
      release();
      draw();
    };

    const onLeave = () => {
      if (pointer !== null) return;
      hover = null;
      draw();
    };

    /** Drops a stroke under way. Nothing else is in hand here. */
    const onKey = (event: KeyboardEvent) =>
      onEscape(event, () => {
        if (pointer === null) return false;
        onCancel();
        return true;
      });

    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onCancel);
    dom.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onCancel);
      dom.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, { capture: true });
      redraw.current = () => {};
      release();
      root.removeFromParent();
      ringGeometry.dispose();
      ringMaterial.dispose();
      dotMaterial.dispose();
      handle.render();
    };
  }, [handle, active]);

  // A radius typed into the panel is drawn without waiting for the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the radius is the trigger
  useEffect(() => redraw.current(), [radius]);
}
