/**
 * The Sculpt tool's brush on the Compile page's 3D preview (issue #7354): a circle on the
 * ground that follows the pointer. While the pointer is held the ground under it goes up or
 * down, also where the pointer is still, so the brush runs on frames.
 *
 * The page and the document do not hear of a stroke until the pointer is let go. Until then
 * the brush has heights of its own, which it draws on the view and finds the ground with.
 *
 * It stands down when something else took the press, as a start position's marker does.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { HeightRect, MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import type { Heights } from "../../playability";
import {
  addRect,
  heightOn,
  Stroke,
  type StrokeMoves,
} from "../../strokeHeights";
import { mirrored, type Symmetry } from "../../symmetry";
import { pointerOnGround } from "./groundCast";
import { markLine, piecesOf } from "./markLine";
import { onEscape } from "./toolKeys";

const RING_SEGMENTS = 64;
/** How far the circle sits above the ground, in elmos. */
const LIFT_ELMOS = 8;
/** The most milliseconds that one frame counts for, or the ground would leap after a pause
 *  of the page. */
const LONGEST_FRAME = 100;
/** How far apart the stamps of one frame are, as a share of the radius. */
const STAMP_SPACING = 0.25;
/** Places are kept to this part of an elmo, so that a copy's distances to the samples are
 *  exactly those of the brush and both sides get the same heights. */
const PLACE_STEP = 1 / 16;

export interface SculptBrush {
  handle: MapScene3D | null;
  /** Whether the Sculpt tool is on and the ground can be changed. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  /** What a stroke is copied by. */
  symmetry: Symmetry;
  /** The ground now, or null while it is not known. */
  heights: Heights | null;
  /** The same without what was sculpted. */
  under: Heights | null;
  /** What was sculpted, as `strokeHeights.ts` has it. */
  changes: Int32Array | null;
  /** In elmos. */
  radius: number;
  /** How far the ground goes up in the middle of the brush in a second, in elmos. Below 0
   *  for down. */
  speed: number;
  onStroke: (moves: StrokeMoves) => void;
}

export function useSculptBrush(opts: SculptBrush): void {
  const { handle, active, heights, radius } = opts;
  const latest = useRef(opts);
  latest.current = opts;
  const brush = useRef<{ redraw: () => void; drop: () => boolean } | null>(
    null,
  );

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const root = new THREE.Group();
    root.name = "map-sculpt-brush";
    handle.scene.add(root);
    const ring = markLine(handle, "preview", []);
    ring.object.visible = false;
    root.add(ring.object);

    let pointer: number | null = null;
    let hover: MapPoint | null = null;
    let stroke: Stroke | null = null;
    /** The parts of the ground that the stroke has drawn. */
    let drawn: HeightRect[] = [];
    let frame = 0;
    let last = 0;
    /** Where the last stamp was made. */
    let from: MapPoint | null = null;

    const groundAt = (at: MapPoint) => {
      const { heights } = latest.current;
      return heights
        ? heightOn(stroke?.words ?? heights.words, heights, at)
        : 0;
    };

    const draw = () => {
      const { worldWidth: w, worldHeight: h, radius } = latest.current;
      const at = hover;
      handle.heights?.near(at);
      ring.object.visible = at !== null;
      if (at)
        ring.set(
          piecesOf(
            Array.from({ length: RING_SEGMENTS + 1 }, (_, n) => {
              const angle = (n / RING_SEGMENTS) * Math.PI * 2;
              const on = {
                x: at.x + Math.cos(angle) * radius,
                z: at.z + Math.sin(angle) * radius,
              };
              const { x, z } = worldToScene(on, w, h, handle.scale);
              return [x, (groundAt(on) + LIFT_ELMOS) * handle.scale, z];
            }),
          ),
        );
      handle.render();
    };

    const find = (event: PointerEvent) => {
      const { worldWidth: w, worldHeight: h, heights } = latest.current;
      hover = heights
        ? pointerOnGround(event, handle, raycaster, w, h, groundAt)
        : null;
    };

    /** Moves the ground for the time since the last call, along the way the brush went. */
    const work = (now: number) => {
      const { radius, speed, symmetry, worldWidth, worldHeight } =
        latest.current;
      const time = Math.min(LONGEST_FRAME, Math.max(0, now - last)) / 1000;
      last = now;
      const to = hover;
      if (!stroke || !to || time === 0) return;
      const start = from ?? to;
      from = to;
      const way = Math.hypot(to.x - start.x, to.z - start.z);
      const stamps = Math.max(1, Math.ceil(way / (radius * STAMP_SPACING)));
      const rects: HeightRect[] = [];
      const placeOn = (at: number) => Math.round(at / PLACE_STEP) * PLACE_STEP;
      for (let n = 1; n <= stamps; n++) {
        const share = n / stamps;
        const at = {
          x: placeOn(start.x + (to.x - start.x) * share),
          z: placeOn(start.z + (to.z - start.z) * share),
        };
        const places = [at, ...mirrored(at, symmetry, worldWidth, worldHeight)];
        for (const rect of stroke.stamp(
          places,
          radius,
          (speed * time) / stamps,
        ))
          addRect(rects, rect);
      }
      for (const rect of rects) {
        handle.heights?.show(stroke.words, rect);
        addRect(drawn, rect);
      }
    };

    const onFrame = (now: number) => {
      frame = requestAnimationFrame(onFrame);
      work(now);
      draw();
    };

    /** Lets go of the pointer and gives it back to the camera. */
    const release = () => {
      cancelAnimationFrame(frame);
      stroke = null;
      from = null;
      drawn = [];
      handle.controls.enabled = true;
      if (pointer !== null && dom.hasPointerCapture?.(pointer))
        dom.releasePointerCapture(pointer);
      pointer = null;
    };

    /** Ends the stroke with the ground as the page has it. */
    const drop = () => {
      if (pointer === null) return false;
      const { heights } = latest.current;
      if (heights)
        for (const rect of drawn) handle.heights?.show(heights.words, rect);
      release();
      draw();
      return true;
    };

    // Capture, so the camera is stood down before it sees the press.
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented || pointer !== null)
        return;
      handle.controls.enabled = false;
      pointer = event.pointerId;
      dom.setPointerCapture?.(event.pointerId);
    };

    /** Runs after every capture listener has seen the press, so a press that another one
     *  took starts no stroke. */
    const onDownTaken = (event: PointerEvent) => {
      if (event.button !== 0 || pointer === null || stroke) return;
      const { heights, under, changes } = latest.current;
      if (event.defaultPrevented || !heights || !under) {
        release();
        return;
      }
      stroke = new Stroke(under, changes, heights.words);
      find(event);
      last = performance.now();
      frame = requestAnimationFrame(onFrame);
      draw();
    };

    const onMove = (event: PointerEvent) => {
      find(event);
      // The next frame draws it.
      if (!stroke) draw();
    };

    const onUp = (event: PointerEvent) => {
      if (event.button !== 0 || pointer === null || !stroke) return;
      work(performance.now());
      const moves = stroke.moves();
      if (moves.size === 0) {
        drop();
        return;
      }
      release();
      latest.current.onStroke(moves);
      draw();
    };

    const onLeave = () => {
      if (pointer !== null) return;
      hover = null;
      draw();
    };

    const onKey = (event: KeyboardEvent) => onEscape(event, drop);

    brush.current = { redraw: draw, drop };
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", drop);
    dom.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", drop);
      dom.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, { capture: true });
      brush.current = null;
      drop();
      release();
      root.removeFromParent();
      ring.free();
      handle.heights?.near(null);
      handle.render();
    };
  }, [handle, active]);

  // Other ground came in, as from an undo, and a stroke on the ground before it is over. The
  // view has the new one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the heights are the trigger
  useEffect(() => {
    if (!brush.current?.drop()) brush.current?.redraw();
  }, [heights]);
  // A radius that is typed is drawn without waiting for the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the radius is the trigger
  useEffect(() => brush.current?.redraw(), [radius]);
}
