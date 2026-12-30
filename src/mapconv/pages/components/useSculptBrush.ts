/**
 * The Sculpt tool's brush on the Compile page's 3D preview (issue #7354). While the pointer is
 * held the ground under it is worked on, also where the pointer is still, so the brush runs on
 * frames.
 *
 * The page and the document do not hear of a stroke until the pointer is let go. Until then
 * the brush has heights of its own, which it draws on the view and finds the ground with.
 */

import { useMemo, useRef } from "react";

import type { HeightRect } from "@/lib/mapScene";
import { amountsOf, isRound, type ShapeName } from "../../brushShapes";
import { brushPlaces } from "../../brushStamps";
import {
  changedPieces,
  DeckCellSet,
  type DeckPiece,
  type DeckSquare,
  deckOutline,
  deckPieces,
  deckSquare,
  deckSquares,
} from "../../deckBrush";
import { fallOf, slantFallOf } from "../../decks";
import { type Painted, type PaintMoves, PaintStroke } from "../../groundPaint";
import { hidesGround, kindOver, layLandforms } from "../../landforms";
import type { Landform, MapPoint } from "../../mapDoc";
import { symmetryCopies } from "../../placedCopies";
import type { Heights } from "../../playability";
import {
  addRect,
  heightOn,
  PER_ELMO,
  SQUARE,
  STEP,
  Stroke,
  type StrokeMoves,
} from "../../strokeHeights";
import { isLeftOut, type Symmetry } from "../../symmetry";
import type { Weathering } from "../../useWeather";
import {
  type BrushWork,
  brushPlace,
  type GroundBrush,
  IDLE,
  useGroundBrush,
} from "./useGroundBrush";

/** How far apart a round brush works within one frame, as a share of the radius. */
const ROUND_SPACING = 0.25;

/** Decks is for the whole map at once and has no brush. */
export type SculptWay =
  | "raise"
  | "lower"
  | "smooth"
  | "level"
  | "weather"
  | "decks";

export interface SculptBrush extends GroundBrush<ShapeName> {
  /** What a stroke is copied by. */
  symmetry: Symmetry;
  /** The ground now, or null while it is not known. */
  heights: Heights | null;
  /** `heights` without the ramps and paths, which is the ground that a stroke changes. */
  bare: Heights | null;
  /** That without what was sculpted. */
  under: Heights | null;
  /** The ramps and paths, which lie over a stroke. */
  landforms: readonly Landform[];
  /** What was sculpted, as `strokeHeights.ts` has it. */
  changes: Int32Array | null;
  way: SculptWay;
  /** How far Raise, Lower and Level move the ground in the middle of the brush in a second,
   *  in elmos. */
  speed: number;
  /** How often Smooth goes over the ground in a second. */
  passes: number;
  /** What Weather moves the ground towards, or null while that is not known. No stroke of it
   *  starts before that. */
  weathering: Weathering | null;
  /** How much of its weathering the middle of the brush gets in a second, where 1 is all. */
  wear: number;
  /** The height that Level goes to, or null for the one where the stroke starts. */
  levelHeight: number | null;
  /** How far apart two decks are in elmos, and how steep their walls are in degrees. */
  deck: { step: number; angle: number };
  /** What a stroke lays down as well, or null for nothing. */
  paint: {
    /** The paint now. */
    painted: Painted;
    /** The id of the material. */
    material: string;
    /** How much of it there is in the middle of the brush, from 0 to 1. */
    strength: number;
    /** Whether the material can be shown and laid down yet. No stroke starts before that. */
    ready: boolean;
  } | null;
  onStroke: (moves: StrokeMoves, paint: PaintMoves | null) => void;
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
  const latest = useRef(opts);
  latest.current = opts;

  const start = (at: MapPoint | null, shiftKey: boolean): BrushWork | null => {
    const { heights, bare, under, changes, landforms, way, paint } = opts;
    if (!heights || !bare || !under) return null;
    /** The height that this stroke of Level goes to. */
    let target = 0;
    if (way === "level") {
      const picks = shiftKey || opts.levelHeight === null;
      const there = at && heightOn(heights.words, heights, at);
      if (picks && there !== null) opts.onPickHeight(there);
      const to = picks ? there : opts.levelHeight;
      // Shift only takes the height. Off the ground there is none to go to.
      if (shiftKey || to === null) return null;
      target = to;
    }
    const isDeck = opts.shape.shape === "deck";
    if (isDeck && way !== "level") {
      if (!at) return null;
      const by = way === "raise" ? opts.deck.step : -opts.deck.step;
      target = heightOn(bare.words, bare, at) + by;
    }
    if (paint && !paint.ready) return IDLE;
    const { weathering } = opts;
    if (way === "weather" && !weathering) return IDLE;
    /** How far a sample still has to go, in elmos. */
    const toWear = (at: number) => {
      if (!weathering) return 0;
      const { moves, from } = weathering;
      const before = (from?.[at] ?? 0) - (changes?.[at] ?? 0);
      return (moves[at] + before) / PER_ELMO;
    };
    const stroke = new Stroke(under, changes, bare.words);
    const map = { width: opts.worldWidth, height: opts.worldHeight };
    const paints =
      paint &&
      new PaintStroke(paint.painted, paint.material, paint.strength, map);
    /** The parts that were painted since they were last drawn. */
    let done: HeightRect[] = [];
    /** The last stamp of paint. A stroke lays down no more while the pointer is still. */
    let last = "";
    /** What the view shows of the stroke, with the ramps and paths over it. */
    const shown = landforms.length > 0 ? heights.words.slice() : stroke.words;
    /** The parts of the ground that the stroke moved since they were last drawn. */
    let moved: HeightRect[] = [];
    /** The parts of the ground that the stroke has drawn. */
    const drawn: HeightRect[] = [];

    /** Works on the ground at one place and its copies. */
    const press = (place: MapPoint, time: number, angle: number) => {
      const { radius, way, speed, passes, wear, symmetry, shape } =
        latest.current;
      const { worldWidth, worldHeight } = latest.current;
      const places = brushPlaces(
        brushPlace(place),
        symmetry,
        worldWidth,
        worldHeight,
      );
      const by = speed * time;
      const turned = isRound(shape.shape)
        ? undefined
        : { amounts: amountsOf(shape.shape), angle };
      const rects =
        way === "smooth"
          ? stroke.smooth(places, radius, passes * time, turned)
          : way === "level"
            ? stroke.level(places, radius, target, by, turned)
            : way === "weather"
              ? stroke.weather(places, radius, toWear, wear * time, turned)
              : stroke.stamp(
                  places,
                  radius,
                  way === "raise" ? by : -by,
                  turned,
                );
      for (const rect of rects) addRect(moved, rect);
      const [{ x, z }] = places;
      const stamp = `${x},${z},${angle},${radius}`;
      if (!paints || stamp === last) return;
      last = stamp;
      for (const rect of paints.stamp(places, radius, turned))
        addRect(done, rect);
    };

    /** The cells that this stroke has set, and those of each copy. */
    const cells: DeckCellSet[] = [];
    /** The deck that they are, and that of the copies. */
    let pieces: DeckPiece[] = [];
    /** Sets the ground on squares and their copies. */
    const set = (squares: readonly DeckSquare[]) => {
      const { symmetry, worldWidth, worldHeight, deck, radius } =
        latest.current;
      const copies = symmetryCopies(symmetry, worldWidth, worldHeight);
      let isNew = false;
      const add = (square: DeckSquare, copy: number) => {
        cells[copy] ??= new DeckCellSet();
        if (cells[copy].add(square)) isNew = true;
      };
      for (const square of squares) {
        add(square, 0);
        copies.forEach((copy, n) => {
          const place = copy.at(square);
          if (isLeftOut(place, symmetry, worldWidth, worldHeight)) return;
          // A copy at an angle to the grid goes to the cells nearest to it.
          add(deckSquare(place, radius), n + 1);
        });
      }
      if (!isNew) return;
      const before = pieces;
      pieces = cells.flatMap((own) => deckPieces(own, radius));
      const changed = changedPieces(before, pieces);
      // Level goes from any height to any other, so there is no step for a wall to fit.
      const even = STEP * Math.tan((deck.angle * Math.PI) / 180);
      const fall =
        way === "level"
          ? { straight: even, slant: even / Math.SQRT2 }
          : {
              straight: fallOf(deck.step, deck.angle),
              slant: slantFallOf(deck.step, deck.angle),
            };
      const ways = { up: way !== "lower", down: way !== "raise" };
      for (const rect of stroke.deck(pieces, changed, target, fall, ways))
        addRect(moved, rect);
      for (const rect of paints?.deck(pieces, changed) ?? [])
        addRect(done, rect);
    };

    /** Where a round brush last worked, or Deck. That starts at the press, which a quick hand has
     *  left before the first frame. */
    let from: MapPoint | null = isDeck ? at : null;
    return {
      heightAt: (at) => heightOn(shown, heights, at),
      isAtOnce: isDeck,
      along: (_, to, time) => {
        if (isDeck) {
          const { radius } = latest.current;
          set(deckSquares(from ?? to, to, radius));
          from = to;
          return;
        }
        if (time <= 0) return;
        const start = from ?? to;
        from = to;
        const way = Math.hypot(to.x - start.x, to.z - start.z);
        const spacing = latest.current.radius * ROUND_SPACING;
        const steps = Math.max(1, Math.ceil(way / spacing));
        for (let n = 1; n <= steps; n++) {
          const share = n / steps;
          const x = start.x + (to.x - start.x) * share;
          const z = start.z + (to.z - start.z) * share;
          press({ x, z }, time / steps, 0);
        }
      },
      stamp: ({ at, angle }, time) => {
        if (time > 0) press(at, time, angle);
      },
      show: () => {
        const { handle, heights, landforms } = latest.current;
        for (const rect of moved) {
          addRect(drawn, rect);
          if (!heights) continue;
          if (shown !== stroke.words) {
            for (let z = rect.z0; z < rect.z1; z++) {
              const row = z * heights.width;
              const part = stroke.words.subarray(row + rect.x0, row + rect.x1);
              shown.set(part, row + rect.x0);
            }
            const { minHeight: low, maxHeight: high } = heights;
            layLandforms(shown, heights, { low, high }, landforms, rect);
          }
          handle?.heights?.show(shown, rect);
        }
        moved = [];
        if (paints)
          for (const rect of done) handle?.paint?.show(paints.squares, rect);
        done = [];
      },
      drop: () => {
        const { handle, heights } = latest.current;
        if (heights)
          for (const rect of drawn) handle?.heights?.show(heights.words, rect);
        if (paints) handle?.paint?.drop();
      },
      end: () => {
        const { landforms, bare, onReached, onCovered, onStroke } =
          latest.current;
        onReached(stroke.reached);
        const moves = stroke.moves();
        onCovered(bare && coveredBy(moves, landforms, bare));
        const painted = paints?.moves() ?? null;
        return moves.size > 0 || painted
          ? () => onStroke(moves, painted)
          : null;
      },
    };
  };

  const { heights, bare, under } = opts;
  const painted = opts.paint?.painted;
  const on = useMemo(
    () => (painted ? { heights, painted } : heights),
    [heights, painted],
  );
  useGroundBrush({
    ...opts,
    name: "map-sculpt-brush",
    on,
    ground: heights,
    heightAt: heights && ((at) => heightOn(heights.words, heights, at)),
    picks: opts.way === "level",
    outlineAt:
      opts.shape.shape === "deck"
        ? (at) => deckOutline(deckSquare(at, opts.radius))
        : null,
    canStart: () => !!heights && !!bare && !!under,
    start,
  });
}
