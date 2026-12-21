/**
 * The card the Save games page has selected, held in its address so a refresh
 * keeps it and another page can link to a save (issue #6379). Plain functions.
 * The address is shared, so a write keeps every parameter the page does not own.
 */

import type { SaveCard, SaveGroup, SaveListing } from "./saves";

/** The search parameter holding the selected card's key. */
export const SAVE_PARAM = "save";

/** The key of the card the address names, or null. */
export function readSaveKey(params: URLSearchParams): string | null {
  return params.get(SAVE_PARAM) || null;
}

/** The parameters with this card selected in place of whatever was. */
export function writeSaveKey(
  params: URLSearchParams,
  key: string,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set(SAVE_PARAM, key);
  return next;
}

/**
 * The card the page opens on: the one the address names, if it is still there.
 * Else the card with the newest save of all, whichever game it is under.
 * Undefined when there is no card.
 */
export function openingCard<S extends SaveListing>(
  groups: readonly SaveGroup<S>[],
  params: URLSearchParams,
): SaveCard<S> | undefined {
  const cards = groups.flatMap((g) => g.cards);
  const asked = readSaveKey(params);
  const named = cards.find((c) => c.key === asked);
  if (named) return named;
  let newest: SaveCard<S> | undefined;
  for (const card of cards) {
    if (
      !newest ||
      card.newest.save.modifiedMs > newest.newest.save.modifiedMs
    ) {
      newest = card;
    }
  }
  return newest;
}
