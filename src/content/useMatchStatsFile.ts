import { useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import { describeError } from "@/i18n/uiError";
import type { MatchStats, MatchStatsUnavailable } from "./bindings";
import { contentReplayMatchStats } from "./bindings";
import { TIME_PARAM, useMatchClock, useMatchFrameValue } from "./useMatchClock";

type Answer =
  | { stats: MatchStats; unavailable: null }
  | { stats: null; unavailable: MatchStatsUnavailable };

/**
 * Answers kept until a run changes the store, so the panels reading one
 * replay's file share one read. A replay with no file is asked again on the
 * next visit, since it may be analysed while the page is open.
 */
const answers = new Map<string, Promise<Answer>>();
/** Goes up each time the answers are forgotten, so mounted readers ask again. */
let generation = 0;
const listeners = new Set<() => void>();

function loadStats(gameId: string): Promise<Answer> {
  let held = answers.get(gameId);
  if (!held) {
    const asked = contentReplayMatchStats({ gameId });
    held = asked;
    answers.set(gameId, asked);
    const forget = () => {
      if (answers.get(gameId) === asked) answers.delete(gameId);
    };
    asked.then((a) => {
      if (!a.stats) forget();
    }, forget);
  }
  return held;
}

/**
 * Forget every kept answer and make each mounted reader ask again (#5710).
 * Called when an analysis run stores an analysis or a track, since the next
 * call then makes a newer file.
 */
export function forgetMatchStatsFiles(): void {
  answers.clear();
  generation++;
  for (const listener of listeners) listener();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const readGeneration = () => generation;

/**
 * A replay's match stats file (#5638), by its game id. Pass null to fetch
 * nothing. A missing or older file is worked out inside the call, which can take
 * a moment, so `loading` is true until it answers.
 */
export function useMatchStatsFile(gameId: string | null) {
  const [settled, setSettled] = useState<{
    gameId: string;
    answer: Answer | null;
    error: string | null;
  } | null>(null);
  const asked = useSyncExternalStore(subscribe, readGeneration, readGeneration);

  // biome-ignore lint/correctness/useExhaustiveDependencies: asked is the trigger to read again after a run, not read in the body. The old answer stays on screen until the new one comes.
  useEffect(() => {
    if (gameId === null) return;
    let cancelled = false;
    loadStats(gameId)
      .then((answer) => {
        if (!cancelled) setSettled({ gameId, answer, error: null });
      })
      .catch((e) => {
        if (!cancelled)
          setSettled({ gameId, answer: null, error: describeError(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [gameId, asked]);

  const current = gameId !== null && settled?.gameId === gameId;
  const unavailable = current ? settled.answer?.unavailable : null;
  return {
    stats: current ? (settled.answer?.stats ?? null) : null,
    // Translated when it is shown, so it follows a change of language.
    unavailable: unavailable
      ? { ...unavailable, message: describeError(unavailable.message) }
      : null,
    loading: gameId !== null && !current,
    error: current ? settled.error : null,
  };
}

/**
 * The frame a table of match stats shows: the match clock's, at the start of
 * its second, so playback renders the table once for each second of match time.
 * The clock's last frame is shown as it is, so the end of the match counts.
 *
 * Before anybody has given the clock a time, which is when the address has no
 * time, nothing is playing and nothing is being dragged, this is null, and the
 * table shows the whole match.
 */
export function useStatsFrame(): number | null {
  const { range, playback, clock, settled } = useMatchClock();
  const [params] = useSearchParams();
  const hasTime = params.has(TIME_PARAM);
  const frame = useMatchFrameValue((at) => {
    const moving =
      playback.getSnapshot().playing || clock.frame !== settled.get();
    if (!hasTime && !moving) return null;
    return secondFrame(range, at);
  });
  return frame;
}

/** The first frame of the second `frame` is in, or the range's last frame. */
export function secondFrame(
  range: { firstFrame: number; lastFrame: number; framesPerSecond: number },
  frame: number,
): number {
  if (frame >= range.lastFrame) return range.lastFrame;
  const second = Math.floor((frame - range.firstFrame) / range.framesPerSecond);
  return range.firstFrame + Math.max(0, second) * range.framesPerSecond;
}
