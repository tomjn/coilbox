/**
 * Which operation the player last opened a map for, so the Operations crumb on a
 * map page lands back on that card (issue #6395). The top bar links a crumb to
 * a path with no query, so the card cannot ride in the address as `?op=`.
 * The map page leaves its key here instead, and the Operations page reads it
 * once when it opens.
 */

import { useEffect, useState } from "react";

let opened: string | null = null;

/** The card key the last map page named, or null. For the Operations page. */
export function useReturningOperation(): string | null {
  // Read on the first render, and forgotten once the page is up, so the next
  // visit to Operations opens as it would have.
  const [key] = useState(() => opened);
  useEffect(() => {
    opened = null;
  }, []);
  return key;
}

/** Say which card the map page now open belongs to. Null while it is unknown. */
export function useRememberOpenedOperation(key: string | null): void {
  useEffect(() => {
    if (key) opened = key;
  }, [key]);
}
