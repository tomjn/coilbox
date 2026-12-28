/**
 * Placing, changing and deleting a thing in a list of things on a map, with its
 * mirrored copies: metal spots (`metalEdits.ts`) and the points of an overlay
 * (`overlayEdits.ts`).
 *
 * The document keeps no link between a thing and its copies on the other side of
 * the symmetry, because `coilbox-map.json` holds a flat list. Copies are found by
 * position: they are what sits where `mirrored` puts the thing's old position. A
 * copy the author has since deleted is not found, and is not put back.
 */

import type { MapPoint, Mark } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { type Copying, copyWays, MARKED, symmetryCopies } from "./placedCopies";
import { copyPlaces, mirrored } from "./symmetry";

/** How far apart, in elmos, two positions can be and still be the same place. */
export const SAME_PLACE = 0.5;

export const near = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.z - b.z) <= SAME_PLACE;

type Placed = MapPoint & { rot?: number; marks?: Mark[] };

/** A new list, and which of it the edit leaves selected. */
export interface ListEdit<T> {
  list: T[];
  selected: number | null;
}

/** The copies of `thing`, mirrored. None with the switch off. */
function copiesOf<T extends Placed>(
  thing: T,
  rule: MirrorRule,
  { copied }: Copying<T>,
): T[] {
  if (!rule.on) return [];
  const { symmetry, worldWidth: w, worldHeight: h } = rule;
  return copyPlaces(
    thing,
    symmetryCopies(symmetry, w, h),
    (copy) => copy.at(thing),
    symmetry,
    w,
    h,
  ).map(({ fold }) => copied(thing, fold));
}

/**
 * What stands at each of `at`'s copy positions, as indices in the order
 * `mirrored` lists them, or null where nothing stands. An entry answers for one
 * position only, and the one at `index` answers for none.
 */
export function copiesAt(
  list: MapPoint[],
  index: number,
  at: MapPoint,
  rule: MirrorRule,
): (number | null)[] {
  if (!rule.on) return [];
  const claimed = new Set<number>([index]);
  const { symmetry, worldWidth: w, worldHeight: h } = rule;
  return mirrored(at, symmetry, w, h).map((place) => {
    const found = list.findIndex((s, i) => !claimed.has(i) && near(s, place));
    if (found < 0) return null;
    claimed.add(found);
    return found;
  });
}

/**
 * Add `thing`, with a copy of it wherever the symmetry puts one. A copy lands
 * only where nothing already stands. The new thing is the one selected.
 */
export function placeThing<T extends Placed>(
  list: T[],
  thing: T,
  rule: MirrorRule,
  copying: Copying<T> = MARKED,
): ListEdit<T> {
  const next = [...list, thing];
  for (const copy of copiesOf(thing, rule, copying)) {
    if (!next.some((s) => near(s, copy))) next.push(copy);
  }
  return { list: next, selected: list.length };
}

/**
 * Put `changed`, moved or turned, at `index` in place of what is there. Its copies
 * go to where the symmetry now puts them, with its mirrored angle if it has one,
 * and keep every other field. When it has more copies in one place than in the
 * other, because it moved onto or off an axis or a copy left the map, its old copies go
 * and it gets new ones made from `changed`.
 */
export function changeThing<T extends Placed>(
  list: T[],
  index: number,
  changed: T,
  rule: MirrorRule,
  copying: Copying<T> = MARKED,
): ListEdit<T> {
  const old = list[index];
  if (!old) return { list, selected: null };
  const found = copiesAt(list, index, old, rule);
  const copies = copiesOf(changed, rule, copying);
  const next: (T | null)[] = list.map((s, i) => (i === index ? changed : s));
  const extra: T[] = [];
  if (found.length === copies.length) {
    const { symmetry, worldWidth: w, worldHeight: h } = rule;
    const from = copyWays(old, symmetry, w, h);
    const to = copyWays(changed, symmetry, w, h);
    found.forEach((at, i) => {
      if (at === null) return;
      const { x, z, rot } = copies[i];
      next[at] = {
        ...copying.turned(list[at], from[i], to[i]),
        x,
        z,
        ...(rot !== undefined && { rot }),
      };
    });
  } else {
    for (const at of found) if (at !== null) next[at] = null;
    extra.push(...copies);
  }
  const kept = next.flatMap((s) => (s === null ? [] : [s]));
  const result = [
    ...kept,
    ...extra.filter((e) => !kept.some((s) => near(s, e))),
  ];
  return { list: result, selected: kept.indexOf(changed) };
}

/** Take the thing at `index` away, and its copies. Nothing is selected after. */
export function deleteThing<T extends MapPoint>(
  list: T[],
  index: number,
  rule: MirrorRule,
): ListEdit<T> {
  const old = list[index];
  if (!old) return { list, selected: null };
  const gone = new Set<number>([index]);
  for (const at of copiesAt(list, index, old, rule)) {
    if (at !== null) gone.add(at);
  }
  return { list: list.filter((_, i) => !gone.has(i)), selected: null };
}
