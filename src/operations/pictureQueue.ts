/**
 * The order the Operations page takes missing pictures in (issue #6367). Pure,
 * so the rule is a plain unit test.
 */

import type { Operation, OperationGroup } from "./operations";

/**
 * Every operation that can have a picture, in the order to take them: the
 * selected card first, then the rest of its game in shelf order, then the other
 * games as the page lists them, then anything the filter hides from the shelf.
 * A `lost` operation has no map to draw, so it is left out.
 */
export function pictureOrder(
  groups: readonly OperationGroup[],
  all: readonly Operation[],
  selectedKey: string | undefined,
): Operation[] {
  const shown = groups.flatMap((g) => g.operations);
  const selected = shown.find((op) => op.key === selectedKey);
  const own = groups.find((g) => selected && g.operations.includes(selected));
  const ordered = [
    ...(selected ? [selected] : []),
    ...(own?.operations ?? []),
    ...shown,
    ...all,
  ];
  const seen = new Set<string>();
  return ordered.filter((op) => {
    if (op.kind === "lost" || seen.has(op.key)) return false;
    seen.add(op.key);
    return true;
  });
}
