/**
 * The weathering of the ground that is open (issue #7425), for the Weather way of the Sculpt
 * tool: worked out in a worker once the ground has sat still, for the brush to move the ground
 * towards, and the preview of all of it on the whole map.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { layLandforms } from "./landforms";
import type { Landform } from "./mapDoc";
import { type Heights, heightsOf, sentHeights } from "./playability";
import { weatherOffThread } from "./playabilityJobs";
import {
  layChanges,
  SQUARE,
  type StrokeMoves,
  squareOf,
} from "./strokeHeights";
import type { Symmetry } from "./symmetry";
import type { SquareOwners } from "./tileGround";

/** How far each height moves, in 1/64 of an elmo, from the changes there were then. */
export interface Weathering {
  moves: Int32Array;
  from: Int32Array | null;
}

interface Made extends Weathering {
  /** What it was worked out of. */
  bare: Heights;
  under: Heights;
  tiles: SquareOwners | null;
  symmetry: Symmetry;
}

/** Whether two grounds have the same heights. */
const isSame = (a: Heights, b: Heights) =>
  a === b ||
  (a.minHeight === b.minHeight &&
    a.maxHeight === b.maxHeight &&
    a.words.length === b.words.length &&
    a.words.every((word, at) => word === b.words[at]));

export interface WeatherState {
  /** What the brush moves the ground towards, or null while that is worked out. */
  weathering: Weathering | null;
  /** Whether the weathering of the ground as it is now is being worked out. */
  busy: boolean;
  /** Why it could not be. */
  error: string | null;
  /** Whether the preview is asked for, also before it is there. */
  asked: boolean;
  /** The ground with all of it weathered. */
  preview: Heights | null;
  show: () => void;
  keep: () => void;
  cancel: () => void;
  /** Says what the changes are after a stroke of Weather. */
  onWeathered: (changes: Int32Array | null) => void;
}

export function useWeather({
  on,
  ground: { bare, under },
  changes,
  landforms,
  tiles,
  symmetry,
  strength,
  add,
}: {
  /** Whether Weather is chosen and the ground can be sculpted. */
  on: boolean;
  /** The ground without the ramps and paths, and without what was sculpted too. */
  ground: { bare: Heights | null; under: Heights | null };
  changes: Int32Array | null;
  landforms: readonly Landform[];
  /** Which squares show a terrain tile, or null without tiles. */
  tiles: SquareOwners | null;
  /** What it is copied by. */
  symmetry: Symmetry;
  /** How much of it the whole map gets, from 1 to 100. */
  strength: number;
  add: (moves: StrokeMoves) => void;
}): WeatherState {
  const [made, setMade] = useState<Made | null>(null);
  /** Why it could not be worked out, and of what. */
  const [failed, setFailed] = useState<
    (Pick<Made, "bare" | "tiles" | "symmetry"> & { why: string }) | null
  >(null);
  /** The ground that the preview is asked for. */
  const [askedOf, setAskedOf] = useState<Heights | null>(null);
  /** The changes that strokes of Weather alone made of those it was worked out of. */
  const [followed, setFollowed] = useState<{
    made: Made;
    changes: Int32Array | null;
  } | null>(null);

  const isFor = made?.tiles === tiles && made?.symmetry === symmetry;
  const isExact = made !== null && isFor && made.bare === bare;
  const error =
    failed?.bare === bare &&
    failed?.tiles === tiles &&
    failed?.symmetry === symmetry
      ? failed.why
      : null;

  const latest = useRef({ changes, under });
  latest.current = { changes, under };
  const needed = on && bare !== null && !isExact && error === null;
  useEffect(() => {
    if (!needed || !bare) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const { changes: from, under } = latest.current;
      if (!under) return;
      weatherOffThread(
        { heights: sentHeights(bare), tiles, symmetry },
        abort.signal,
      )
        .then((moves) => {
          if (abort.signal.aborted) return;
          setMade({ moves, from, bare, under, tiles, symmetry });
        })
        .catch((e: unknown) => {
          if (abort.signal.aborted) return;
          setFailed({ bare, tiles, symmetry, why: errorText(e) });
          setAskedOf(null);
        });
    }, HEIGHTS_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [needed, bare, tiles, symmetry]);

  // A large map takes seconds. The brush goes on towards the last one meanwhile, unless
  // something else changed the ground too.
  const isFollowed = useMemo(
    () =>
      made !== null &&
      followed?.made === made &&
      followed.changes === changes &&
      under !== null &&
      isSame(made.under, under),
    [made, followed, changes, under],
  );

  useEffect(() => {
    if (!on) setAskedOf(null);
  }, [on]);
  const asked = on && askedOf !== null && askedOf === bare;

  const moves = isExact && asked ? made.moves : null;
  const scaled = useMemo(
    () => moves?.map((move) => Math.round((move * strength) / 100)) ?? null,
    [moves, strength],
  );
  const preview = useMemo(() => {
    if (!scaled || !under) return null;
    const { width, height, minHeight: low, maxHeight: high } = under;
    // As the ground is laid once it is kept, or it would be rounded twice.
    const all = changes ? scaled.map((move, at) => move + changes[at]) : scaled;
    const words = layChanges(under.words, all, low, high);
    layLandforms(words, under, { low, high }, landforms);
    return heightsOf({ words, width, height }, low, high);
  }, [scaled, under, changes, landforms]);

  const show = useCallback(() => {
    setFailed(null);
    setAskedOf(bare);
  }, [bare]);
  const cancel = useCallback(() => setAskedOf(null), []);
  const keep = () => {
    if (!scaled || !under) return;
    const { width, height } = under;
    const squares = new Map<string, Int32Array>();
    for (let row = 0; row * SQUARE < height; row++)
      for (let column = 0; column * SQUARE < width; column++) {
        const key = `${column},${row}`;
        const square = squareOf(scaled, key, under);
        if (square.some((move) => move !== 0)) squares.set(key, square);
      }
    setAskedOf(null);
    add(squares);
  };
  const onWeathered = (after: Int32Array | null) => {
    if (made) setFollowed({ made, changes: after });
  };
  return {
    weathering: made && isFor && (isExact || isFollowed) ? made : null,
    ...{ busy: needed, error, asked, preview },
    ...{ show, keep, cancel, onWeathered },
  };
}
