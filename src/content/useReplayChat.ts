import { useEffect, useState } from "react";
import {
  type ChatLine,
  contentDemoChat,
  type ReplayDrawing,
  type TimelineEvent,
} from "./bindings";
import type { Award } from "./matchStatsAwards";

interface ChatRead {
  messages: ChatLine[];
  incomplete: boolean;
  events: TimelineEvent[];
  awards: Award[];
  drawings: ReplayDrawing[];
}

/**
 * Reads in flight, so two asks for one replay at the same moment (React's
 * development double effect, or two surfaces) share one walk of the stream. An
 * entry goes once it settles, so a later visit reads again.
 */
const inFlight = new Map<string, Promise<ChatRead>>();

const NO_EVENTS: TimelineEvent[] = [];
const NO_AWARDS: Award[] = [];
const NO_DRAWINGS: ReplayDrawing[] = [];

function readChat(replayPath: string): Promise<ChatRead> {
  let held = inFlight.get(replayPath);
  if (!held) {
    held = contentDemoChat({ replayPath });
    inFlight.set(replayPath, held);
    const clear = () => inFlight.delete(replayPath);
    held.then(clear, clear);
  }
  return held;
}

/**
 * A replay's chat and system lines, its timeline events, its recorded awards
 * and what its players drew on the map,
 * read once when the replay is shown. All come from the one command, so one walk
 * of the stream serves them. The
 * result is keyed on the path it was read for, so another replay shows nothing
 * of it, and an answer that arrives after the path moved on is dropped.
 */
export function useReplayChat(replayPath: string) {
  const [read, setRead] = useState<{
    path: string;
    failed: boolean;
    data: ChatRead | null;
  } | null>(null);

  useEffect(() => {
    // An empty path is a page that has no replay file yet: nothing to read.
    if (!replayPath) return;
    let cancelled = false;
    readChat(replayPath).then(
      (data) => {
        if (!cancelled) setRead({ path: replayPath, failed: false, data });
      },
      () => {
        if (!cancelled) setRead({ path: replayPath, failed: true, data: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [replayPath]);

  const current = read?.path === replayPath ? read : null;
  return {
    loading: current === null,
    failed: current?.failed ?? false,
    messages: current?.data?.messages ?? null,
    incomplete: current?.data?.incomplete ?? false,
    events: current?.data?.events ?? NO_EVENTS,
    awards: current?.data?.awards ?? NO_AWARDS,
    drawings: current?.data?.drawings ?? NO_DRAWINGS,
  };
}
