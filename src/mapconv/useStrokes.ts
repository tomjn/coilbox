/**
 * What the author sculpted (issue #7354) and painted (#7360) on the map that is open: the
 * squares the document names, and where the rules of Automatic ground are kept off (#7359), read from the project's `.strokes/`, and the strokes that are
 * still to be written.
 *
 * A stroke shows at once. Its squares are written first and the document changes after, so
 * the document never names a file that is not there. One is written at a time. An undo, a
 * redo or a Clear that comes before that is over waits for its turn among them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { toBase64 } from "@/lib/base64";
import { errorText } from "@/lib/helpers";
import {
  mcCleanStrokes,
  mcReadStrokes,
  mcWriteStrokes,
  type Squares,
  type StrokeKind,
} from "./bindings";
import {
  featuresOffAs,
  inWholeSquares,
  NO_PAINT,
  orderWith,
  type Painted,
  type PaintMoves,
  type PaintSquares,
  PROTECTED,
  protectedAs,
  rulesOffAs,
  withPaint,
} from "./groundPaint";
import {
  STROKE_KINDS as KINDS,
  type MapDoc,
  type Material,
  type Strokes,
} from "./mapDoc";
import { strokesOnto } from "./materialEdits";
import { groundFaultText } from "./problems";
import { newSquares, type Resculpted } from "./sculptedEdits";
import {
  type Samples,
  type StrokeMoves,
  squareOf,
  withMoves,
  withSquares,
} from "./strokeHeights";
import { useCleanedFolder } from "./useCleanedFolder";

const NONE: Squares = {};
const NO_MOVES: StrokeMoves = new Map();
const NO_ORDER: readonly string[] = [];

/** Something for each kind. */
const forKinds = <T>(make: (of: StrokeKind) => T): Record<StrokeKind, T> => ({
  heights: make("heights"),
  paint: make("paint"),
  rulesOff: make("rulesOff"),
  featuresOff: make("featuresOff"),
  protected: make("protected"),
});

/** Squares of every kind in one list, by "kind column,row". */
type All = Record<string, string>;
const named = (of: string, key: string) => `${of} ${key}`;
const allOf = (strokes: Strokes): All =>
  Object.fromEntries(
    KINDS.flatMap((of) =>
      Object.entries(strokes[of] ?? NONE).map(([key, name]) => [
        named(of, key),
        name,
      ]),
    ),
  );
/** Those of one kind, by their keys. */
const only = (of: StrokeKind, all: Readonly<Record<string, string>>): Squares =>
  Object.fromEntries(
    Object.entries(all).flatMap(([one, value]) => {
      const [kind, key] = one.split(" ");
      return kind === of ? [[key, value]] : [];
    }),
  );
export const hasAny = (squares: Squares | undefined) =>
  Object.keys(squares ?? NONE).length > 0;
const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, n) => id === b[n]);

/** The ground that the strokes made. */
interface Ground {
  /** How far each height is changed. Null while none is. */
  heights: Int32Array | null;
  paint: Painted;
  /** Where the rules are kept off. */
  rulesOff: PaintSquares;
  /** Where the rules of Automatic features are. */
  featuresOff: PaintSquares;
  /** The ground that can never be deformed. */
  protected: PaintSquares;
}
const BARE: Ground = {
  ...{ heights: null, paint: NO_PAINT },
  ...{ rulesOff: NO_PAINT.squares, featuresOff: NO_PAINT.squares },
  protected: NO_PAINT.squares,
};

/** What was read of the document's squares. */
interface Held {
  /** The folder and the size of the map it is of. */
  of: string;
  names: All;
  /** Why a square could not be read, by its name in `names`. It is as if it were not there. */
  damaged: Record<string, string>;
  /** The `revision` those were read at. */
  revision: string;
  ground: Ground;
}

const nothing = (of: string, revision: string): Held => ({
  ...{ of, revision, names: {}, damaged: {}, ground: BARE },
});

/** What a stroke makes of the document's strokes. What it leaves out stays as it is. */
export interface NewStrokes {
  heights?: Squares;
  /** The paint, and the material that the stroke laid down, or null for none. */
  painted?: { squares: Squares; order: string[]; material: Material | null };
  rulesOff?: Squares;
  featuresOff?: Squares;
  protected?: Squares;
  /** What else the document gets in the same step. */
  also?: (doc: MapDoc) => MapDoc;
}

/** A stroke of paint, with its material as the project has it. */
export interface PaintLaid {
  moves: PaintMoves;
  material: Material | null;
}

/** What becomes of the ground of a map. */
export interface Remake {
  /** Of how far each height is changed. */
  heights: (changes: Int32Array, map: Samples) => Resculpted;
  /** Of the squares of paint, and of those where the rules are kept off. One that stays as it
   *  is has to be the same array, or it is written again. */
  bytes: (squares: PaintSquares) => PaintSquares;
}
/** The names of the squares of every kind. */
export type Remade = Record<StrokeKind, Squares>;

type StepKind = "undo" | "redo" | "change";

interface Waiting {
  of: string;
  /** The folder and the size of the map that it was made on. */
  folder: string;
  samples: Samples;
  kind: StepKind;
  /** What the stroke moves, and nothing for the others. */
  moves: StrokeMoves;
  /** What it paints. */
  paint?: PaintLaid;
  /** Where it keeps a rule off, or lets it back in. */
  rules?: PaintMoves;
  /** The same of the rules of Automatic features. */
  features?: PaintMoves;
  /** Where it protects the ground, or stops that. */
  protect?: PaintMoves;
  /** What else the document gets with it. It shows once the stroke has been written. */
  also?: NewStrokes["also"];
  /** Does it, where it is not a stroke. */
  step?: () => void;
}

/** The ground with what waits on it. */
function withWaiting(
  ground: Ground,
  waiting: readonly Waiting[],
  map: Samples,
): Ground {
  const heights = withMoves(
    ground.heights,
    waiting.map((one) => one.moves).filter((moves) => moves.size > 0),
    map,
  );
  let { paint, rulesOff, featuresOff } = ground;
  let kept = ground.protected;
  for (const one of waiting) {
    if (one.paint) paint = withPaint(paint, one.paint.moves);
    if (one.rules)
      rulesOff = withPaint(rulesOffAs(rulesOff), one.rules).squares;
    if (one.features)
      featuresOff = withPaint(featuresOffAs(featuresOff), one.features).squares;
    if (one.protect) kept = withPaint(protectedAs(kept), one.protect).squares;
  }
  return { heights, paint, rulesOff, featuresOff, protected: kept };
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
  /** Whether the document's squares of heights have been read. */
  ready: boolean;
  /** The paint, with the strokes that are not written yet. */
  painted: Painted;
  /** Whether the document's squares of paint have been read. */
  paintReady: boolean;
  /** Where the rules are kept off, with the strokes that are not written yet. */
  rulesOff: PaintSquares;
  /** Whether the document's squares of that have been read. */
  rulesReady: boolean;
  /** The same of the rules of Automatic features. */
  featuresOff: PaintSquares;
  featuresReady: boolean;
  /** The same of the ground that can never be deformed. */
  protected: PaintSquares;
  protectedReady: boolean;
  /** Whether a stroke is being written, or something waits for one. */
  saving: boolean;
  /** Whether an undo waits, so that there will be something to redo. */
  undoing: boolean;
  /** The squares of heights that cannot be read, by their keys, with why. */
  damaged: Record<string, string>;
  /** Those of paint. */
  paintDamaged: Record<string, string>;
  /** Those of where the rules are kept off. */
  rulesDamaged: Record<string, string>;
  /** And of the rules of Automatic features. */
  featuresDamaged: Record<string, string>;
  /** And of the ground that can never be deformed. */
  protectedDamaged: Record<string, string>;
  /** Why the last stroke was not kept. */
  error: string | null;
  /** Adds a stroke, which can lay down paint and change more of the document in the same step
   *  too, and answers what `changes` is with it. That is another array once something else is
   *  sculpted, as after an undo. */
  add: (
    moves: StrokeMoves,
    paint?: PaintLaid,
    also?: NewStrokes["also"],
  ) => Int32Array | null;
  /** Adds a stroke of paint. */
  paint: (stroke: PaintLaid) => void;
  /** Adds a stroke that keeps a rule off or lets it back in, or that protects ground or stops
   *  that. */
  keepOff: (moves: PaintMoves) => void;
  /** Takes away all that was sculpted. */
  clear: () => void;
  /** Runs `step` once every stroke made before it is in the document, which is at once
   *  where none waits. */
  inTurn: (kind: StepKind, step: () => void) => void;
  /** Answers once every stroke is in the document, or was not kept. */
  settled: () => Promise<void>;
  /**
   * Writes the squares of what `make` makes of all that is sculpted and painted, once every
   * stroke is in the document, and answers their names. The caller changes the document, and has to do
   * that at once: a stroke that ends later would be lost. Null where another map is open now.
   */
  remake: (make: Remake) => Promise<Remade | null>;
}

/** The squares of `asked`, by their names in it, and why some cannot be read. */
async function readSquares(folder: string, asked: All) {
  const { file, squares, damaged } = await mcReadStrokes({
    folder,
    ...Object.fromEntries(
      KINDS.map((of) => [of, only(of, asked)]).filter(([, one]) =>
        hasAny(one as Squares),
      ),
    ),
  });
  const faults = Object.fromEntries(
    damaged.map(({ of, key, why }) => [named(of, key), why]),
  );
  const read = new Map<string, ArrayBuffer>();
  if (squares.length === 0) return { read, damaged: faults };
  const all = await (await fetch(mapconvThumbUrl(file))).arrayBuffer();
  let at = 0;
  for (const { of, key, bytes } of squares) {
    read.set(named(of, key), all.slice(at, at + bytes));
    at += bytes;
  }
  if (at !== all.byteLength)
    throw new Error("the squares in the cache are not those of the project");
  return { read, damaged: faults };
}

/** Squares with their values by their keys. Null stands for one with nothing in it. */
type Values = Iterable<[string, Uint8Array | Int32Array | null]>;
type Names = Record<string, string | null>;

/** Writes squares and answers their names, where one with nothing in it has none. */
async function writeSquares(
  folder: string,
  values: { [kind in StrokeKind]?: Values },
): Promise<Record<StrokeKind, Names>> {
  const names = forKinds((): Names => ({}));
  const texts: { [kind in StrokeKind]?: Squares } = {};
  for (const of of KINDS)
    for (const [key, square] of values[of] ?? []) {
      names[of][key] = null;
      if (!square) continue;
      const { buffer, byteOffset, byteLength } = square;
      const text = toBase64(new Uint8Array(buffer, byteOffset, byteLength));
      texts[of] = { ...texts[of], [key]: text };
    }
  if (!KINDS.some((of) => hasAny(texts[of]))) return names;
  const written = await mcWriteStrokes({ folder, ...texts });
  return forKinds((of) => ({ ...names[of], ...written[of] }));
}

/** The most bytes of squares that are written at once where there can be many. Turning 64 MB
 *  into text holds the page for a second. */
const BATCH = 4 * 1024 * 1024;

/** {@link writeSquares} in as many calls as there are batches. */
async function writeInParts(
  folder: string,
  values: { [kind in StrokeKind]?: Values },
): Promise<Record<StrokeKind, Names>> {
  const names = forKinds((): Names => ({}));
  const none = () =>
    forKinds((): [string, Uint8Array | Int32Array | null][] => []);
  let batch = none();
  let bytes = 0;
  const write = async () => {
    const written = await writeSquares(folder, batch);
    for (const of of KINDS) Object.assign(names[of], written[of]);
    batch = none();
    bytes = 0;
  };
  for (const of of KINDS)
    for (const one of values[of] ?? []) {
      const size = one[1]?.byteLength ?? 0;
      if (bytes > 0 && bytes + size > BATCH) await write();
      batch[of].push(one);
      bytes += size;
    }
  await write();
  return names;
}

/** The names of squares of every kind, of which `changed` are written first. */
async function writeAll(
  folder: string,
  kept: Remade,
  changed: { [kind in StrokeKind]: Map<string, Uint8Array | Int32Array> },
): Promise<Remade> {
  const written = await writeInParts(folder, changed);
  return forKinds((of) => renamed(kept[of], written[of]));
}

/** `squares` with other names for some of them. Null takes one out. */
function renamed(squares: Squares, names: Names) {
  const next = { ...squares };
  for (const [key, name] of Object.entries(names)) {
    if (name) next[key] = name;
    else delete next[key];
  }
  return next;
}

/** What of the document's squares has to be read again. */
function staleIn(held: Held, strokes: Strokes, revision: string) {
  const want = allOf(strokes);
  const order = strokes.order ?? NO_ORDER;
  const { names, damaged, ground } = held;
  const again = held.revision !== revision;
  const stale = [
    ...Object.keys(want).filter(
      (key) => names[key] !== want[key] || (again && key in damaged),
    ),
    ...Object.keys(names).filter((key) => !(key in want)),
  ];
  // With paint alone: what is said of the order without it does not count.
  const otherOrder =
    hasAny(strokes.paint) && !sameOrder(ground.paint.order, order);
  return {
    want,
    order,
    stale,
    otherOrder,
    any: stale.length > 0 || otherOrder,
  };
}

/** `held` with what is stale in it read again. */
async function readHeld(
  folder: string,
  held: Held,
  strokes: Strokes,
  { revision, samples }: { revision: string; samples: Samples },
): Promise<Held> {
  const { want, order, stale, otherOrder } = staleIn(held, strokes, revision);
  const { of, damaged, ground } = held;
  const asked = Object.fromEntries(
    stale.filter((key) => key in want).map((key) => [key, want[key]]),
  );
  const found = !hasAny(asked)
    ? { read: new Map<string, ArrayBuffer>(), damaged: {} }
    : await readSquares(folder, asked).catch((e: unknown) => ({
        read: new Map<string, ArrayBuffer>(),
        damaged: Object.fromEntries(
          Object.keys(asked).map((one) => [one, errorText(e)]),
        ),
      }));
  const kept = Object.entries(damaged).filter(
    ([one]) => one in want && !stale.includes(one),
  );
  const staleOf = (of: StrokeKind) =>
    stale.flatMap((one): [string, ArrayBuffer | undefined][] => {
      const [kind, key] = one.split(" ");
      return kind === of ? [[key, found.read.get(one)]] : [];
    });
  const heights = staleOf("heights");
  /** The squares of bytes with those that were read. */
  const bytesOf = (
    of: Exclude<StrokeKind, "heights">,
    before: PaintSquares,
  ) => {
    const read = staleOf(of);
    if (read.length === 0) return before;
    const squares = new Map(before);
    for (const [key, bytes] of read) {
      if (bytes) squares.set(key, new Uint8Array(bytes));
      else squares.delete(key);
    }
    return squares;
  };
  const squares = bytesOf("paint", ground.paint.squares);
  const isSame = squares === ground.paint.squares && !otherOrder;
  return {
    of,
    revision,
    names: want,
    damaged: { ...Object.fromEntries(kept), ...found.damaged },
    ground: {
      heights: !hasAny(strokes.heights)
        ? null
        : heights.length === 0
          ? ground.heights
          : withSquares(
              ground.heights,
              heights.map(([key, bytes]): [string, Int32Array | null] => [
                key,
                bytes ? new Int32Array(bytes) : null,
              ]),
              samples,
            ),
      paint: isSame
        ? ground.paint
        : hasAny(strokes.paint)
          ? { order, squares }
          : NO_PAINT,
      rulesOff: bytesOf("rulesOff", ground.rulesOff),
      featuresOff: bytesOf("featuresOff", ground.featuresOff),
      protected: bytesOf("protected", ground.protected),
    },
  };
}

/** The files of a stroke, and the ground with it. */
interface Written {
  names: Record<StrokeKind, Names>;
  ground: Ground;
}

/** Writes the squares that a stroke changes. */
async function writeStroke(
  folder: string,
  before: Ground,
  one: Waiting,
  samples: Samples,
): Promise<Written> {
  const ground = withWaiting(before, [one], samples);
  const bytesOf = (
    moves: PaintMoves | undefined,
    squares: PaintSquares,
  ): [string, Uint8Array | null][] =>
    [...(moves?.amounts.keys() ?? [])].map((key) => [
      key,
      squares.get(key) ?? null,
    ]);
  const names = await writeInParts(folder, {
    heights: [...one.moves.keys()].map((key) => [
      key,
      squareOf(ground.heights, key, samples),
    ]),
    paint: bytesOf(one.paint?.moves, ground.paint.squares),
    rulesOff: bytesOf(one.rules, ground.rulesOff),
    featuresOff: bytesOf(one.features, ground.featuresOff),
    protected: bytesOf(one.protect, ground.protected),
  });
  return { names, ground };
}

/** What a stroke that was written makes of the document's strokes. */
function strokesWith(
  there: Strokes,
  before: Ground,
  one: Waiting,
  { names }: Written,
): NewStrokes {
  const squares = renamed(there.paint ?? NONE, names.paint);
  return {
    ...(one.moves.size > 0 && {
      heights: renamed(there.heights ?? NONE, names.heights),
    }),
    ...(one.paint && {
      painted: {
        squares,
        // The squares that cannot be read keep it too.
        order: hasAny(squares)
          ? [...orderWith(before.paint.order, one.paint.moves.material)]
          : [],
        material: one.paint.material,
      },
    }),
    ...(one.rules && {
      rulesOff: renamed(there.rulesOff ?? NONE, names.rulesOff),
    }),
    ...(one.features && {
      featuresOff: renamed(there.featuresOff ?? NONE, names.featuresOff),
    }),
    ...(one.protect && {
      protected: renamed(there.protected ?? NONE, names.protected),
    }),
    ...(one.also && { also: one.also }),
  };
}

/** What is known of the squares once a stroke was written. */
function heldWith(held: Held, { names, ground }: Written): Held {
  const written = KINDS.flatMap((of) =>
    Object.keys(names[of]).map((key) => named(of, key)),
  );
  return {
    ...held,
    names: allOf(forKinds((of) => renamed(only(of, held.names), names[of]))),
    damaged: Object.fromEntries(
      Object.entries(held.damaged).filter(([name]) => !written.includes(name)),
    ),
    ground,
  };
}

/** What becomes of a document that was left, and why a stroke is not in it. */
export interface Finished {
  doc: MapDoc;
  lost: string | null;
}

/**
 * The document with the strokes that still waited when its page was left (issue #7434). An undo
 * takes back the last of those. One of an earlier step is left out, as the page took its
 * history with it.
 */
async function finishStrokes(
  doc: MapDoc,
  held: Held,
  waiting: readonly Waiting[],
  { folder, samples }: { folder: string; samples: Samples },
): Promise<Finished> {
  let now = { doc, held };
  const past: (typeof now)[] = [];
  let future: (typeof now)[] = [];
  let lost: string | null = null;
  for (const one of waiting) {
    if (one.kind === "undo") {
      const last = past.pop();
      if (last) {
        future.push(now);
        now = last;
      }
      continue;
    }
    if (one.kind === "redo") {
      const last = future.pop();
      if (last) {
        past.push(now);
        now = last;
      }
      continue;
    }
    past.push(now);
    future = [];
    if (one.step) {
      // Clear sculpting is the only change that is not a stroke.
      now = { ...now, doc: strokesOnto(now.doc, { heights: NONE }) };
      continue;
    }
    try {
      const strokes = now.doc.strokes ?? {};
      const { revision } = now.held;
      const own = staleIn(now.held, strokes, revision).any
        ? await readHeld(folder, now.held, strokes, { revision, samples })
        : now.held;
      const written = await writeStroke(folder, own.ground, one, samples);
      const next = strokesWith(strokes, own.ground, one, written);
      now = { doc: strokesOnto(now.doc, next), held: heldWith(own, written) };
    } catch (e) {
      lost = errorText(e);
    }
  }
  return { doc: now.doc, lost };
}

export function useStrokes({
  folder,
  ready,
  revision,
  strokes,
  samples,
  change,
  leave,
}: {
  /** The project's folder. */
  folder: string;
  /** The document has been read. */
  ready: boolean;
  /** Moves when the project's files may have changed. */
  revision: string;
  /** The document's strokes. */
  strokes: Strokes | undefined;
  /** The samples of the map, or null while its size is not known. */
  samples: Samples | null;
  /** Gives the document other squares, as one step for undo. */
  change: (next: NewStrokes) => void;
  /** Takes what is left to do for the document of a folder when that is left. */
  leave: (folder: string, finish: (doc: MapDoc) => Promise<Finished>) => void;
}): SculptedGround {
  const of = samples ? `${folder}|${samples.width}x${samples.height}` : "";
  const isReady = ready && folder !== "";
  const now = {
    folder,
    of,
    isReady,
    samples,
    strokes: strokes ?? {},
    change,
    leave,
  };
  const latest = useRef(now);
  latest.current = now;
  const held = useRef<Held>(nothing("", ""));
  const pending = useRef<Waiting[]>([]);
  /** What `held` has with the strokes in `pending`. */
  const shown = useRef<Ground>(BARE);
  const busy = useRef(false);
  /** What is being read or written. */
  const flight = useRef<Promise<void>>(Promise.resolve());
  /** Those who wait until there is nothing left to do. */
  const waiting = useRef<(() => void)[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);

  const cleaned = useCleanedFolder(folder, ready, (opts) =>
    mcCleanStrokes(opts),
  );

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
      shown.current = BARE;
    }
    const [first] = pending.current;
    if (first?.step) {
      pending.current = pending.current.slice(1);
      first.step();
      setTurn((n) => n + 1);
      return;
    }
    const run = (work: () => Promise<void>) => {
      busy.current = true;
      flight.current = work();
      void flight.current.finally(() => {
        busy.current = false;
        setTurn((n) => n + 1);
      });
    };
    const isOpen = () => latest.current.of === of;
    const show = () => {
      shown.current = withWaiting(
        held.current.ground,
        pending.current,
        samples,
      );
    };

    const read = async () => {
      const next = await readHeld(folder, held.current, strokes ?? {}, {
        ...{ revision, samples },
      });
      if (!isOpen()) return;
      held.current = next;
      show();
    };

    const write = async () => {
      const [one] = pending.current;
      const own = held.current;
      const order = strokes?.order ?? NO_ORDER;
      try {
        await cleaned();
        const written = await writeStroke(folder, own.ground, one, samples);
        // Taken away meanwhile.
        if (!isOpen() || pending.current[0] !== one) return;
        const there = latest.current.strokes;
        const keysOf = (of: StrokeKind) => Object.keys(written.names[of]);
        // Other squares meanwhile. The stroke is worked out again on those.
        if (
          KINDS.some((of) =>
            keysOf(of).some((key) => there[of]?.[key] !== strokes?.[of]?.[key]),
          ) ||
          (one.paint && !sameOrder(there.order ?? NO_ORDER, order))
        )
          return;
        held.current = heldWith(own, written);
        pending.current = pending.current.slice(1);
        latest.current.change(strokesWith(there, own.ground, one, written));
      } catch (e) {
        if (!isOpen() || pending.current[0] !== one) return;
        pending.current = withoutItsUndo(pending.current.slice(1));
        show();
        setError(errorText(e));
      }
    };

    if (staleIn(held.current, strokes ?? {}, revision).any) run(read);
    else if (pending.current.length > 0) run(write);
    else goOn();
  }, [folder, ready, of, samples, revision, strokes, turn]);

  const wait = useCallback(
    (
      stroke: Pick<
        Waiting,
        "moves" | "paint" | "rules" | "features" | "protect" | "also"
      >,
    ) => {
      if (!samples) return;
      const one: Waiting = { of, folder, samples, kind: "change", ...stroke };
      pending.current = [...pending.current, one];
      shown.current = withWaiting(shown.current, [one], samples);
      setError(null);
      setTurn((n) => n + 1);
    },
    [of, folder, samples],
  );
  const add = useCallback(
    (moves: StrokeMoves, paint?: PaintLaid, also?: NewStrokes["also"]) => {
      if (moves.size > 0 || paint || also) wait({ moves, paint, also });
      return shown.current.heights;
    },
    [wait],
  );
  const paint = useCallback(
    (stroke: PaintLaid) => wait({ moves: NO_MOVES, paint: stroke }),
    [wait],
  );
  const keepOff = useCallback(
    (off: PaintMoves) =>
      wait({
        moves: NO_MOVES,
        ...(off.material === "features"
          ? { features: off }
          : off.material === PROTECTED
            ? { protect: off }
            : { rules: off }),
      }),
    [wait],
  );
  const inTurn = useCallback((kind: StepKind, step: () => void) => {
    const { of } = latest.current;
    const before = pending.current.find((one) => one.of === of);
    if (!before) {
      step();
      return;
    }
    const { folder, samples } = before;
    const one = { of, folder, samples, kind, moves: NO_MOVES, step };
    pending.current = [...pending.current, one];
    setTurn((n) => n + 1);
  }, []);
  const clear = useCallback(() => {
    setError(null);
    inTurn("change", () => latest.current.change({ heights: NONE }));
  }, [inTurn]);
  const settled = useCallback(async () => {
    if (pending.current.length === 0) return;
    await new Promise<void>((resolve) => {
      waiting.current.push(resolve);
      setTurn((n) => n + 1);
    });
  }, []);
  // While the page changes to another folder, `latest` is of that one already.
  const last = useRef(now);
  useEffect(() => {
    last.current = now;
  });
  useEffect(() => {
    if (!folder) return;
    return () => {
      const all = pending.current.filter((one) => one.folder === folder);
      const { leave, ...page } = last.current;
      // The size of the map may not be known now, as after another texture was picked. The
      // last stroke has the latest one then.
      const { of, samples } = page.samples ? page : (all.at(-1) ?? page);
      // Those of another size are dropped, as while the page is open.
      const left = all.filter((one) => one.of === of);
      // What is being written stops at this, and is written again.
      pending.current = pending.current.filter((one) => one.folder !== folder);
      if (left.length === 0 || !samples) return;
      const own = held.current.of === of ? held.current : nothing(of, "");
      const idle = Promise.allSettled([cleaned(), flight.current]);
      leave(folder, async (doc) => {
        await idle;
        return finishStrokes(doc, own, left, { folder, samples });
      });
    };
  }, [folder, cleaned]);
  // Nothing goes on once the page has gone, and nobody may wait for it then.
  useEffect(
    () => () => {
      for (const one of waiting.current.splice(0)) one();
    },
    [],
  );
  const remake = useCallback(
    async (make: Remake) => {
      const { folder, of, isReady } = latest.current;
      // There is no document to change.
      if (!isReady) return forKinds(() => NONE);
      for (;;) {
        await new Promise<void>((resolve) => {
          waiting.current.push(resolve);
          setTurn((n) => n + 1);
        });
        const { samples } = latest.current;
        const namesNow = (): Remade => {
          const { strokes } = latest.current;
          return forKinds((of) => strokes[of] ?? NONE);
        };
        const names = namesNow();
        const isOpen = () => latest.current.isReady && latest.current.of === of;
        if (!isOpen() || !samples) return null;
        const { ground, damaged } = held.current;
        const fault = groundFaultText(forKinds((of) => only(of, damaged)));
        if (fault) throw new Error(fault);
        const { heights } = ground;
        const sculpted = heights
          ? newSquares(
              { changes: heights, map: samples, names: names.heights },
              make.heights(heights, samples),
            )
          : { kept: NONE, changed: new Map<string, Int32Array>() };
        const bytesOf = (kind: Exclude<StrokeKind, "heights">) => {
          const squares =
            kind === "paint" ? ground.paint.squares : ground[kind];
          const nameOf = new Map(
            [...squares].map(([key, square]) => [square, names[kind][key]]),
          );
          const kept: Squares = {};
          const changed = new Map<string, Uint8Array>();
          const made = make.bytes(squares);
          const all = kind === "protected" ? inWholeSquares(made) : made;
          for (const [key, square] of all) {
            const name = nameOf.get(square);
            if (name) kept[key] = name;
            else changed.set(key, square);
          }
          return { kept, changed };
        };
        const all = {
          ...{ heights: sculpted, paint: bytesOf("paint") },
          rulesOff: bytesOf("rulesOff"),
          featuresOff: bytesOf("featuresOff"),
          protected: bytesOf("protected"),
        };
        if (KINDS.some((kind) => all[kind].changed.size > 0)) await cleaned();
        const written = await writeAll(
          folder,
          forKinds((of) => all[of].kept),
          forKinds((of) => all[of].changed),
        );
        if (!isOpen()) return null;
        // A stroke or an undo meanwhile. A stroke is in `held` before the document is drawn.
        const now = namesNow();
        if (
          pending.current.length > 0 ||
          held.current.ground !== ground ||
          KINDS.some((kind) => now[kind] !== names[kind])
        )
          continue;
        return written;
      }
    },
    [cleaned],
  );

  const isRead = held.current.of === of;
  /** Whether what the document has of a kind has been read. */
  const has = (of: StrokeKind) =>
    !hasAny(strokes?.[of]) || (isRead && hasAny(only(of, held.current.names)));
  const ground = isRead ? shown.current : BARE;
  const faults = isRead ? held.current.damaged : NONE;
  const damaged = useMemo(() => forKinds((of) => only(of, faults)), [faults]);
  return {
    changes: ground.heights,
    ready: has("heights"),
    painted: ground.paint,
    paintReady: has("paint"),
    rulesOff: ground.rulesOff,
    rulesReady: has("rulesOff"),
    featuresOff: ground.featuresOff,
    featuresReady: has("featuresOff"),
    protected: ground.protected,
    protectedReady: has("protected"),
    saving: isRead && pending.current.length > 0,
    undoing: isRead && pending.current.some((one) => one.kind === "undo"),
    damaged: damaged.heights,
    paintDamaged: damaged.paint,
    rulesDamaged: damaged.rulesOff,
    featuresDamaged: damaged.featuresOff,
    protectedDamaged: damaged.protected,
    error,
    ...{ add, paint, keepOff, clear, inTurn, settled, remake },
  };
}
