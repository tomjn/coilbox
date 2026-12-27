/**
 * What can be done to a map's point overlays and their points (issue #7238).
 *
 * Every function takes the document and answers a new one, so a change is one
 * `change` call and one undo step. An overlay is found by its index, because a
 * file changed by hand can hold a key twice. An edit that cannot be done answers
 * the same document.
 *
 * Renaming or deleting an overlay puts its old key in `removedOverlays` in the
 * same edit, so that the file written for it can be removed. Points follow
 * "Mirror what I place" as metal spots do, and the points of one overlay never
 * touch those of another.
 */

import { clampToMap } from "@/placement/pointer";

import type { MapDoc, MapPoint, OverlayPoint, PointOverlay } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { UNMARKED } from "./placedCopies";
import {
  changeThing,
  deleteThing,
  type ListEdit,
  placeThing,
} from "./placedEdits";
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

/** The document with `overlays`, with `old` listed as removed unless an overlay
 *  still has it or it was never allowed, and `used` taken off the list. */
function withKeys(
  doc: MapDoc,
  overlays: PointOverlay[],
  old?: string,
  used?: string,
): MapDoc {
  const removed = new Set(doc.removedOverlays);
  // No file is written for a key that was never allowed.
  if (
    old !== undefined &&
    !keyProblem(old, []) &&
    !overlays.some((one) => one.key === old)
  )
    removed.add(old);
  if (used !== undefined) removed.delete(used);
  const next: MapDoc = { ...doc, overlays, removedOverlays: [...removed] };
  if (overlays.length === 0) delete next.overlays;
  if (removed.size === 0) delete next.removedOverlays;
  return next;
}

const overlaysOf = (doc: MapDoc) => doc.overlays ?? [];

export function addOverlay(doc: MapDoc, overlay: PointOverlay): MapDoc {
  const overlays = overlaysOf(doc);
  const keys = overlays.map((one) => one.key);
  return keyProblem(overlay.key, keys)
    ? doc
    : withKeys(doc, [...overlays, overlay], undefined, overlay.key);
}

export function renameOverlay(doc: MapDoc, index: number, key: string): MapDoc {
  const overlays = overlaysOf(doc);
  const old = overlays[index];
  if (!old || old.key === key) return doc;
  const others = overlays.filter((_, i) => i !== index).map((one) => one.key);
  if (keyProblem(key, others)) return doc;
  return withKeys(
    doc,
    overlays.map((one, i) => (i === index ? { ...one, key } : one)),
    old.key,
    key,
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
  return withKeys(
    doc,
    overlays.filter((_, i) => i !== index),
    old.key,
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

/** Give a point `value`, or clear it. Its copies keep their own. */
export function setPointValue(
  doc: MapDoc,
  index: number,
  point: number,
  value: number | undefined,
): MapDoc {
  const overlay = overlaysOf(doc)[index];
  if (!overlay?.points[point] || !finite(value)) return doc;
  const points = overlay.points.map((one, i) => {
    if (i !== point) return one;
    const next = { ...one, value };
    if (value === undefined) delete next.value;
    return next;
  });
  return withOverlay(doc, index, { ...overlay, points });
}
