/**
 * The walk through the operations that have no picture, one at a time (issue
 * #6367). It says which operation the Operations page should draw off screen
 * now. The page draws it, takes the picture and calls `done`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { operationPictureRead } from "../conquest/bindings";
import type { Operation } from "./operations";

/**
 * The keys whose picture could not be taken this session. They stay skipped
 * until the app restarts, so one map that cannot be built is not tried again
 * every time the page opens.
 */
const failed = new Set<string>();

/**
 * Walk `order` and give back the first operation that has no picture, and a
 * `done` to call when its picture is taken or has failed. `order` must keep its
 * identity between renders unless its content changes.
 *
 * The store is read again for each key on every mount, which is one read per
 * card and means a picture deleted since the last visit is found. A key already
 * walked past in this mount is not read again when `order` changes. The one in
 * progress is never interrupted by a new order.
 */
export function useMissingPictures(order: readonly Operation[]): {
  current: Operation | null;
  done: (key: string, ok: boolean) => void;
} {
  const [current, setCurrent] = useState<Operation | null>(null);
  const handled = useRef(new Set<string>());

  useEffect(() => {
    if (current) {
      // An operation that has left the page, for example an abandoned run.
      if (!order.some((op) => op.key === current.key)) setCurrent(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      for (const op of order) {
        if (failed.has(op.key) || handled.current.has(op.key)) continue;
        const read = await operationPictureRead({ key: op.key }).then(
          ({ picture }) => ({ has: !!picture }),
          (e) => {
            console.warn(`operations: no picture read for ${op.key}`, e);
            return null;
          },
        );
        if (cancelled) return;
        handled.current.add(op.key);
        if (!read) {
          failed.add(op.key);
          continue;
        }
        if (read.has) continue;
        setCurrent(op);
        return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [order, current]);

  const done = useCallback((key: string, ok: boolean) => {
    handled.current.add(key);
    if (!ok) failed.add(key);
    setCurrent((now) => (now?.key === key ? null : now));
  }, []);

  return { current, done };
}
