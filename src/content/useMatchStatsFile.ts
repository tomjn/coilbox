import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { describeError } from "@/i18n/uiError";
import type { MatchStats, MatchStatsUnavailable } from "./bindings";
import { contentReplayMatchStats } from "./bindings";
import { TIME_PARAM, useMatchClock, useMatchFrameValue } from "./useMatchClock";

type Answer =
  | { stats: MatchStats; unavailable: null }
  | { stats: null; unavailable: MatchStatsUnavailable };

/**
 * Answers kept for the session, so the panels reading one replay's file share
 * one read. Only a file is kept: a replay with none may be analysed while the
 * page is open, so the next visit asks again.
 */
const answers = new Map<string, Promise<Answer>>();

function loadStats(gameId: string): Promise<Answer> {
  let held = answers.get(gameId);
  if (!held) {
    held = contentReplayMatchStats({ gameId });
    answers.set(gameId, held);
    held.then(
      (a) => {
        if (!a.stats) answers.delete(gameId);
      },
      () => answers.delete(gameId),
    );
  }
  return held;
}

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
  }, [gameId]);

  const current = gameId !== null && settled?.gameId === gameId;
  return {
    stats: current ? (settled.answer?.stats ?? null) : null,
    unavailable: current ? (settled.answer?.unavailable ?? null) : null,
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
