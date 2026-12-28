import { contentReplayAnalysisEvents } from "./bindings";
import type { LogEvent } from "./replayAnalysisEvents";

/**
 * One read of an analysis's events for the whole page (#1160).
 *
 * The recorded events table reads every kind when it is opened, and the map's
 * layers read the kinds they draw. Both ask here, so a kind that has been read
 * is not read again, and a map layer asked after the table was opened is
 * answered from the table's read. An analysis is named by its game id and the
 * time it was run, so a newer run is a new read.
 */

/** An event and where it is in the whole log. */
interface Line {
  event: LogEvent;
  position: number;
}

interface Entry {
  all?: Promise<LogEvent[]>;
  kinds: Map<string, Promise<Line[]>>;
}

const entries = new Map<string, Entry>();

function entryFor(gameId: string, analysedAtMs: number): Entry {
  const key = `${gameId}\n${analysedAtMs}`;
  let entry = entries.get(key);
  if (!entry) {
    // Only the analysis being looked at is kept. A match's events can be large,
    // and the page asks for one replay at a time.
    entries.clear();
    entry = { kinds: new Map() };
    entries.set(key, entry);
  }
  return entry;
}

/**
 * The events of an analysis, of `kinds` or of every kind when `kinds` is null,
 * in the order the logger wrote them. The frame does not give that order: an
 * upgraded unit's destroyed, replaced and created lines can share one.
 * A read that fails is forgotten, so asking again tries again.
 */
export function readReplayEvents(
  gameId: string,
  analysedAtMs: number,
  kinds: readonly string[] | null,
): Promise<LogEvent[]> {
  const entry = entryFor(gameId, analysedAtMs);
  if (kinds === null) {
    if (!entry.all) {
      const read = contentReplayAnalysisEvents({ gameId }).then(
        (res) => res.events as LogEvent[],
      );
      entry.all = read;
      read.catch(() => {
        if (entry.all === read) entry.all = undefined;
      });
    }
    return entry.all;
  }

  const wanted = new Set(kinds);
  if (entry.all) {
    return entry.all.then((events) => events.filter((e) => wanted.has(e.kind)));
  }
  const missing = kinds.filter((k) => !entry.kinds.has(k));
  if (missing.length > 0) {
    const read = contentReplayAnalysisEvents({ gameId, kinds: missing }).then(
      (res) =>
        (res.events as LogEvent[]).map((event, i) => ({
          event,
          position: res.positions[i],
        })),
    );
    for (const kind of missing) {
      const own = read.then((lines) =>
        lines.filter((line) => line.event.kind === kind),
      );
      entry.kinds.set(kind, own);
      own.catch(() => {
        if (entry.kinds.get(kind) === own) entry.kinds.delete(kind);
      });
    }
  }
  return Promise.all(kinds.map((k) => entry.kinds.get(k) ?? [])).then((parts) =>
    parts
      .flat()
      .sort((a, b) => a.position - b.position)
      .map((line) => line.event),
  );
}

/** For tests: forget every read. */
export function resetReplayEventReadsForTests(): void {
  entries.clear();
}
