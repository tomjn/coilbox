/**
 * What the author sculpted on the map that is open (issue #7354): the squares the document
 * names, read from the project's `.strokes/`, and the strokes that are still to be written.
 *
 * A stroke shows at once. Its squares are written first and the document changes after, so
 * the document never names a file that is not there. One is written at a time. An undo, a
 * redo or a Clear that comes before that is over waits for its turn among them.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { toBase64 } from "@/lib/base64";
import { errorText } from "@/lib/helpers";
import {
  mcCleanStrokes,
  mcReadStrokes,
  mcWriteStrokes,
  type Squares,
} from "./bindings";
import { strokeFaultText } from "./problems";
import { newSquares, type Resculpted } from "./sculptedEdits";
import {
  type Samples,
  SQUARE,
  type StrokeMoves,
  squareOf,
  withMoves,
  withSquares,
} from "./strokeHeights";

const NONE: Squares = {};
const SQUARE_BYTES = SQUARE * SQUARE * 4;

/** What was read of the document's squares. */
interface Held {
  /** The folder and the size of the map it is of. */
  of: string;
  names: Squares;
  /** Why a square could not be read, by its key. Its values are 0. */
  damaged: Record<string, string>;
  /** The `revision` those were read at. */
  revision: string;
  /** Null while nothing is changed. */
  values: Int32Array | null;
}

const nothing = (of: string, revision: string): Held => ({
  ...{ of, revision, names: {}, damaged: {}, values: null },
});

/** What becomes of the changes on a map. */
export type Remake = (changes: Int32Array, map: Samples) => Resculpted;

type Kind = "undo" | "redo" | "change";

interface Waiting {
  of: string;
  kind: Kind;
  /** What the stroke moves, and nothing for the others. */
  moves: StrokeMoves;
  /** Does it, where it is not a stroke. */
  step?: () => void;
}

/** What still waits once the stroke before it was not kept. The undo that was meant for that
 *  stroke is left out, or it would take back an earlier step, and so is a redo of it. */
function withoutItsUndo(waiting: Waiting[]): Waiting[] {
  // How many are done of the stroke and what came after it, and how many there are.
  let done = 1;
  let all = 1;
  const kept: Waiting[] = [];
  for (const [n, one] of waiting.entries()) {
    if (one.kind === "undo") {
      if (done !== 1) kept.push(one);
      done--;
    } else if (one.kind === "redo") {
      if (done !== 0) kept.push(one);
      if (done < all) done++;
    } else {
      // Nothing can bring the stroke back after this.
      if (done < 1) return [...kept, ...waiting.slice(n)];
      kept.push(one);
      all = ++done;
    }
  }
  return kept;
}

export interface SculptedGround {
  /** How far each height is changed, with the strokes that are not written yet. Null for
   *  not at all. */
  changes: Int32Array | null;
  /** Whether the document's squares have been read. */
  ready: boolean;
  /** Whether a stroke is being written, or something waits for one. */
  saving: boolean;
  /** Whether an undo waits, so that there will be something to redo. */
  undoing: boolean;
  /** The squares that cannot be read, by their keys, with why. */
  damaged: Record<string, string>;
  /** Why the last stroke was not kept. */
  error: string | null;
  /** Adds a stroke, and answers what `changes` is with it. That is another array once
   *  something else is sculpted, as after an undo. */
  add: (moves: StrokeMoves) => Int32Array | null;
  /** Takes everything away. */
  clear: () => void;
  /** Runs `step` once every stroke made before it is in the document, which is at once
   *  where none waits. */
  inTurn: (kind: Kind, step: () => void) => void;
  /**
   * Writes the squares of what `make` makes of all that is sculpted, once every stroke is
   * in the document, and answers their names. The caller changes the document, and has to do
   * that at once: a stroke that ends later would be lost. Null where another map is open now.
   */
  remake: (make: Remake) => Promise<Squares | null>;
}

async function readSquares(folder: string, heights: Squares) {
  const { file, keys, damaged } = await mcReadStrokes({ folder, heights });
  if (keys.length === 0) return { squares: [], damaged };
  const bytes = await (await fetch(mapconvThumbUrl(file))).arrayBuffer();
  if (bytes.byteLength !== keys.length * SQUARE_BYTES)
    throw new Error("the squares in the cache are not those of the project");
  const squares = keys.map((key, n): [string, Int32Array] => [
    key,
    new Int32Array(bytes, n * SQUARE_BYTES, SQUARE * SQUARE),
  ]);
  return { squares, damaged };
}

async function writeSquares(
  folder: string,
  squares: Iterable<[string, Int32Array]>,
) {
  const heights = Object.fromEntries(
    Array.from(squares, ([key, { buffer }]) => [
      key,
      toBase64(new Uint8Array(buffer)),
    ]),
  );
  return (await mcWriteStrokes({ folder, heights })).heights;
}

export function useStrokes({
  folder,
  ready,
  revision,
  strokes,
  samples,
  change,
}: {
  /** The project's folder. */
  folder: string;
  /** The document has been read. */
  ready: boolean;
  /** Moves when the project's files may have changed. */
  revision: string;
  /** The document's squares. */
  strokes: Squares | undefined;
  /** The samples of the map, or null while its size is not known. */
  samples: Samples | null;
  /** Gives the document other squares, as one step for undo. */
  change: (heights: Squares) => void;
}): SculptedGround {
  const of = samples ? `${folder}|${samples.width}x${samples.height}` : "";
  const isReady = ready && folder !== "";
  const now = {
    folder,
    of,
    isReady,
    samples,
    strokes: strokes ?? NONE,
    change,
  };
  const latest = useRef(now);
  latest.current = now;
  const held = useRef<Held>(nothing("", ""));
  const pending = useRef<Waiting[]>([]);
  /** What `held` has with the strokes in `pending`. */
  const shown = useRef<Int32Array | null>(null);
  const busy = useRef(false);
  /** Those who wait until there is nothing left to do. */
  const waiting = useRef<(() => void)[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);

  // The files that nothing names, which undo needed until the project was closed. None is
  // written before that is over, or it could be deleted before the document names it.
  const cleaned = useRef<{ folder: string; done: Promise<unknown> } | null>(
    null,
  );
  useEffect(() => {
    if (!folder || !ready || cleaned.current?.folder === folder) return;
    // They stay until the next time where this fails.
    const done = Promise.resolve()
      .then(() => mcCleanStrokes({ folder }))
      .catch(() => {});
    cleaned.current = { folder, done };
  }, [folder, ready]);

  // Does the next thing there is to do, and is run again when that is over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `turn` says that something ended or was added
  useEffect(() => {
    if (busy.current) return;
    const goOn = () => {
      for (const one of waiting.current.splice(0)) one();
    };
    if (!folder || !ready || !samples) {
      goOn();
      return;
    }
    if (held.current.of !== of) {
      held.current = nothing(of, revision);
      pending.current = pending.current.filter((one) => one.of === of);
      shown.current = null;
    }
    const [first] = pending.current;
    if (first?.step) {
      pending.current = pending.current.slice(1);
      first.step();
      setTurn((n) => n + 1);
      return;
    }
    const want = strokes ?? NONE;
    const { names, damaged } = held.current;
    const again = held.current.revision !== revision;
    const stale = [
      ...Object.keys(want).filter(
        (key) => names[key] !== want[key] || (again && key in damaged),
      ),
      ...Object.keys(names).filter((key) => !(key in want)),
    ];
    const run = (work: () => Promise<void>) => {
      busy.current = true;
      void work().finally(() => {
        busy.current = false;
        setTurn((n) => n + 1);
      });
    };
    const isOpen = () => latest.current.of === of;
    const show = () => {
      shown.current = withMoves(
        held.current.values,
        pending.current.map((one) => one.moves),
        samples,
      );
    };

    const read = async () => {
      const asked = Object.fromEntries(
        stale.filter((key) => key in want).map((key) => [key, want[key]]),
      );
      const found = !Object.keys(asked).length
        ? { squares: [], damaged: {} }
        : await readSquares(folder, asked).catch((e: unknown) => ({
            squares: [],
            damaged: Object.fromEntries(
              Object.keys(asked).map((key) => [key, errorText(e)]),
            ),
          }));
      if (!isOpen()) return;
      const kept = Object.entries(damaged).filter(
        ([key]) => key in want && !stale.includes(key),
      );
      held.current = {
        of,
        revision,
        names: want,
        damaged: { ...Object.fromEntries(kept), ...found.damaged },
        values: !Object.keys(want).length
          ? null
          : withSquares(
              held.current.values,
              [
                ...stale.map((key): [string, null] => [key, null]),
                ...found.squares,
              ],
              samples,
            ),
      };
      show();
    };

    const write = async () => {
      const [one] = pending.current;
      const values = withMoves(held.current.values, [one.moves], samples);
      const keys = [...one.moves.keys()];
      const squares = keys.map((key): [string, Int32Array] => [
        key,
        squareOf(values, key, samples),
      ]);
      try {
        await cleaned.current?.done;
        const written = await writeSquares(folder, squares);
        // Taken away meanwhile.
        if (!isOpen() || pending.current[0] !== one) return;
        const there = latest.current.strokes;
        // Other squares meanwhile. The stroke is worked out again on those.
        if (keys.some((key) => there[key] !== want[key])) return;
        const named = (squares: Squares) => {
          const next = { ...squares };
          for (const key of keys) {
            const name = written[key];
            if (name) next[key] = name;
            else delete next[key];
          }
          return next;
        };
        const unread = Object.entries(held.current.damaged);
        held.current = {
          ...held.current,
          names: named(held.current.names),
          damaged: Object.fromEntries(
            unread.filter(([key]) => !one.moves.has(key)),
          ),
          values,
        };
        pending.current = pending.current.slice(1);
        latest.current.change(named(there));
      } catch (e) {
        if (!isOpen() || pending.current[0] !== one) return;
        pending.current = withoutItsUndo(pending.current.slice(1));
        show();
        setError(errorText(e));
      }
    };

    if (stale.length > 0) run(read);
    else if (pending.current.length > 0) run(write);
    else goOn();
  }, [folder, ready, of, samples, revision, strokes, turn]);

  const add = useCallback(
    (moves: StrokeMoves) => {
      if (!samples || moves.size === 0) return shown.current;
      pending.current = [...pending.current, { of, kind: "change", moves }];
      shown.current = withMoves(shown.current, [moves], samples);
      setError(null);
      setTurn((n) => n + 1);
      return shown.current;
    },
    [of, samples],
  );
  const inTurn = useCallback((kind: Kind, step: () => void) => {
    const { of } = latest.current;
    if (!pending.current.some((one) => one.of === of)) {
      step();
      return;
    }
    const one = { of, kind, moves: new Map(), step };
    pending.current = [...pending.current, one];
    setTurn((n) => n + 1);
  }, []);
  const clear = useCallback(() => {
    setError(null);
    inTurn("change", () => latest.current.change(NONE));
  }, [inTurn]);
  const remake = useCallback(async (make: Remake) => {
    const { folder, of, isReady } = latest.current;
    // There is no document to change.
    if (!isReady) return NONE;
    for (;;) {
      await new Promise<void>((resolve) => {
        waiting.current.push(resolve);
        setTurn((n) => n + 1);
      });
      const { samples, strokes } = latest.current;
      const isOpen = () => latest.current.isReady && latest.current.of === of;
      if (!isOpen() || !samples) return null;
      const { values, damaged } = held.current;
      const fault = strokeFaultText(damaged);
      if (fault) throw new Error(fault);
      if (!values) return NONE;
      const { kept, changed } = newSquares(
        { changes: values, map: samples, names: strokes },
        make(values, samples),
      );
      const written: Record<string, string | null> = {};
      if (changed.size > 0) {
        await cleaned.current?.done;
        Object.assign(written, await writeSquares(folder, changed));
      }
      if (!isOpen()) return null;
      // A stroke or an undo meanwhile. A stroke is in `held` before the document is drawn.
      if (
        pending.current.length > 0 ||
        held.current.values !== values ||
        latest.current.strokes !== strokes
      )
        continue;
      const names = Object.entries(written).flatMap(([key, name]) =>
        name ? [[key, name]] : [],
      );
      return { ...kept, ...Object.fromEntries(names) };
    }
  }, []);

  const isRead = held.current.of === of;
  return {
    changes: isRead ? shown.current : null,
    ready: !strokes || (isRead && Object.keys(held.current.names).length > 0),
    saving: isRead && pending.current.length > 0,
    undoing: isRead && pending.current.some((one) => one.kind === "undo"),
    damaged: isRead ? held.current.damaged : NONE,
    error,
    ...{ add, clear, inTurn, remake },
  };
}
