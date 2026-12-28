/**
 * What can be done to a map's point overlays and their points (issue #7238).
 *
 * Every function takes the document and answers a new one, so a change is one
 * `change` call and one undo step. An overlay is found by its index, because a
 * file changed by hand can hold a key twice. An edit that cannot be done answers
 * the same document.
 *
 * Which files are removed for a renamed or deleted overlay is in
 * `overlayPlan.ts`. Points follow "Mirror what I place" as metal spots do, and
 * the points of one overlay never touch those of another.
 *
 * A point's kind is picked here and saved (issue #7241), so the view, the file
 * and every player agree. It is part of the edit that causes it, so undo takes it
 * back and redo gives the same pick. A point is Automatic unless `chosen` is set,
 * or when the kind it was given by hand is not one of the overlay's.
 */

import { clampToMap } from "@/placement/pointer";

import type {
  MapDoc,
  MapPoint,
  OverlayPoint,
  PointKind,
  PointOverlay,
} from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { UNMARKED } from "./placedCopies";
import {
  changeThing,
  copiesAt,
  deleteThing,
  type ListEdit,
  placeThing,
} from "./placedEdits";
import { allowedKinds, kindOf, pickKind } from "./pointKinds";
import { normalRot } from "./symmetry";

/** Why a key cannot be used. */
export type KeyProblem = "form" | "reserved" | "used";

/** File names that Windows does not allow. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

/** The longest key whose file can be written. A file name can have 255 bytes. `.lua`
 *  takes 4, and the name the file has while it is written adds up to 37. The same as
 *  `LONGEST_KEY` in `overlays.rs`. */
export const LONGEST_KEY = 255 - 4 - 37;

/** What is wrong with `key` for an overlay beside those with the keys `others`,
 *  or null. */
export function keyProblem(
  key: string,
  others: readonly string[],
): KeyProblem | null {
  if (!/^[a-z][a-z0-9_]*$/.test(key) || key.length > LONGEST_KEY) return "form";
  if (RESERVED.test(key)) return "reserved";
  return others.includes(key) ? "used" : null;
}

/** An id that can go into a file. The same as `good_id` in `overlays.rs`. */
export const GOOD_ID = new RegExp(`^[a-z0-9_-]{1,${LONGEST_KEY}}$`);

/** What names the overlay in its file. One saved with no id has its key. */
export const overlayId = ({ id, key }: PointOverlay) =>
  id !== undefined && GOOD_ID.test(id) ? id : key;

/** The colours a new overlay is given. None is the metal marker's yellow. */
export const OVERLAY_COLOURS = [
  "#38bdf8",
  "#f472b6",
  "#4ade80",
  "#fb923c",
  "#a78bfa",
  "#f87171",
] as const;

/** The first colour that no overlay has. With all taken they go round again. */
export function newOverlayColour(overlays: readonly PointOverlay[]): string {
  const taken = new Set(overlays.map((one) => one.color.toLowerCase()));
  return (
    OVERLAY_COLOURS.find((colour) => !taken.has(colour)) ??
    OVERLAY_COLOURS[overlays.length % OVERLAY_COLOURS.length]
  );
}

/** Whether each of these that is given is a number that can be saved. JSON writes
 *  any other as null, and the project then does not open. */
const finite = (...numbers: (number | undefined)[]) =>
  numbers.every((n) => n === undefined || Number.isFinite(n));

/** The document with `overlays`. `gone`, which is no longer one of them, is listed as
 *  deleted. */
function withOverlays(
  doc: MapDoc,
  overlays: PointOverlay[],
  gone?: PointOverlay,
): MapDoc {
  const next: MapDoc = { ...doc, overlays };
  if (overlays.length === 0) delete next.overlays;
  if (gone)
    next.deletedOverlays = [
      ...(doc.deletedOverlays ?? []),
      overlayId(gone),
      ...(gone.from === undefined ? [] : [gone.from]),
    ];
  return next;
}

const overlaysOf = (doc: MapDoc) => doc.overlays ?? [];

export function addOverlay(doc: MapDoc, overlay: PointOverlay): MapDoc {
  const overlays = overlaysOf(doc);
  const keys = overlays.map((one) => one.key);
  return keyProblem(overlay.key, keys)
    ? doc
    : withOverlays(doc, [...overlays, overlay]);
}

/** With `over`, the author agreed to replace the file with that digest. A yes to the
 *  file of the old key ends. */
export function renameOverlay(
  doc: MapDoc,
  index: number,
  key: string,
  over?: string,
): MapDoc {
  const overlays = overlaysOf(doc);
  const old = overlays[index];
  if (!old || old.key === key) return doc;
  const others = overlays.filter((_, i) => i !== index).map((one) => one.key);
  if (keyProblem(key, others)) return doc;
  const { over: _, ...rest } = old;
  const next = {
    ...{ ...rest, key, id: overlayId(old) },
    ...(over !== undefined && { over }),
  };
  return withOverlays(
    doc,
    overlays.map((one, i) => (i === index ? next : one)),
  );
}

/** The overlay at `index` is to replace the file with this digest. */
export const replaceFile = (
  doc: MapDoc,
  index: number,
  digest: string,
): MapDoc => {
  const old = overlaysOf(doc)[index];
  return old ? withOverlay(doc, index, { ...old, over: digest }) : doc;
};

/** Put `overlay`, as read from a file, in place of the one at `index`, which
 *  keeps its colour. The old one is deleted. */
export function takeOverlay(
  doc: MapDoc,
  index: number,
  overlay: PointOverlay,
): MapDoc {
  const overlays = overlaysOf(doc);
  const old = overlays[index];
  if (!old) return doc;
  const others = overlays.filter((_, i) => i !== index).map((one) => one.key);
  if (keyProblem(overlay.key, others)) return doc;
  return withOverlays(
    doc,
    overlays.map((one, i) =>
      i === index ? { ...overlay, color: old.color } : one,
    ),
    old,
  );
}

/** The overlay at `index` with `change`. Empty text takes a name, a description or
 *  a name of the value away. */
export function changeOverlay(
  doc: MapDoc,
  index: number,
  change: Partial<
    Pick<PointOverlay, "name" | "description" | "color" | "valueName">
  >,
): MapDoc {
  const old = overlaysOf(doc)[index];
  if (!old) return doc;
  const next = { ...old, ...change };
  for (const field of ["name", "description", "valueName"] as const)
    if (!next[field]) delete next[field];
  return withOverlay(doc, index, next);
}

export function deleteOverlay(doc: MapDoc, index: number): MapDoc {
  const overlays = overlaysOf(doc);
  const old = overlays[index];
  if (!old) return doc;
  return withOverlays(
    doc,
    overlays.filter((_, i) => i !== index),
    old,
  );
}

const withOverlay = (
  doc: MapDoc,
  index: number,
  overlay: PointOverlay,
): MapDoc => ({
  ...doc,
  overlays: overlaysOf(doc).map((one, i) => (i === index ? overlay : one)),
});

/** A new document, and which point of the overlay the edit leaves selected. */
export interface PointEdit {
  doc: MapDoc;
  selected: number | null;
}

function editPoints(
  doc: MapDoc,
  index: number,
  edit: (points: OverlayPoint[]) => ListEdit<OverlayPoint>,
): PointEdit {
  const overlay = overlaysOf(doc)[index];
  if (!overlay) return { doc, selected: null };
  const { list, selected } = edit(overlay.points);
  return {
    doc:
      list === overlay.points
        ? doc
        : withOverlay(doc, index, { ...overlay, points: list }),
    selected,
  };
}

/** Add a point at `at` to the overlay at `index`, with its mirrored copies, which
 *  get the same value and kind. */
export function placePoint(
  doc: MapDoc,
  index: number,
  at: MapPoint,
  { rot, value, kind }: Pick<OverlayPoint, "rot" | "value" | "kind">,
  rule: MirrorRule,
): PointEdit {
  if (!finite(at.x, at.z, rot, value)) return { doc, selected: null };
  const placed: OverlayPoint = {
    x: at.x,
    z: at.z,
    rot: normalRot(rot),
    ...(value !== undefined && { value }),
    ...(kind !== undefined && { kind }),
  };
  return editPoints(doc, index, (points) =>
    placeThing<OverlayPoint>(points, placed, rule, UNMARKED),
  );
}

/** Change where a point is or which way it faces, and its copies with it. */
function changePoint(
  doc: MapDoc,
  index: number,
  point: number,
  change: Partial<Pick<OverlayPoint, "x" | "z" | "rot">>,
  rule: MirrorRule,
): PointEdit {
  return editPoints(doc, index, (points) =>
    changeThing<OverlayPoint>(
      points,
      point,
      { ...points[point], ...change },
      rule,
      UNMARKED,
    ),
  );
}

/** Move a point to `to`, held on the map. Its copies follow. */
export function movePoint(
  doc: MapDoc,
  index: number,
  point: number,
  to: MapPoint,
  rule: MirrorRule,
): PointEdit {
  if (!finite(to.x, to.z)) return { doc, selected: point };
  const { x, z } = clampToMap(to, rule.worldWidth, rule.worldHeight);
  return changePoint(doc, index, point, { x, z }, rule);
}

/** Face a point `rot` degrees. Its copies face the mirrored way. */
export function turnPoint(
  doc: MapDoc,
  index: number,
  point: number,
  rot: number,
  rule: MirrorRule,
): PointEdit {
  if (!finite(rot)) return { doc, selected: point };
  return changePoint(doc, index, point, { rot: normalRot(rot) }, rule);
}

/** Take a point away, and its copies. */
export function deletePoint(
  doc: MapDoc,
  index: number,
  point: number,
  rule: MirrorRule,
): PointEdit {
  return editPoints(doc, index, (points) => deleteThing(points, point, rule));
}

/** Give a point `value`, or clear it. Its copies keep their own. An Automatic
 *  point whose kind the value no longer allows is picked for again. */
export function setPointValue(
  doc: MapDoc,
  index: number,
  point: number,
  value: number | undefined,
  random: () => number = Math.random,
): MapDoc {
  const overlay = overlaysOf(doc)[index];
  if (!overlay?.points[point] || !finite(value)) return doc;
  const points = overlay.points.map((one, i) => {
    if (i !== point) return one;
    const next = { ...one, value };
    if (value === undefined) delete next.value;
    return stale(overlay, next)
      ? automatic(next, pickKind(overlay.kinds, value, random))
      : next;
  });
  return withOverlay(doc, index, { ...overlay, points });
}

const isAutomatic = (overlay: PointOverlay, point: OverlayPoint) =>
  !point.chosen || (point.kind !== undefined && !kindOf(overlay, point));

const allows = (
  kinds: readonly PointKind[],
  value: number | undefined,
  id: string | undefined,
) => allowedKinds(kinds, value).some((one) => one.id === id);

/** Whether an Automatic point has a kind the rule no longer allows, or none. */
const stale = (overlay: PointOverlay, point: OverlayPoint) =>
  isAutomatic(overlay, point) &&
  !allows(overlay.kinds, point.value, point.kind);

/** `point` on Automatic with the kind `id`, or itself when it is so already. */
function automatic(point: OverlayPoint, id: string | undefined): OverlayPoint {
  if (!point.chosen && point.kind === id) return point;
  const { chosen: _, kind: __, ...rest } = point;
  return id === undefined ? rest : { ...rest, kind: id };
}

/**
 * The overlay with a new pick for each point that is `due`. A point's mirrored
 * copies that are due too get the same kind, where their value allows it.
 */
function picked(
  overlay: PointOverlay,
  due: (overlay: PointOverlay, point: OverlayPoint) => boolean,
  rule: MirrorRule,
  random: () => number,
): PointOverlay {
  const { kinds, points } = overlay;
  const waiting = points.map((point) => due(overlay, point));
  const next = [...points];
  points.forEach((point, i) => {
    if (!waiting[i]) return;
    const id = pickKind(kinds, point.value, random);
    for (const at of [i, ...copiesAt(points, i, point, rule)]) {
      if (at === null || !waiting[at]) continue;
      if (at !== i && !allows(kinds, points[at].value, id)) continue;
      waiting[at] = false;
      next[at] = automatic(points[at], id);
    }
  });
  return next.every((point, i) => point === points[i])
    ? overlay
    : { ...overlay, points: next };
}

/** A new kind, with no feature and the lowest From the others have, so that no
 *  point loses its kind to it. */
export function addKind(
  doc: MapDoc,
  index: number,
  rule: MirrorRule,
  random: () => number = Math.random,
): MapDoc {
  const old = overlaysOf(doc)[index];
  if (!old) return doc;
  const froms = old.kinds.flatMap((kind) => kind.from ?? []);
  const blank = froms.length === 0 || froms.length < old.kinds.length;
  const kinds = [
    ...old.kinds,
    { id: crypto.randomUUID(), ...(!blank && { from: Math.min(...froms) }) },
  ];
  return withOverlay(
    doc,
    index,
    picked({ ...old, kinds }, stale, rule, random),
  );
}

/** The kind `id` with `change`. An empty feature, picture or From is taken away.
 *  Only a change of From picks for points again. */
export function changeKind(
  doc: MapDoc,
  index: number,
  id: string,
  change: Partial<Pick<PointKind, "feature" | "picture" | "from">>,
  rule: MirrorRule,
  random: () => number = Math.random,
): MapDoc {
  const old = overlaysOf(doc)[index];
  const kind = old?.kinds.find((one) => one.id === id);
  if (!old || !kind || !finite(change.from)) return doc;
  const next = { ...kind, ...change };
  if (!next.feature) delete next.feature;
  if (!next.picture) delete next.picture;
  if (next.from === undefined) delete next.from;
  if (
    next.feature === kind.feature &&
    next.picture === kind.picture &&
    next.from === kind.from
  )
    return doc;
  const overlay = {
    ...old,
    kinds: old.kinds.map((one) => (one === kind ? next : one)),
  };
  return withOverlay(
    doc,
    index,
    next.from === kind.from ? overlay : picked(overlay, stale, rule, random),
  );
}

/** Take a kind away. A point that had it by hand goes back to Automatic. */
export function deleteKind(
  doc: MapDoc,
  index: number,
  id: string,
  rule: MirrorRule,
  random: () => number = Math.random,
): MapDoc {
  const old = overlaysOf(doc)[index];
  if (!old?.kinds.some((one) => one.id === id)) return doc;
  const kinds = old.kinds.filter((one) => one.id !== id);
  return withOverlay(
    doc,
    index,
    picked({ ...old, kinds }, stale, rule, random),
  );
}

/** Give one point the kind `id` by hand, none for null, or put it back on
 *  Automatic for undefined. Its copies keep their own. */
export function choosePointKind(
  doc: MapDoc,
  index: number,
  point: number,
  id: string | null | undefined,
  random: () => number = Math.random,
): MapDoc {
  const overlay = overlaysOf(doc)[index];
  const old = overlay?.points[point];
  if (!old) return doc;
  let next: OverlayPoint;
  if (id === undefined) {
    const { chosen: _, ...free } = old;
    next = stale(overlay, free)
      ? automatic(free, pickKind(overlay.kinds, free.value, random))
      : free;
  } else {
    const { kind: _, ...rest } = old;
    next = { ...rest, ...(id !== null && { kind: id }), chosen: true };
  }
  const points = overlay.points.map((one, i) => (i === point ? next : one));
  return withOverlay(doc, index, { ...overlay, points });
}

/** Pick for every Automatic point of the overlay. */
export function pickAgain(
  doc: MapDoc,
  index: number,
  rule: MirrorRule,
  random: () => number = Math.random,
): MapDoc {
  const old = overlaysOf(doc)[index];
  if (!old) return doc;
  const next = picked(old, isAutomatic, rule, random);
  return next === old ? doc : withOverlay(doc, index, next);
}

/** Whether Pick again has a point to pick for. */
export const canPickAgain = (overlay: PointOverlay) =>
  overlay.kinds.length > 0 &&
  overlay.points.some((point) => isAutomatic(overlay, point));

/** The document with the kinds that had the feature `from` given `to`, whatever
 *  the case, or itself when none had it. */
export function renameKindFeature(
  doc: MapDoc,
  from: string,
  to: string,
): MapDoc {
  const has = (kind: PointKind) =>
    kind.feature?.toLowerCase() === from.toLowerCase();
  if (!overlaysOf(doc).some((one) => one.kinds.some(has))) return doc;
  return {
    ...doc,
    overlays: overlaysOf(doc).map((overlay) => ({
      ...overlay,
      kinds: overlay.kinds.map((kind) =>
        has(kind) ? { ...kind, feature: to } : kind,
      ),
    })),
  };
}
