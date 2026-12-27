import { useEffect, useState } from "react";

/**
 * Work a map's scene waits for, done in a worker from plain data (see
 * `../landJobs.ts`), and kept for the next view of the same map.
 */

/**
 * A shallow copy whose typed arrays are ordinary properties again. Land from
 * the worker comes back with its arrays hidden from key enumeration (see
 * `landJobs.ts`), and a worker message leaves hidden properties behind.
 */
export function sendable<T extends object>(value: T): T {
  const out = { ...value } as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(value)) {
    const child = (value as Record<string, unknown>)[key];
    if (ArrayBuffer.isView(child)) out[key] = child;
  }
  return out as T;
}

/**
 * Whether two values hold the same data. Typed arrays are compared element by
 * element, and properties hidden from enumeration are compared too. Anything
 * that is not a plain object, an array or a typed array is the same only when
 * it is the same object.
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (ArrayBuffer.isView(a)) {
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      if (!Object.is(x[i], y[i])) return false;
    }
    return true;
  }
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.prototype && proto !== Array.prototype) return false;
  const keys = Object.getOwnPropertyNames(a);
  if (keys.length !== Object.getOwnPropertyNames(b).length) return false;
  return keys.every(
    (key) =>
      Object.hasOwn(b, key) &&
      sameData(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      ),
  );
}

interface Work<I, O> {
  input: I;
  result?: O;
}

/**
 * One kind of work. The last result is kept, so the next view of the same map
 * draws at once: the campaign page and the briefing behind it show the same
 * map one after the other. A failure is handed to `failed` and not kept, so it
 * is tried again. With `onPage`, the page then does the work itself, unless
 * the view has gone. With `weakly`, the last result is let go when no view
 * shows it any more and memory is wanted, for results of many megabytes.
 */
export function createLandWork<I extends object, O extends object>(
  run: (input: I) => Promise<O | undefined>,
  failed: (err: unknown) => void,
  {
    onPage,
    weakly = false,
  }: { onPage?: (input: I) => O; weakly?: boolean } = {},
) {
  let last: { input: I; result: () => O | undefined } | null = null;
  let running: { input: I; result: Promise<O | undefined> } | null = null;

  /** The last work, when it was done from the same data. */
  const keptFor = (input: I | undefined): Work<I, O> | null => {
    const result = last?.result();
    if (!input || !last || !result) return null;
    if (last.input !== input) {
      if (!sameData(last.input, input)) return null;
      // Answered with this input from now on, so the check runs once a view.
      last.input = input;
    }
    return { input, result };
  };

  const keep = (input: I, result: O) => {
    const ref = weakly ? new WeakRef(result) : null;
    last = { input, result: ref ? () => ref.deref() : () => result };
  };

  /**
   * Start the work, or join it when this very input is being worked on, as it
   * is when React's development build runs an effect twice.
   */
  const start = (input: I): Promise<O | undefined> => {
    if (running?.input === input) return running.result;
    const mine = {
      input,
      result: run(input).finally(() => {
        if (running === mine) running = null;
      }),
    };
    running = mine;
    return mine.result;
  };

  return {
    keptFor,
    /** Forgets the last result. For tests. */
    forget(): void {
      last = null;
      running = null;
    },
    /**
     * Do the work and hand it to `done`, unless the function this returns is
     * called first. A result nobody waits for any more is handed to nobody.
     */
    follow(input: I, done: (work: Work<I, O>) => void): () => void {
      // Done since this input was rendered, for an earlier input with the
      // same data.
      const kept = keptFor(input);
      if (kept) {
        done(kept);
        return () => {};
      }
      let cancelled = false;
      start(input).then(
        (result) => {
          if (result) keep(input, result);
          if (!cancelled) done({ input, result });
        },
        (err) => {
          if (cancelled) return;
          failed(err);
          if (!onPage) return done({ input });
          try {
            const result = onPage(input);
            keep(input, result);
            done({ input, result });
          } catch (err) {
            failed(err);
            done({ input });
          }
        },
      );
      return () => {
        cancelled = true;
      };
    },
  };
}

/** The result of `work` on `input`. `pending` is true until it is in. */
export function useLandWork<I extends object, O extends object>(
  work: ReturnType<typeof createLandWork<I, O>>,
  input: I | undefined,
): { pending: boolean; result?: O } {
  const [done, setDone] = useState<Work<I, O> | null>(null);
  // The same object as last time, so the view can tell it is the same.
  const kept = done?.input === input ? null : work.keptFor(input);

  useEffect(() => {
    if (input) return work.follow(input, setDone);
  }, [input, work]);

  if (!input) return { pending: false };
  const current = kept ?? done;
  if (current?.input !== input) return { pending: true };
  return { pending: false, result: current.result };
}
