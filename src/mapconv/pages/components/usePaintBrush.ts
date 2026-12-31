/**
 * The Paint tool's brush on the Compile page's 3D preview (issue #7360). A stroke lays down one
 * material, or takes paint away. It keeps a rule of Automatic ground off in the same way. How much there is of it at a place does not hang on how slow
 * the hand is, so it does not grow while the pointer is still.
 *
 * The page and the document do not hear of a stroke until the pointer is let go. Until then
 * the brush has squares of its own, which it draws on the view.
 */

import { useEffect, useRef } from "react";

import type { HeightRect, MapScene3D } from "@/lib/mapScene";
import { amountsOf, type PaintShape } from "../../brushShapes";
import { brushPlaces, type Stamp } from "../../brushStamps";
import {
  type Alone,
  type Painted,
  type PaintMoves,
  PaintStroke,
} from "../../groundPaint";
import type { MapPoint } from "../../mapDoc";
import { symmetryCopies } from "../../placedCopies";
import { addRect } from "../../strokeHeights";
import { isLeftOut, type Symmetry } from "../../symmetry";
import {
  type BrushWork,
  brushPlace,
  type GroundBrush,
  IDLE,
  useGroundBrush,
} from "./useGroundBrush";

export interface PaintBrush extends GroundBrush<PaintShape> {
  /** What a stroke is copied by. */
  symmetry: Symmetry;
  /** How high the 3D view's ground is, or null while it is not known, which counts as 0. */
  groundAt: ((at: MapPoint) => number) | null;
  /** The paint now. */
  painted: Painted;
  /** The id of the material that it lays down, or null to take paint away. */
  material: string | null;
  /** Whether the material can be shown and laid down yet. A stroke that is made before that is
   *  laid down as soon as it can be. */
  ready: boolean;
  /** Set where `painted` is where the rules of Automatic ground are kept off, and `material`
   *  is one of the rules. */
  alone?: Alone;
  /** Set for a brush that takes whole squares of 16 elmos. */
  whole?: boolean;
  /** Draws `painted` where that is not on the ground, as where the rules of Automatic features
   *  are kept off. It has no part in the ground then. */
  tint?: Pick<NonNullable<MapScene3D["paint"]>, "show" | "drop">;
  /** How much of it there is in the middle of the brush, from 0 to 1. */
  strength: number;
  onStroke: (moves: PaintMoves) => void;
}

const LEVEL = () => 0;

export function usePaintBrush(opts: PaintBrush): void {
  const latest = useRef(opts);
  latest.current = opts;
  const { painted, groundAt, material, ready, active } = opts;
  /** The stroke that waits for its material. */
  const waiting = useRef<PaintMoves | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change to any of them is the trigger
  useEffect(() => {
    waiting.current = null;
  }, [painted, material, active]);
  useEffect(() => {
    const moves = waiting.current;
    if (!ready || !moves) return;
    waiting.current = null;
    latest.current.onStroke(moves);
  }, [ready]);

  const start = (): BrushWork => {
    // The paint does not have that stroke yet, so another on it would take its place.
    if (waiting.current) return IDLE;
    const { strength, alone, whole } = opts;
    const { worldWidth, worldHeight } = opts;
    const map = { width: worldWidth, height: worldHeight };
    const stroke = new PaintStroke(
      ...([painted, material, strength, map, alone, whole] as const),
    );
    /** The parts that were painted since they were last drawn. */
    let done: HeightRect[] = [];
    const add = (rects: HeightRect[]) => {
      for (const rect of rects) addRect(done, rect);
    };
    /** The last stamp, which is asked for again at every frame while the pointer is near. */
    let last: Stamp | null = null;
    /** Whether a round brush has painted yet. */
    let begun = false;
    return {
      along: (from, to) => {
        // The pointer is still.
        if (from === to && begun) return;
        begun = true;
        const { radius, shape, symmetry } = latest.current;
        const [a, b] = [brushPlace(from), brushPlace(to)];
        const isOff = (at: MapPoint) =>
          isLeftOut(at, symmetry, worldWidth, worldHeight);
        const copies = symmetryCopies(symmetry, worldWidth, worldHeight)
          .map(({ at }) => [at(a), at(b)] as const)
          .filter(([a, b]) => !isOff(a) || !isOff(b));
        const lines = [[a, b] as const, ...copies];
        const hard = shape.shape === "disc";
        add(stroke.along(lines, radius, hard));
      },
      stamp: ({ at, angle }) => {
        const { radius, shape, symmetry } = latest.current;
        if (last?.at === at && last.angle === angle) return;
        last = { at, angle };
        const amounts = amountsOf(shape.shape);
        const places = brushPlaces(
          brushPlace(at),
          symmetry,
          worldWidth,
          worldHeight,
        );
        add(stroke.stamp(places, radius, { amounts, angle }));
      },
      show: () => {
        const { handle, ready, tint } = latest.current;
        if (!ready) return;
        const to = tint ?? handle?.paint;
        const of = alone ? "rulesOff" : "paint";
        for (const rect of done) to?.show(stroke.squares, rect, of);
        done = [];
      },
      drop: () => {
        const { handle, tint } = latest.current;
        (tint ?? handle?.paint)?.drop();
      },
      end: () => {
        const moves = stroke.moves();
        if (!moves) return null;
        return () => {
          if (latest.current.ready) latest.current.onStroke(moves);
          else waiting.current = moves;
        };
      },
    };
  };

  useGroundBrush({
    ...opts,
    name: "map-paint-brush",
    on: painted,
    ground: groundAt,
    heightAt: groundAt ?? LEVEL,
    picks: false,
    canStart: () => true,
    start,
  });
}
