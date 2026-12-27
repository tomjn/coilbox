/**
 * The module-cache-plus-listener-set-plus-hook shape that six plugins each
 * wrote by hand for a folder of JSON documents: projects, blueprints,
 * campaigns, galaxies and runs (issue #2440). A session cache means navigating
 * back to a list does not re-read every document, and the listener set means a
 * write from one mounted consumer reaches every other one, not just the one
 * that made it. That is the fix `conquest/conquests.ts` added after a resolved
 * battle updated the overlay's copy and disk but left the map rendering the
 * pre-battle turn.
 *
 * `scenario/scenarios.ts` is not built on this: its list is two halves read on
 * different triggers, folded together before publishing, which this shape has
 * nothing to say about.
 */

import { useCallback, useEffect, useState } from "react";
import { describeError } from "@/i18n/uiError";

export interface DocumentStore<T> {
  /** Every mounted consumer's view of the data, kept in step with refreshes
   *  and publishes made anywhere else. */
  useStore(): {
    data: T;
    loading: boolean;
    error: string | null;
    refresh: () => Promise<void>;
  };
  /** Re-read from the source, replace the cache, and notify every listener. */
  refresh(): Promise<T>;
  /** Replace the cache with an already-known value and notify every listener,
   *  for a write path that updates the cache itself rather than re-reading it
   *  (e.g. an optimistic save into a keyed document). */
  publish(value: T): T;
  /** Publish `value` at once, so a second save can build on it, then `write` it
   *  after the writes already asked for. When the write fails, what was last
   *  read or written is published again, unless something else has been
   *  published since, and the error is passed on. */
  save(value: T, write: () => Promise<unknown>): Promise<void>;
  /** Synchronous read of the last known value, for non-React callers, or
   *  `null` before anything has loaded this session. */
  getCached(): T | null;
  /** The document a write must build on. Throws {@link DocumentNotLoadedError}
   *  when no load has succeeded this session, because a write built on the
   *  empty `initial` would replace the real document with almost nothing. */
  getForWrite(): T;
  /** Call `onChange` after every refresh and publish, for non-React callers
   *  such as a route's breadcrumb. Returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

/** A save was refused because the document it would replace has not loaded.
 *  `message` says why in words a player can read. */
export class DocumentNotLoadedError extends Error {
  constructor(failure: string | null) {
    super(
      failure
        ? `Your saved data could not be read, so nothing was saved and the file has not been changed. ${failure}`
        : "Your saved data is still loading, so nothing was saved. Try again in a moment.",
    );
    this.name = "DocumentNotLoadedError";
  }
}

/**
 * Build a store over one `fetch`. `initial` is what a first render shows before
 * anything has loaded, and is never written to the cache itself.
 */
export function createDocumentStore<T>(
  fetch: () => Promise<T>,
  initial: T,
): DocumentStore<T> {
  let cache: T | null = null;
  // Why the last load failed, while no load has succeeded since.
  let failure: string | null = null;
  // The last value read or saved, which is what a failed save goes back to.
  let stored: T | null = null;
  let lastWrite: Promise<unknown> = Promise.resolve();
  // Reads are numbered as they start, so that one which started earlier and
  // ends later does not put an older copy over a newer one.
  let started = 0;
  let newest = 0;
  const listeners = new Set<(value: T) => void>();

  function publish(value: T): T {
    cache = value;
    failure = null;
    for (const listener of listeners) listener(value);
    return value;
  }

  function publishRead(value: T): T {
    stored = value;
    return publish(value);
  }

  async function save(value: T, write: () => Promise<unknown>): Promise<void> {
    publish(value);
    const written = lastWrite.then(write, write);
    lastWrite = written;
    try {
      await written;
      stored = value;
    } catch (e) {
      if (cache === value && stored !== null) publish(stored);
      throw e;
    }
  }

  function describe(e: unknown): string {
    return describeError(e);
  }

  async function refresh(): Promise<T> {
    const read = ++started;
    try {
      const value = await fetch();
      if (read < newest && cache !== null) return cache;
      newest = read;
      return publishRead(value);
    } catch (e) {
      failure = describe(e);
      throw e;
    }
  }

  // biome-ignore lint/correctness/noComponentHookFactories: createDocumentStore runs once at module level, so useStore is one stable hook
  function useStore() {
    const [data, setData] = useState<T>(cache ?? initial);
    const [loading, setLoading] = useState(cache === null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
      listeners.add(setData);
      return () => {
        listeners.delete(setData);
      };
    }, []);

    useEffect(() => {
      if (cache !== null) {
        setData(cache);
        setLoading(false);
        return;
      }
      let cancelled = false;
      setLoading(true);
      const read = ++started;
      fetch()
        .then((loaded) => {
          if (!cancelled) {
            if (read > newest) {
              newest = read;
              publishRead(loaded);
            }
            setError(null);
          }
        })
        .catch((e) => {
          failure = describe(e);
          if (!cancelled) setError(describe(e));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, []);

    const refreshCallback = useCallback(async () => {
      setError(null);
      try {
        await refresh();
      } catch (e) {
        setError(describe(e));
      }
    }, []);

    return { data, loading, error, refresh: refreshCallback };
  }

  function getCached(): T | null {
    return cache;
  }

  function getForWrite(): T {
    if (cache === null) throw new DocumentNotLoadedError(failure);
    return cache;
  }

  function subscribe(onChange: () => void): () => void {
    const listener = () => onChange();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    useStore,
    refresh,
    publish,
    save,
    getCached,
    getForWrite,
    subscribe,
  };
}
