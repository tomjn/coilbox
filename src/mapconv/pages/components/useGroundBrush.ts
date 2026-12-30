/**
 * A brush that works on the ground of the Compile page's 3D preview while the pointer is held
 * (issue #7354): the line on the ground round what it works on, which follows the pointer, the
 * press, and Escape. What a stroke does is its {@link BrushWork}, which is the Sculpt tool's
 * or the Paint tool's.
 *
 * A round brush works along the way of the pointer at every frame, and so does Deck. Any other
 * shape is put down as stamps, which `brushStamps.ts` places (issue #7355).
 *
 * It stands down when something else took the press, as a start position's marker does.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import { mulberry32 } from "@/conquest/rng";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import {
  isRead,
  isRound,
  isStamped,
  outlineOf,
  type PaintShape,
} from "../../brushShapes";
import {
  type ShapeChoice,
  STAMP_EVERY,
  type Stamp,
  StampTrail,
} from "../../brushStamps";
import type { MapPoint } from "../../mapDoc";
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
/** Places are kept to this part of an elmo, so that a copy's distances to the samples are
 *  exactly those of the brush and both sides get the same. */
const PLACE_STEP = 1 / 16;

/** How large the mark is that takes a height with Shift, as a share of the brush, and the
 *  least it is in elmos. */
const PICK_SHARE = 1 / 8;
const LEAST_PICK = 16;

/** The place that a brush at `at` works at. */
export const brushPlace = ({ x, z }: MapPoint): MapPoint => ({
  x: Math.round(x / PLACE_STEP) * PLACE_STEP,
  z: Math.round(z / PLACE_STEP) * PLACE_STEP,
});

/** One stroke, from the press until the pointer is let go. */
export interface BrushWork {
  /** How high the ground is with the stroke on it, where that changes it. */
  heightAt?: (at: MapPoint) => number;
  /** Whether the pointer goes by the ground from before the stroke. Ground that leaps up under it
   *  would put it on another place. */
  isAtOnce?: boolean;
  /** Works with a round brush on the way from one place to another, for so many seconds. */
  along: (from: MapPoint, to: MapPoint, time: number) => void;
  /** Works with a stamp of a shape for so many seconds. */
  stamp: (stamp: Stamp, time: number) => void;
  /** Shows on the view what was done since the last time. */
  show: () => void;
  /** Puts the view back as the page has it. */
  drop: () => void;
  /** The stroke is over. Answers what hands it to the page, or null where it changed
   *  nothing. */
  end: () => (() => void) | null;
}

/** A press that turns no camera and paints nothing. */
export const IDLE: BrushWork = {
  along: () => {},
  stamp: () => {},
  show: () => {},
  drop: () => {},
  end: () => null,
};

export interface GroundBrush<Shape extends PaintShape> {
  handle: MapScene3D | null;
  /** Whether the tool is on and the ground can be worked on. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  /** In elmos. */
  radius: number;
  /** The shape of the brush, and how it is turned. */
  shape: ShapeChoice<Shape>;
}

interface BrushHooks {
  /** How high the ground is at a place, in elmos, or null while it is not known. */
  heightAt: ((at: MapPoint) => number) | null;
  /** Becomes another when that ground does. */
  ground: unknown;
  /** Of its marks in the scene. */
  name: string;
  /** What the brush works on. A stroke is given up when that becomes another. */
  on: unknown;
  /** The line round what it works on at a place, for a brush that lies on a grid. */
  outlineAt?: ((at: MapPoint) => MapPoint[]) | null;
  /** Whether a press with Shift held takes something from under the pointer. */
  picks: boolean;
  /** Whether a stroke can start on the ground as it is now. */
  canStart: () => boolean;
  /** Starts a stroke at a place, or at none where the pointer is off the ground. Null for a
   *  press that is no stroke. */
  start: (at: MapPoint | null, shiftKey: boolean) => BrushWork | null;
}

export function useGroundBrush<Shape extends PaintShape>(
  opts: GroundBrush<Shape> & BrushHooks,
): void {
  const { handle, active, radius, shape, picks, on, name, ground } = opts;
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
    root.name = name;
    handle.scene.add(root);
    const ring = markLine(handle, "preview", []);
    ring.object.visible = false;
    root.add(ring.object);

    let pointer: number | null = null;
    let hover: MapPoint | null = null;
    let stroke: BrushWork | null = null;
    let shift = false;
    let frame = 0;
    let last = 0;
    /** Where a round brush last worked. */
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

    const groundAt = (at: MapPoint) =>
      stroke?.heightAt?.(at) ?? latest.current.heightAt?.(at) ?? 0;

    const draw = () => {
      const { worldWidth: w, worldHeight: h, radius, picks } = latest.current;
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
          const grid = latest.current.outlineAt?.(at);
          if (grid)
            return piecesOf(grid.map(({ x, z }) => place(x - at.x, z - at.z)));
          // Round's place until the picture of a loaded one is read.
          if (isRound(shape) || !isRead(shape)) return circle(radius);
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
        // With Shift held it takes a height, so the ring closes in on one place.
        const small = Math.max(LEAST_PICK, radius * PICK_SHARE);
        const tick = (x: number, z: number) => [
          ...place(x * small, z * small),
          ...place(x * small * 2, z * small * 2),
        ];
        ring.set(
          shift && picks && !stroke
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
      const { worldWidth: w, worldHeight: h, heightAt } = latest.current;
      shift = event.shiftKey;
      hover = heightAt
        ? pointerOnGround(
            ...[event, handle, raycaster, w, h],
            stroke?.isAtOnce ? heightAt : groundAt,
          )
        : null;
    };

    /** Works on the ground for the time since the last call, along the way the brush went. */
    const work = (now: number, ends = false) => {
      const { radius, shape } = latest.current;
      const time = Math.min(LONGEST_FRAME, Math.max(0, now - last)) / 1000;
      last = now;
      const to = hover;
      if (!stroke) return;
      if (trail) {
        const stamps = to ? trail.work(to, radius * STAMP_EVERY, time) : [];
        if (ends) stamps.push(...trail.waiting(angleNow()));
        for (const stamp of stamps) {
          stroke.stamp(stamp, stamp.time);
          if (shape.angleWay === "follow") followed = stamp.angle;
        }
      } else if (to) {
        stroke.along(from ?? to, to, time);
        from = to;
      }
      stroke.show();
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
      trail = null;
      handle.controls.enabled = true;
      if (pointer !== null && dom.hasPointerCapture?.(pointer))
        dom.releasePointerCapture(pointer);
      pointer = null;
    };

    /** Ends the stroke with the ground as the page has it. */
    const drop = () => {
      if (pointer === null) return false;
      stroke?.drop();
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
      const { canStart, shape } = latest.current;
      if (event.defaultPrevented || !canStart()) {
        release();
        return;
      }
      find(event);
      stroke = isRead(shape.shape)
        ? latest.current.start(hover, event.shiftKey)
        : IDLE;
      if (!stroke) {
        release();
        draw();
        return;
      }
      if (isStamped(latest.current.shape.shape))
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
      const hand = stroke.end();
      if (!hand) {
        drop();
        return;
      }
      release();
      hand();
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
  }, [handle, active, name]);

  // Another ground came in, as from an undo, and a stroke on the ground before it is over. The
  // view has the new one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it works on is the trigger
  useEffect(() => {
    if (!brush.current?.drop()) brush.current?.redraw();
  }, [on]);
  // A radius, a way or a shape that is chosen is drawn without waiting for the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: they are the triggers
  useEffect(() => brush.current?.redraw(), [radius, picks, shape]);
  useEffect(() => {
    if (latest.current.on !== ground) brush.current?.redraw();
  }, [ground]);
}
