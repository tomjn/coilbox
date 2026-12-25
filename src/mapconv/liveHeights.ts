/**
 * Heights that change with each move of the pointer, for the 3D view alone (issue #6655).
 * In the page's own state each move would render the whole Compile page.
 */

import { useSyncExternalStore } from "react";
import type { Heights } from "./playability";

export interface LiveHeights {
  /** Null while nothing is being dragged. */
  get: () => Heights | null;
  subscribe: (changed: () => void) => () => void;
}

export function createLiveHeights(): LiveHeights & {
  set: (next: Heights | null) => void;
} {
  let heights: Heights | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => heights,
    set: (next) => {
      if (next === heights) return;
      heights = next;
      for (const changed of listeners) changed();
    },
    subscribe: (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
  };
}

const NOTHING: LiveHeights = { get: () => null, subscribe: () => () => {} };

/** The heights of a drag in progress, or null. */
export const useLiveHeights = ({
  subscribe,
  get,
}: LiveHeights = NOTHING): Heights | null =>
  useSyncExternalStore(subscribe, get);
