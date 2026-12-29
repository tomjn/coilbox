/**
 * The Sculpt tool's brush on the Compile page's 3D preview (issue #7354): a line on the
 * ground round what it works on, which follows the pointer. While the pointer is held the ground under it is worked
 * on, also where the pointer is still, so the brush runs on frames.
 *
 * The page and the document do not hear of a stroke until the pointer is let go. Until then
 * the brush has heights of its own, which it draws on the view and finds the ground with.
 *
 * A round brush works under the pointer at every frame. Any other shape is put down as stamps,
 * which `brushStamps.ts` places (issue #7355).
 *
 * It stands down when something else took the press, as a start position's marker does.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import { mulberry32 } from "@/conquest/rng";
import type { HeightRect, MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { amountsOf, outlineOf } from "../../brushShapes";
import {
  brushPlaces,
  type ShapeChoice,
  STAMP_EVERY,
  StampTrail,
} from "../../brushStamps";
import { hidesGround, kindOver, layLandforms } from "../../landforms";
import type { Landform, MapPoint } from "../../mapDoc";
import type { Heights } from "../../playability";
import {
  addRect,
  heightOn,
  SQUARE,
  Stroke,
  type StrokeMoves,
} from "../../strokeHeights";
import type { Symmetry } from "../../symmetry";
import { turnOf } from "../../tileTurn";
import { pointerOnGround } from "./groundCast";
import { markLine, piecesOf } from "./markLine";
import { onEscape } from "./toolKeys";

const RING_SEGMENTS = 64;
/** How far the circle sits above the ground, in elmos. */
const LIFT_ELMOS = 8;
/** The most milliseconds that one frame counts for, or the ground would leap after a pause
 *  of the page. */
const LONGEST_FRAME = 100;
/** How far apart a round brush works within one frame, as a share of the radius. */
const ROUND_SPACING = 0.25;
/** Places are kept to this part of an elmo, so that a copy's distances to the samples are
 *  exactly those of the brush and both sides get the same heights. */
const PLACE_STEP = 1 / 16;

/** How large the mark is that takes a height with Shift, as a share of the brush, and the
 *  least it is in elmos. */
const PICK_SHARE = 1 / 8;
const LEAST_PICK = 16;

export type SculptWay = "raise" | "lower" | "smooth" | "level";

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
  /** The same without the ramps and paths, which is the ground that a stroke changes. */
  bare: Heights | null;
  /** That without what was sculpted. */
  under: Heights | null;
  /** The ramps and paths, which lie over a stroke. */
  landforms: readonly Landform[];
  /** What was sculpted, as `strokeHeights.ts` has it. */
  changes: Int32Array | null;
  /** In elmos. */
  radius: number;
  /** The shape of the brush, and how it is turned. */
  shape: ShapeChoice;
  way: SculptWay;
  /** How far Raise, Lower and Level move the ground in the middle of the brush in a second,
   *  in elmos. */
  speed: number;
  /** How often Smooth goes over the ground in a second. */
  passes: number;
  /** The height that Level goes to, or null for the one where the stroke starts. */
  levelHeight: number | null;
  onStroke: (moves: StrokeMoves) => void;
  /** The end of the range that held a stroke back, or null, once it is over. */
  onReached: (end: "min" | "max" | null) => void;
  /** What hides some of the ground that a stroke changed, or null, once it is over. */
  onCovered: (by: Landform["kind"] | null) => void;
  /** A height that was taken from the ground for Level. */
  onPickHeight: (height: number) => void;
}

/** The kind of the top landform that hides some of the ground that a stroke changed. */
function coveredBy(
  moves: StrokeMoves,
  landforms: readonly Landform[],
  map: Heights,
) {
  return kindOver(landforms.filter(hidesGround), map, (x, z) => {
    const square = moves.get(
      `${Math.floor(x / SQUARE)},${Math.floor(z / SQUARE)}`,
    );
    return !!square && square[(z % SQUARE) * SQUARE + (x % SQUARE)] !== 0;
  });
}

export function useSculptBrush(opts: SculptBrush): void {
  const { handle, active, heights, radius, way, shape } = opts;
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
    /** What the view shows of the stroke, with the ramps and paths over it. */
    let shown: Uint16Array | null = null;
    /** The height that this stroke of Level goes to. */
    let target = 0;
    let shift = false;
    /** The parts of the ground that the stroke has drawn. */
    let drawn: HeightRect[] = [];
    let frame = 0;
    let last = 0;
    /** Where the last stamp was made. */
    let from: MapPoint | null = null;
    /** The stamps of this stroke, for a shape that is not round. */
    let trail: StampTrail | null = null;
    const random = mulberry32(Math.random() * 2 ** 32);
    /** The angle that Random gives the next stamp, which the line shows before it. */
    let nextRandom = random() * 360;
    /** The way of the last drag that a shape followed. */
    let followed: number | null = null;

    /** The angle of the brush before it is put down. */
    const angleNow = () => {
      const { angle, angleWay } = latest.current.shape;
      if (angleWay === "random") return nextRandom;
      return angleWay === "follow" ? (followed ?? angle) : angle;
    };
    const nextAngle = () => {
      if (latest.current.shape.angleWay === "follow") return null;
      const angle = angleNow();
      nextRandom = random() * 360;
      return angle;
    };

    const groundAt = (at: MapPoint) => {
      const { heights } = latest.current;
      return heights ? heightOn(shown ?? heights.words, heights, at) : 0;
    };

    /** Draws a part of the stroke on the view, and then what lies over it. */
    const show = (rect: HeightRect) => {
      const { heights, landforms } = latest.current;
      if (!stroke || !shown || !heights) return;
      if (shown !== stroke.words) {
        for (let z = rect.z0; z < rect.z1; z++) {
          const row = z * heights.width;
          const part = stroke.words.subarray(row + rect.x0, row + rect.x1);
          shown.set(part, row + rect.x0);
        }
        const { minHeight: low, maxHeight: high } = heights;
        layLandforms(shown, heights, { low, high }, landforms, rect);
      }
      handle.heights?.show(shown, rect);
    };

    const draw = () => {
      const { worldWidth: w, worldHeight: h, radius, way } = latest.current;
      const at = hover;
      handle.heights?.near(at);
      ring.object.visible = at !== null;
      if (at) {
        const place = (dx: number, dz: number) => {
          const on = { x: at.x + dx, z: at.z + dz };
          const { x, z } = worldToScene(on, w, h, handle.scale);
          return [x, (groundAt(on) + LIFT_ELMOS) * handle.scale, z];
        };
        const circle = (r: number) =>
          piecesOf(
            Array.from({ length: RING_SEGMENTS + 1 }, (_, n) => {
              const angle = (n / RING_SEGMENTS) * Math.PI * 2;
              return place(Math.cos(angle) * r, Math.sin(angle) * r);
            }),
          );
        const outline = () => {
          const { shape } = latest.current.shape;
          if (shape === "round") return circle(radius);
          const angle = angleNow();
          const stamp = trail?.now(at, angle) ?? { at, angle };
          const { cos, sin } = turnOf(stamp.angle);
          const [x, z] = [stamp.at.x - at.x, stamp.at.z - at.z];
          const ends = outlineOf(shape);
          const pieces: number[] = [];
          for (let n = 0; n < ends.length; n += 2) {
            const [u, v] = [ends[n] * radius, ends[n + 1] * radius];
            pieces.push(...place(x + u * cos - v * sin, z + u * sin + v * cos));
          }
          return pieces;
        };
        // With Shift held Level takes a height, so the ring closes in on one place.
        const small = Math.max(LEAST_PICK, radius * PICK_SHARE);
        const tick = (x: number, z: number) => [
          ...place(x * small, z * small),
          ...place(x * small * 2, z * small * 2),
        ];
        ring.set(
          shift && way === "level" && !stroke
            ? [
                ...circle(small),
                ...tick(1, 0),
                ...tick(-1, 0),
                ...tick(0, 1),
                ...tick(0, -1),
              ]
            : outline(),
        );
      }
      handle.render();
    };

    const find = (event: PointerEvent) => {
      const { worldWidth: w, worldHeight: h, heights } = latest.current;
      shift = event.shiftKey;
      hover = heights
        ? pointerOnGround(event, handle, raycaster, w, h, groundAt)
        : null;
    };

    /** Works on the ground at one place and its copies. */
    const press = (place: MapPoint, time: number, angle: number) => {
      const { radius, way, speed, passes, symmetry, shape } = latest.current;
      const { worldWidth, worldHeight } = latest.current;
      if (!stroke) return [];
      const placeOn = (at: number) => Math.round(at / PLACE_STEP) * PLACE_STEP;
      const at = { x: placeOn(place.x), z: placeOn(place.z) };
      const places = brushPlaces(at, symmetry, worldWidth, worldHeight);
      const by = speed * time;
      const turned =
        shape.shape === "round"
          ? undefined
          : { amounts: amountsOf(shape.shape), angle };
      if (way === "smooth")
        return stroke.smooth(places, radius, passes * time, turned);
      if (way === "level")
        return stroke.level(places, radius, target, by, turned);
      return stroke.stamp(places, radius, way === "raise" ? by : -by, turned);
    };

    /** Moves the ground for the time since the last call, along the way the brush went. */
    const work = (now: number, ends = false) => {
      const { radius, shape } = latest.current;
      const time = Math.min(LONGEST_FRAME, Math.max(0, now - last)) / 1000;
      last = now;
      const to = hover;
      if (!stroke) return;
      const rects: HeightRect[] = [];
      const add = (moved: HeightRect[]) => {
        for (const rect of moved) addRect(rects, rect);
      };
      if (trail) {
        const stamps = to ? trail.work(to, radius * STAMP_EVERY, time) : [];
        if (ends) stamps.push(...trail.waiting(angleNow()));
        for (const stamp of stamps) {
          if (stamp.time > 0) add(press(stamp.at, stamp.time, stamp.angle));
          if (shape.angleWay === "follow") followed = stamp.angle;
        }
      } else if (to && time > 0) {
        const start = from ?? to;
        from = to;
        const way = Math.hypot(to.x - start.x, to.z - start.z);
        const steps = Math.max(1, Math.ceil(way / (radius * ROUND_SPACING)));
        for (let n = 1; n <= steps; n++) {
          const share = n / steps;
          const x = start.x + (to.x - start.x) * share;
          const z = start.z + (to.z - start.z) * share;
          add(press({ x, z }, time / steps, 0));
        }
      }
      for (const rect of rects) {
        show(rect);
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
      shown = null;
      from = null;
      trail = null;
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
      const { heights, bare, under, changes, landforms } = latest.current;
      if (event.defaultPrevented || !heights || !bare || !under) {
        release();
        return;
      }
      find(event);
      const { way, levelHeight, onPickHeight } = latest.current;
      if (way === "level") {
        const picks = event.shiftKey || levelHeight === null;
        const there = hover && heightOn(heights.words, heights, hover);
        if (picks && there !== null) onPickHeight(there);
        const to = picks ? there : levelHeight;
        // Shift only takes the height. Off the ground there is none to go to.
        if (event.shiftKey || to === null) {
          release();
          draw();
          return;
        }
        target = to;
      }
      stroke = new Stroke(under, changes, bare.words);
      shown = landforms.length > 0 ? heights.words.slice() : stroke.words;
      if (latest.current.shape.shape !== "round")
        trail = new StampTrail(nextAngle);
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
      work(performance.now(), true);
      latest.current.onReached(stroke.reached);
      const moves = stroke.moves();
      const { landforms, bare } = latest.current;
      latest.current.onCovered(bare && coveredBy(moves, landforms, bare));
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

    const holdShift = (held: boolean) => {
      if (held === shift) return;
      shift = held;
      draw();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Shift") holdShift(true);
      else onEscape(event, drop);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") holdShift(false);
    };
    // A key that is let go in another window is not heard.
    const onBlur = () => holdShift(false);

    brush.current = { redraw: draw, drop };
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", drop);
    dom.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", drop);
      dom.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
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
  // A radius, a way or a shape that is chosen is drawn without waiting for the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: they are the triggers
  useEffect(() => brush.current?.redraw(), [radius, way, shape]);
}
