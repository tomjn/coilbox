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

import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import type { Stroke } from "../../scatter";
import { pointerOnGround } from "./groundCast";
import { markLine, piecesOf } from "./markLine";

const RING_SEGMENTS = 64;
/** How far the circle and dots sit above the ground, in elmos. */
const LIFT_ELMOS = 8;
const ADD_COLOR = 0x86efac;
const REMOVE_COLOR = 0xf87171;
const RIM_COLOR = 0x111111;
/** The width of a dot, and of the dark one under it, in pixels. */
const DOT_PX = 5;
const RIM_PX = 8;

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

/** Answers a function that drops the stroke under way, and says whether there was one. */
export function useScatterBrush(opts: ScatterBrush): () => boolean {
  const { handle, active, radius } = opts;
  const latest = useRef(opts);
  latest.current = opts;
  const redraw = useRef<() => void>(() => {});
  const drop = useRef<() => boolean>(() => false);

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const root = new THREE.Group();
    root.name = "map-scatter-brush";
    handle.scene.add(root);

    const adds = markLine(handle, "preview", []);
    const removes = markLine(handle, "wrong", []);
    adds.object.visible = false;
    removes.object.visible = false;
    root.add(adds.object, removes.object);

    const [rimMaterial, dotMaterial] = [RIM_PX, DOT_PX].map(
      (size) =>
        new THREE.PointsMaterial({
          color: RIM_COLOR,
          size,
          sizeAttenuation: false,
          depthTest: false,
          transparent: true,
        }),
    );
    let dots: THREE.Group | null = null;
    let dotGeometry: THREE.BufferGeometry | null = null;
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
      adds.object.visible = hover !== null && !erasing;
      removes.object.visible = hover !== null && erasing;
      if (!hover) return;
      const { x, z } = hover;
      const { radius } = latest.current;
      const steps = Array.from(
        { length: RING_SEGMENTS + 1 },
        (_, n) => n / RING_SEGMENTS,
      );
      const place = (angle: number, away: number) =>
        scenePoint({
          x: x + Math.cos(angle) * away,
          z: z + Math.sin(angle) * away,
        });
      const ring = steps.map((k) => place(k * Math.PI * 2, radius));
      if (!erasing) return adds.set(piecesOf(ring));
      const cross = [Math.PI / 4, (3 * Math.PI) / 4].map((angle) =>
        steps.map((k) => place(angle, (2 * k - 1) * radius)),
      );
      removes.set([ring, ...cross].flatMap(piecesOf));
    };

    const clearDots = () => {
      dots?.removeFromParent();
      dotGeometry?.dispose();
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
      dotGeometry?.dispose();
      dotGeometry = new THREE.BufferGeometry();
      dotGeometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3),
      );
      dotMaterial.color.set(stroke.erase ? REMOVE_COLOR : ADD_COLOR);
      dots = new THREE.Group();
      for (const [n, material] of [rimMaterial, dotMaterial].entries()) {
        const points = new THREE.Points(dotGeometry, material);
        // Under the circle.
        points.renderOrder = 7 + n / 10;
        points.frustumCulled = false;
        dots.add(points);
      }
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

    drop.current = () => {
      if (pointer === null) return false;
      onCancel();
      return true;
    };

    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onCancel);
    dom.addEventListener("pointerleave", onLeave);
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onCancel);
      dom.removeEventListener("pointerleave", onLeave);
      redraw.current = () => {};
      drop.current = () => false;
      release();
      root.removeFromParent();
      adds.free();
      removes.free();
      rimMaterial.dispose();
      dotMaterial.dispose();
      handle.render();
    };
  }, [handle, active]);

  // A radius typed into the panel is drawn without waiting for the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the radius is the trigger
  useEffect(() => redraw.current(), [radius]);

  return useCallback(() => drop.current(), []);
}
