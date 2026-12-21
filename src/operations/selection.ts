/**
 * What the Operations page has selected and filtered to, held in its address so
 * that Back from a map returns to the same card (issue #6364). Plain functions.
 * The address is shared, so a write keeps every parameter the page does not own.
 */

import type { ModeFilter } from "./filter";
import type { Operation, OperationGroup } from "./operations";

/** The search parameter holding the selected card's key. */
export const OP_PARAM = "op";
/** The search parameter holding the filter. */
export const MODE_PARAM = "mode";

const MODES: readonly ModeFilter[] = ["conquest", "warpath", "maps"];

/** The key of the card the address names, or null. */
export function readOpKey(params: URLSearchParams): string | null {
  return params.get(OP_PARAM) || null;
}

/**
 * The filter the address names, when the page offers it. A filter the page does
 * not offer, such as Conquest on a distribution that hides it, is ignored.
 */
export function readMode(
  params: URLSearchParams,
  offered: readonly ModeFilter[],
): ModeFilter | undefined {
  const value = params.get(MODE_PARAM);
  return MODES.find((m) => m === value && offered.includes(m));
}

/** The parameters with this card selected in place of whatever was. */
export function writeOpKey(
  params: URLSearchParams,
  key: string,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set(OP_PARAM, key);
  return next;
}

/** The parameters with this filter, or none, in place of whatever was. */
export function writeMode(
  params: URLSearchParams,
  mode: ModeFilter | undefined,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (mode) next.set(MODE_PARAM, mode);
  else next.delete(MODE_PARAM);
  return next;
}

/**
 * The card the page opens on. The card the address names, if it is on the shelf
 * after the filter. Else the operation in progress that was played most
 * recently. Else the first card of the first group. Undefined when there is no
 * card at all.
 *
 * `returning` is the card whose map the player has just left, which the address
 * does not name when they come back through the top bar's Operations crumb. It
 * comes before the one played last.
 */
export function openingOperation(
  groups: readonly OperationGroup[],
  latest: Operation | undefined,
  params: URLSearchParams,
  returning: string | null = null,
): Operation | undefined {
  const cards = groups.flatMap((g) => g.operations);
  const asked = readOpKey(params);
  return (
    cards.find((op) => op.key === asked) ??
    cards.find((op) => op.key === returning) ??
    cards.find((op) => op.key === latest?.key) ??
    cards[0]
  );
}
