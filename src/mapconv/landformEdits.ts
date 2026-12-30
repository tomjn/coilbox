/**
 * Changes to the ramps and paths of a map (issues #7356 and #7357). Each answers a whole
 * document, so that each is one step for undo.
 *
 * Where the map has a symmetry, a new landform gets its copies, and a change to one makes the
 * others again from it. They are found by their `group`, which `landforms.ts` lays as one.
 * The members of a group follow each other in the list.
 */

import { t } from "@lingui/core/macro";
import type { DeckRamp } from "./deckRamps";
import { type LandformMaterials, withLandformMaterials } from "./landformPaint";
import { isOnMiddle, nearestOnPath } from "./landforms";
import type {
  Landform,
  LandformPoint,
  MapDoc,
  MapPoint,
  Material,
  Path,
  Ramp,
} from "./mapDoc";
import { withListed, withoutSpare } from "./materialEdits";
import type { MapSides } from "./patchEdits";
import { type PlacedCopy, symmetryCopies } from "./placedCopies";
import { isLeftOut } from "./symmetry";

/** Closer than this, in elmos, two landforms are at the same place. A copy adds up fractions
 *  in another order than its original does. */
const ALIKE = 0.01;

export const landformsOf = (doc: MapDoc): Landform[] => doc.landforms ?? [];

const nameOf = (kind: Landform["kind"], number: number) =>
  kind === "ramp" ? t`Ramp ${number}` : t`Path ${number}`;

/** What a landform is called: its own name, or the place in the list of one without. */
export const landformName = ({ name, kind }: Landform, place: number) =>
  name ?? nameOf(kind, place + 1);

/** The landforms with names for those that `isNew` says are new. Each gets the lowest number
 *  that no other of its kind is shown with. */
export function withNames(
  landforms: readonly Landform[],
  isNew: (landform: Landform) => boolean,
): Landform[] {
  const used = { ramp: new Set<number>(), path: new Set<number>() };
  for (const [place, one] of landforms.entries()) {
    // The word before it can be of another language.
    const number = /\d+/.exec(landformName(one, place));
    if (number && !isNew(one)) used[one.kind].add(Number(number[0]));
  }
  return landforms.map((one) => {
    if (!isNew(one)) return one;
    let number = 1;
    while (used[one.kind].has(number)) number++;
    used[one.kind].add(number);
    return { ...one, name: nameOf(one.kind, number) };
  });
}

/** The document with these landforms. A group with one member left is none. A material of
 *  coilbox's own that nothing uses any more goes too. */
export function withLandforms(
  doc: MapDoc,
  landforms: readonly Landform[],
): MapDoc {
  const { landforms: _, ...rest } = doc;
  if (landforms.length === 0) return withoutSpare(rest as MapDoc);
  const count = (group: string) =>
    landforms.filter((one) => one.group === group).length;
  return withoutSpare({
    ...doc,
    landforms: landforms.map((one) => {
      if (one.group === undefined || count(one.group) > 1) return one;
      const { group: _, ...alone } = one;
      return alone as Landform;
    }),
  });
}

/** The document with ramps between its decks (issue #7467), each with its copies. Their sides
 *  are sharp, and they are as the ground is but for their shape. */
export const withDeckRamps = (
  doc: MapDoc,
  ramps: readonly DeckRamp[],
  map: MapSides,
): MapDoc =>
  ramps.reduce(
    (now, ramp) =>
      addLandform(
        now,
        {
          ...{ id: crypto.randomUUID(), kind: "ramp", ...ramp },
          ...{ side: 0, runIn: 0, runOut: 0 },
        },
        map,
      ),
    doc,
  );

/** The landform with each of its points put through `to`. */
export const withPoints = (
  landform: Landform,
  to: <T extends MapPoint>(at: T) => T,
): Landform =>
  landform.kind === "ramp"
    ? { ...landform, from: to(landform.from), to: to(landform.to) }
    : { ...landform, points: landform.points.map(to) };

const placesOf = (landform: Landform) =>
  landform.kind === "ramp" ? [landform.from, landform.to] : landform.points;

/** The place that says which side of a map a landform is on. */
export function middleOf(landform: Landform): MapPoint {
  const places = placesOf(landform);
  const mean = (axis: "x" | "z") =>
    places.reduce((sum, at) => sum + at[axis], 0) / Math.max(1, places.length);
  return { x: mean("x"), z: mean("z") };
}

export const movedLandform = (landform: Landform, by: MapPoint): Landform =>
  withPoints(landform, (at) => ({ ...at, x: at.x + by.x, z: at.z + by.z }));

/** A landform as a copy of the map has it. Its heights stay. */
export function foldedLandform(
  landform: Landform,
  { at, way }: PlacedCopy,
): Landform {
  const { flip = false, ...rest } = withPoints(landform, (place) => ({
    ...place,
    ...at({ x: place.x, z: place.z }),
  }));
  return {
    ...rest,
    ...(flip !== way.mirror && { flip: true }),
  } as Landform;
}

/** Whether two landforms do the same to the same ground, with their ends either way round. */
export function sameLandform(a: Landform, b: Landform): boolean {
  if (a.kind !== b.kind) return false;
  const [ours, theirs] = [placesOf(a), placesOf(b)];
  if (ours.length !== theirs.length) return false;
  const near = (a: number, b: number) => Math.abs(a - b) < ALIKE;
  const alike = (others: typeof theirs) =>
    ours.every(
      (at, n) =>
        near(at.x, others[n].x) &&
        near(at.z, others[n].z) &&
        near(at.height, others[n].height),
    );
  return alike(theirs) || alike(theirs.toReversed());
}

/** A landform as each copy of the map has it, in the order of `symmetryCopies` and all with
 *  its own id. Null for one that is there already, or whose middle is outside the map. */
export function landformCopies(
  landform: Landform,
  { symmetry = "none", width, height }: MapSides,
): (Landform | null)[] {
  const made = [landform];
  return symmetryCopies(symmetry, width, height).map((copy) => {
    const one = foldedLandform(landform, copy);
    if (isLeftOut(middleOf(one), symmetry, width, height)) return null;
    if (made.some((other) => sameLandform(other, one))) return null;
    made.push(one);
    return one;
  });
}

const hasCopies = ({ symmetry = "none", width, height }: MapSides) =>
  symmetryCopies(symmetry, width, height).length > 0;

/**
 * The ids of the group's others that change with a landform, in the order of its copies. An
 * extended map can have more of them than it has copies now, and those stay as they are. If
 * none is where a copy would be, as after another symmetry was chosen, all of them do.
 */
function followersOf(
  landforms: readonly Landform[],
  landform: Landform,
  map: MapSides,
): (string | null)[] {
  const { group, id } = landform;
  if (group === undefined || !hasCopies(map)) return [];
  const others = landforms.filter(
    (one) => one.group === group && one.id !== id,
  );
  const taken = new Set<string>();
  const found = landformCopies(landform, map).map((copy) => {
    const there =
      copy &&
      others.find((one) => !taken.has(one.id) && sameLandform(one, copy));
    if (there) taken.add(there.id);
    return there ? there.id : null;
  });
  return taken.size > 0 ? found : others.map((one) => one.id);
}

/** The landforms that change with one. */
export function landformFollowers(
  doc: MapDoc,
  id: string,
  map: MapSides,
): Landform[] {
  const all = landformsOf(doc);
  const own = all.find((one) => one.id === id);
  const ids = own ? followersOf(all, own, map) : [];
  return all.filter((one) => ids.includes(one.id));
}

/** The landform and its copies side by side, where `known` has the ids of some of them. Those
 *  keep their names. */
function withCopies(
  all: readonly Landform[],
  landform: Landform,
  map: MapSides,
  known: readonly (string | null)[],
): Landform[] {
  const copies = landformCopies(landform, map);
  const some = copies.some((copy, n) => copy !== null && known[n]);
  // Those of another symmetry are not in the order of the copies.
  const spare = some ? [] : known.filter((id) => id !== null);
  const made = copies.flatMap((copy, n) => {
    if (!copy) return [];
    const id = (some ? known[n] : spare.shift()) ?? `${landform.id}-${n + 1}`;
    const was = all.find((one) => one.id === id);
    if (was && !known.includes(id))
      return [{ ...copy, id: crypto.randomUUID() }];
    const { name: _, ...rest } = copy;
    const named = was?.name !== undefined && { name: was.name };
    return [{ ...rest, id, ...named } as Landform];
  });
  return [landform, ...made];
}

/**
 * The document with one of its landforms changed, and its copies made again from it. With no
 * symmetry it goes out of its group. One that was put down without copies stays alone, but
 * one that was its own copy on the axis gets them once it leaves that.
 */
export function editLandform(
  doc: MapDoc,
  id: string,
  map: MapSides,
  change: (landform: Landform) => Landform,
): MapDoc {
  const all = landformsOf(doc);
  const own = all.find((one) => one.id === id);
  if (!own) return doc;
  const next = change(own);
  const alone = (landform: Landform) => {
    const { group: _, ...rest } = landform;
    return withLandforms(
      doc,
      all.map((one) => (one.id === id ? (rest as Landform) : one)),
    );
  };
  if (!hasCopies(map)) return alone(next);
  const onAxis = landformCopies(own, map).every((copy) => copy === null);
  if (own.group === undefined && !onAxis) return alone(next);
  const known = followersOf(all, own, map);
  const group = own.group ?? crypto.randomUUID();
  const made = withCopies(all, { ...next, group }, map, known);
  const placed = new Set<string>();
  const list = all.flatMap((one) => {
    if (one.id !== id && !known.includes(one.id)) return [one];
    const again = made.find((other) => other.id === one.id);
    if (!again) return [];
    placed.add(one.id);
    return [again];
  });
  const at = list.findIndex((one) => one.id === id) + 1;
  const added = made.filter((one) => !placed.has(one.id));
  const every = [...list.slice(0, at), ...added, ...list.slice(at)];
  return withLandforms(
    doc,
    withNames(every, (one) => added.includes(one)),
  );
}

/** The document with a new landform and its copies on top. */
export function addLandform(
  doc: MapDoc,
  landform: Landform,
  map: MapSides,
): MapDoc {
  const all = landformsOf(doc);
  const group = crypto.randomUUID();
  const own = hasCopies(map) ? { ...landform, group } : landform;
  const made = withCopies(all, own, map, []);
  return withLandforms(
    doc,
    withNames([...all, ...made], (one) => made.includes(one)),
  );
}

export function deleteLandform(doc: MapDoc, id: string, map: MapSides): MapDoc {
  const gone = [id, ...landformFollowers(doc, id, map).map((one) => one.id)];
  return withLandforms(
    doc,
    landformsOf(doc).filter((one) => !gone.includes(one.id)),
  );
}

/** The document with a landform past the next one up, or down for -1. Groups are laid as one,
 *  so all of its group goes past all of the other's. It is `doc` itself where there is no
 *  such landform. */
export function reorderLandform(doc: MapDoc, id: string, by: 1 | -1): MapDoc {
  const all = landformsOf(doc);
  const from = all.findIndex((one) => one.id === id);
  if (from < 0) return doc;
  const together = (a: Landform, b: Landform) =>
    a.id === b.id || (a.group !== undefined && a.group === b.group);
  const isOwn = (one: Landform) => together(one, all[from]);
  const past =
    by > 0
      ? all.slice(from + 1).find((one) => !isOwn(one))
      : all.slice(0, from).findLast((one) => !isOwn(one));
  if (!past) return doc;
  const rest = all.filter((one) => !isOwn(one));
  const isPast = (one: Landform) => together(one, past);
  const to = by > 0 ? rest.findLastIndex(isPast) + 1 : rest.findIndex(isPast);
  return withLandforms(doc, [
    ...rest.slice(0, to),
    ...all.filter(isOwn),
    ...rest.slice(to),
  ]);
}

/** Makes a landform and its copies of another material, in the middle or at the sides, or of
 *  none with null. The list gets one that it does not have. */
export const makeLandformOf = (
  doc: MapDoc,
  id: string,
  map: MapSides,
  part: keyof LandformMaterials,
  material: Material | null,
): MapDoc =>
  landformsOf(doc).some((one) => one.id === id)
    ? editLandform(
        material ? withListed(doc, material) : doc,
        id,
        map,
        (landform) => withLandformMaterials(landform, { [part]: material?.id }),
      )
    : doc;

const held = (at: number, side: number) => Math.min(side, Math.max(0, at));

/** What can be changed about a ramp. */
export type RampChange = Partial<
  Pick<Ramp, "from" | "to" | "width" | "side" | "runIn" | "runOut">
>;

/** The ramp with a change. An end that is moved is held to the map. */
export function changedRamp(
  ramp: Ramp,
  { from, to, ...change }: RampChange,
  { width, height }: MapSides,
): Ramp {
  const end = (was: Ramp["from"], now: Ramp["from"] = was) => ({
    ...now,
    x: now.x === was.x ? was.x : held(now.x, width),
    z: now.z === was.z ? was.z : held(now.z, height),
  });
  return {
    ...ramp,
    ...change,
    from: end(ramp.from, from),
    to: end(ramp.to, to),
  };
}

/** What can be changed about a path as a whole. */
export type PathChange = Partial<
  Pick<Path, "curved" | "mode" | "amount" | "height" | "width" | "side">
> & { rough?: Partial<Path["rough"]> };

export const changedPath = (
  path: Path,
  { rough, ...change }: PathChange,
): Path => ({ ...path, ...change, rough: { ...path.rough, ...rough } });

/** The path with one of its points changed. A new place is held to the map. A `width` that is
 *  undefined goes, and the point has the path's own again. */
export function changedPoint(
  path: Path,
  n: number,
  change: Partial<Path["points"][number]>,
  { width, height }: MapSides,
): Path {
  const points = path.points.map((was, at) => {
    if (at !== n) return was;
    const { width: wide, ...now } = { ...was, ...change };
    return {
      ...now,
      ...(wide !== undefined && { width: wide }),
      x: now.x === was.x ? was.x : held(now.x, width),
      z: now.z === was.z ? was.z : held(now.z, height),
    };
  });
  return { ...path, points };
}

const hundredths = (n: number) => Math.round(n * 100) / 100;

/** The path with a point put in at the place on its line that is nearest to `at`, and the
 *  number of that point. Null for a path with no line. */
export function withPointOn(
  path: Path,
  at: MapPoint,
): { path: Path; n: number } | null {
  const on = nearestOnPath(path, at);
  if (!on) return null;
  const n = on.before;
  const isWide = [path.points[n - 1], path.points[n]].some(
    ({ width }) => width !== undefined,
  );
  const point: LandformPoint & { width?: number } = {
    ...{ x: Math.round(on.x), z: Math.round(on.z) },
    height: hundredths(on.height),
    // It keeps the width that the path has there.
    ...(isWide && { width: hundredths(on.half * 2) }),
  };
  return { path: { ...path, points: path.points.toSpliced(n, 0, point) }, n };
}

/** The document without a point of a path. One with a single point left goes. */
export function deletePoint(
  doc: MapDoc,
  id: string,
  n: number,
  map: MapSides,
): MapDoc {
  const own = landformsOf(doc).find((one) => one.id === id);
  if (own?.kind !== "path") return doc;
  if (own.points.length <= 2) return deleteLandform(doc, id, map);
  const points = own.points.toSpliced(n, 1);
  return editLandform(doc, id, map, () => ({ ...own, points }));
}

/** The landform moved, with its middle held to the map so that it cannot be lost. */
export function heldMove(
  landform: Landform,
  by: MapPoint,
  { width, height }: MapSides,
): Landform {
  const { x, z } = middleOf(landform);
  return movedLandform(landform, {
    x: held(x + by.x, width) - x,
    z: held(z + by.z, height) - z,
  });
}

/** The document with the heights of its landforms raised, for a change of sea level. A path
 *  has them also while it does not use them, and it can later. */
export function raiseLandforms(doc: MapDoc, by: number): MapDoc {
  if (landformsOf(doc).length === 0) return doc;
  const up = <T extends { height: number }>(at: T): T => ({
    ...at,
    height: at.height + by,
  });
  return withLandforms(
    doc,
    landformsOf(doc).map((one) =>
      one.kind === "ramp"
        ? { ...one, from: up(one.from), to: up(one.to) }
        : { ...up(one), points: one.points.map(up) },
    ),
  );
}

/** The top landform with its flat middle at a place on the map. */
export const landformAt = <T extends Landform>(
  landforms: readonly T[],
  at: MapPoint,
): T | undefined => landforms.findLast((one) => isOnMiddle(one, at));
