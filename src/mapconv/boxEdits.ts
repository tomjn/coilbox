/**
 * What the Start boxes tool does to a map's start boxes (issue #6078).
 *
 * Every function takes the document's `startBoxes` and answers a new list, so a
 * change is one `change` call and one undo step. Positions are whole elmos from
 * the map's north west corner. A "box" here is one entry of the list, which
 * holds one or more shapes (polygons) and its start points.
 *
 * With "Mirror what I place" on, finishing a shape adds its mirrored copies as
 * boxes of their own. The document keeps no link between a shape and its
 * copies, so they are found by position: the copy of a shape is another shape
 * with a corner at each of its mirrored corners. Edits to a shape or a start
 * point are made to the copies too, as the Metal and Features tools do. Pure
 * arithmetic, so it tests without a scene.
 */

import { clampToMap } from "@/placement/pointer";
import { GRID } from "@/startbox/geometry";
import { pointInPolygon } from "@/startbox/polygon";
import type { MapStartBox } from "./bindings";
import type { MapPoint, StartBox } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { copyFolds, isAnyAngle } from "./symmetry";

/** A shape needs this many corners to hold any ground. */
export const MIN_CORNERS = 3;

/** How far apart, in elmos, two positions can be and still be the same place.
 *  Positions are whole elmos. A ring or a line turns a rounded point, which can then be 0.71 out
 *  along one side of the map, and the copy it is compared with is rounded by up to 0.5. */
const SAME_PLACE = 1.5;

export interface ShapeRef {
  box: number;
  shape: number;
}

export interface CornerRef extends ShapeRef {
  corner: number;
}

export interface PointRef {
  box: number;
  point: number;
}

/** What is selected: a box, and perhaps one of its corners or start points. */
export type BoxSelection =
  | { kind: "box"; box: number }
  | ({ kind: "corner" } & CornerRef)
  | ({ kind: "point" } & PointRef)
  | null;

export interface BoxEdit {
  boxes: StartBox[];
  selected: BoxSelection;
}

export const near = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.z - b.z) <= SAME_PLACE;

/** A position held on the map, in whole elmos. */
export function onMap(at: MapPoint, rule: MirrorRule): MapPoint {
  const held = clampToMap(at, rule.worldWidth, rule.worldHeight);
  return { x: Math.round(held.x), z: Math.round(held.z) };
}

/** Whether a copy with these places reaches outside the map, which only a ring's or a line's can. A
 *  copy of rounded places can be out by a rounding. */
export const leavesMap = (places: MapPoint[], rule: MirrorRule): boolean =>
  isAnyAngle(rule.symmetry) &&
  places.some(
    ({ x, z }) =>
      Math.min(x, z) < -SAME_PLACE ||
      x > rule.worldWidth + SAME_PLACE ||
      z > rule.worldHeight + SAME_PLACE,
  );

/** The four corners of the rectangle dragged from `a` to `b`, or null when it
 *  has no width or no height. */
export function rectangle(a: MapPoint, b: MapPoint): MapPoint[] | null {
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x, b.x);
  const top = Math.min(a.z, b.z);
  const bottom = Math.max(a.z, b.z);
  if (left === right || top === bottom) return null;
  return [
    { x: left, z: top },
    { x: right, z: top },
    { x: right, z: bottom },
    { x: left, z: bottom },
  ];
}

const insideShape = (shape: MapPoint[], at: MapPoint): boolean =>
  pointInPolygon(
    [at.x, at.z],
    shape.map((c) => [c.x, c.z] as const),
  );

/** Whether a position is inside any of a box's shapes. */
export function insideBox(box: StartBox, at: MapPoint): boolean {
  return box.boxes.some((shape) => insideShape(shape, at));
}

const SIDES = [
  ["East", "E"],
  ["South east", "SE"],
  ["South", "S"],
  ["South west", "SW"],
  ["West", "W"],
  ["North west", "NW"],
  ["North", "N"],
  ["North east", "NE"],
] as const;

/**
 * The names a new box is given: the compass direction from the map's centre to
 * the middle of the shape, each of the eight taking an eighth of the circle. A
 * shape in the very middle is "Box". A name already taken gets a number. These
 * are written into the map's file, so they are not translated.
 */
export function sideNames(
  shape: MapPoint[],
  taken: StartBox[],
  rule: MirrorRule,
): { nameLong: string; nameShort: string } {
  const xs = shape.map((c) => c.x);
  const zs = shape.map((c) => c.z);
  // As shares of the map, so the corners of a wide map are still diagonals.
  const east = (Math.min(...xs) + Math.max(...xs)) / 2 / rule.worldWidth - 0.5;
  const south =
    (Math.min(...zs) + Math.max(...zs)) / 2 / rule.worldHeight - 0.5;
  const eighth = Math.round(Math.atan2(south, east) / (Math.PI / 4));
  const [long, short] =
    east === 0 && south === 0 ? ["Box", "B"] : SIDES[(eighth + 8) % 8];
  const used = new Set(taken.map((b) => b.nameLong));
  if (!used.has(long)) return { nameLong: long, nameShort: short };
  let n = 2;
  while (used.has(`${long} ${n}`)) n++;
  return { nameLong: `${long} ${n}`, nameShort: `${short}${n}` };
}

/** Whether two shapes have the same corners, in any order. */
export function sameShape(a: MapPoint[], b: MapPoint[]): boolean {
  return (
    a.length === b.length && a.every((c) => b.some((other) => near(c, other)))
  );
}

/**
 * A finished shape as a new box, with a box for each mirrored copy of it. A
 * copy that would lie on a shape already there, as the copy of a shape across
 * the axis does, is left out, and so is one with a corner outside the map. Fewer than
 * three corners changes nothing.
 */
export function addBox(
  boxes: StartBox[],
  corners: MapPoint[],
  rule: MirrorRule,
): BoxEdit {
  const shape = corners.map((c) => onMap(c, rule));
  if (shape.length < MIN_CORNERS) return { boxes, selected: null };
  const next = [...boxes];
  const add = (s: MapPoint[]) =>
    next.push({ ...sideNames(s, next, rule), startPoints: [], boxes: [s] });
  add(shape);
  if (rule.on) {
    for (const fold of copyFolds(
      rule.symmetry,
      rule.worldWidth,
      rule.worldHeight,
    )) {
      if (leavesMap(shape.map(fold), rule)) continue;
      const copy = shape.map((c) => onMap(fold(c), rule));
      if (!next.some((b) => b.boxes.some((s) => sameShape(s, copy)))) add(copy);
    }
  }
  return { boxes: next, selected: { kind: "box", box: boxes.length } };
}

/** A shape's copies: the other shapes that lie where the symmetry puts it, with
 *  the function that takes a point across to each. */
function twins(boxes: StartBox[], of: ShapeRef, rule: MirrorRule) {
  const shape = boxes[of.box]?.boxes[of.shape];
  if (!shape || !rule.on) return [];
  const claimed = new Set([`${of.box}.${of.shape}`]);
  const found: (ShapeRef & { fold: (p: MapPoint) => MapPoint })[] = [];
  for (const fold of copyFolds(
    rule.symmetry,
    rule.worldWidth,
    rule.worldHeight,
  )) {
    const copy = shape.map(fold);
    for (const [box, entry] of boxes.entries()) {
      const at = entry.boxes.findIndex(
        (s, i) => !claimed.has(`${box}.${i}`) && sameShape(s, copy),
      );
      if (at < 0) continue;
      claimed.add(`${box}.${at}`);
      found.push({ box, shape: at, fold });
      break;
    }
  }
  return found;
}

/** The shapes of other boxes that change with a box. */
export const boxCopies = (
  boxes: StartBox[],
  box: number,
  rule: MirrorRule,
): ShapeRef[] =>
  (boxes[box]?.boxes ?? []).flatMap((_, shape) =>
    twins(boxes, { box, shape }, rule)
      .filter((twin) => twin.box !== box)
      .map((twin) => ({ box: twin.box, shape: twin.shape })),
  );

/** `boxes` with one shape replaced, or removed with null. */
function withShape(
  boxes: StartBox[],
  at: ShapeRef,
  shape: MapPoint[] | null,
): StartBox[] {
  return boxes.map((entry, box) =>
    box !== at.box
      ? entry
      : {
          ...entry,
          boxes: entry.boxes.flatMap((s, i) =>
            i !== at.shape ? [s] : shape ? [shape] : [],
          ),
        },
  );
}

/** `boxes` without the copies in `gone`, which a change to the shape at `kept` took off the
 *  map, and where that shape is then. A box left with no shape goes too. */
function withoutShapes(
  boxes: StartBox[],
  gone: ShapeRef[],
  kept: ShapeRef,
): { boxes: StartBox[]; kept: ShapeRef } {
  if (gone.length === 0) return { boxes, kept };
  const isGone = (box: number, shape: number) =>
    gone.some((one) => one.box === box && one.shape === shape);
  const isEmpty = (box: number) =>
    gone.some((one) => one.box === box) &&
    boxes[box].boxes.every((_, shape) => isGone(box, shape));
  const before = (count: number, is: (n: number) => boolean) =>
    Array.from({ length: count }, (_, n) => n).filter(is).length;
  return {
    boxes: boxes
      .map((entry, box) => ({
        ...entry,
        boxes: entry.boxes.filter((_, shape) => !isGone(box, shape)),
      }))
      .filter((_, box) => !isEmpty(box)),
    kept: {
      box: kept.box - before(kept.box, isEmpty),
      shape: kept.shape - before(kept.shape, (n) => isGone(kept.box, n)),
    },
  };
}

/** `boxes` with the copies that a changed shape had no room for on the map and now has,
 *  each a box of its own with the shape's start points. */
function withReturned(
  boxes: StartBox[],
  was: MapPoint[],
  { boxes: shapes, startPoints }: StartBox,
  shape: number,
  rule: MirrorRule,
): StartBox[] {
  if (!rule.on || !isAnyAngle(rule.symmetry)) return boxes;
  const is = shapes[shape];
  const next = [...boxes];
  const own = startPoints.filter((p) => insideShape(is, p));
  for (const fold of copyFolds(
    rule.symmetry,
    rule.worldWidth,
    rule.worldHeight,
  )) {
    if (!leavesMap(was.map(fold), rule) || leavesMap(is.map(fold), rule))
      continue;
    const [copy, points] = [is, own].map((places) =>
      places.map((p) => onMap(fold(p), rule)),
    );
    if (next.some((b) => b.boxes.some((s) => sameShape(s, copy)))) continue;
    next.push({
      ...sideNames(copy, next, rule),
      startPoints: points,
      boxes: [copy],
    });
  }
  return next;
}

/** Move a corner, and the same corner of each copy. In a ring or across a line, a copy that this takes off
 *  the map goes, and one that it brings onto the map comes. */
export function moveCorner(
  boxes: StartBox[],
  ref: CornerRef,
  to: MapPoint,
  rule: MirrorRule,
): BoxEdit {
  const old = boxes[ref.box]?.boxes[ref.shape]?.[ref.corner];
  if (!old) return { boxes, selected: null };
  const target = onMap(to, rule);
  let next = withShape(
    boxes,
    ref,
    boxes[ref.box].boxes[ref.shape].map((c, i) =>
      i === ref.corner ? target : c,
    ),
  );
  const entry = next[ref.box];
  const gone: ShapeRef[] = [];
  for (const twin of twins(boxes, ref, rule)) {
    if (leavesMap(entry.boxes[ref.shape].map(twin.fold), rule)) {
      gone.push(twin);
      continue;
    }
    const place = twin.fold(old);
    next = withShape(
      next,
      twin,
      next[twin.box].boxes[twin.shape].map((c) =>
        near(c, place) ? onMap(twin.fold(target), rule) : c,
      ),
    );
  }
  next = withReturned(
    next,
    boxes[ref.box].boxes[ref.shape],
    entry,
    ref.shape,
    rule,
  );
  const left = withoutShapes(next, gone, ref);
  return {
    boxes: left.boxes,
    selected: { kind: "corner", corner: ref.corner, ...left.kept },
  };
}

/**
 * Move a box with its start points, held on the map as a whole so that it keeps its
 * shape at an edge, and the copies of its shapes and points with it. A copied point
 * stays where it is when the move would put it outside its own box. In a ring or across a line, a copy that
 * this takes off the map goes, and one that it brings onto the map comes.
 */
export function moveBox(
  boxes: StartBox[],
  box: number,
  by: MapPoint,
  rule: MirrorRule,
): BoxEdit {
  const entry = boxes[box];
  if (!entry) return { boxes, selected: null };
  const all = [...entry.boxes.flat(), ...entry.startPoints];
  const held = (axis: "x" | "z", side: number) => {
    const at = all.map((p) => p[axis]);
    // One that is off the map already does not jump back onto it.
    const least = Math.min(0, -Math.min(...at));
    const most = Math.max(0, side - Math.max(...at));
    return Math.min(most, Math.max(least, by[axis]));
  };
  const x = held("x", rule.worldWidth);
  const z = held("z", rule.worldHeight);
  const moved = (p: MapPoint): MapPoint => ({ x: p.x + x, z: p.z + z });
  let next = boxes.map((b, i) =>
    i === box
      ? {
          ...b,
          boxes: b.boxes.map((shape) => shape.map(moved)),
          startPoints: b.startPoints.map(moved),
        }
      : b,
  );
  const own = next[box];
  const gone: ShapeRef[] = [];
  entry.boxes.forEach((corners, shape) => {
    for (const twin of twins(boxes, { box, shape }, rule)) {
      if (twin.box === box) continue;
      if (leavesMap(own.boxes[shape].map(twin.fold), rule)) {
        gone.push(twin);
        continue;
      }
      const copy = boxes[twin.box].boxes[twin.shape].map((c) => {
        const from = corners.find((own) => near(c, twin.fold(own)));
        return from ? onMap(twin.fold(moved(from)), rule) : c;
      });
      next = withShape(next, twin, copy);
    }
  });
  entry.startPoints.forEach((own, point) => {
    for (const twin of pointTwins(boxes, { box, point }, rule)) {
      if (twin.box === box) continue;
      const place = twin.fold(moved(own));
      const to = onMap(place, rule);
      if (!leavesMap([place], rule) && insideBox(next[twin.box], to))
        next = withPoints(next, twin.box, (points) =>
          points.map((p, i) => (i === twin.point ? to : p)),
        );
    }
  });
  entry.boxes.forEach((was, shape) => {
    next = withReturned(next, was, own, shape, rule);
  });
  const left = withoutShapes(next, gone, { box, shape: 0 });
  return { boxes: left.boxes, selected: { kind: "box", box: left.kept.box } };
}

/** Add a corner at `at` between the corner `ref.corner` and the one after it,
 *  and in the same edge of each copy. */
export function insertCorner(
  boxes: StartBox[],
  ref: CornerRef,
  at: MapPoint,
  rule: MirrorRule,
): BoxEdit {
  const shape = boxes[ref.box]?.boxes[ref.shape];
  if (!shape) return { boxes, selected: null };
  const added = onMap(at, rule);
  const from = shape[ref.corner];
  const to = shape[(ref.corner + 1) % shape.length];
  const after = (s: MapPoint[], i: number, p: MapPoint) => [
    ...s.slice(0, i + 1),
    p,
    ...s.slice(i + 1),
  ];
  let next = withShape(boxes, ref, after(shape, ref.corner, added));
  for (const twin of twins(boxes, ref, rule)) {
    const other = next[twin.box].boxes[twin.shape];
    const a = twin.fold(from);
    const b = twin.fold(to);
    // A mirrored shape goes round the other way, so the edge may run b to a.
    const i = other.findIndex((c, k) => {
      const d = other[(k + 1) % other.length];
      return (near(c, a) && near(d, b)) || (near(c, b) && near(d, a));
    });
    if (i < 0) continue;
    next = withShape(
      next,
      twin,
      after(other, i, onMap(twin.fold(added), rule)),
    );
  }
  return {
    boxes: next,
    selected: { kind: "corner", ...ref, corner: ref.corner + 1 },
  };
}

/**
 * Remove a corner, and the same corner of each copy. A shape left with fewer
 * than three is removed, and a box left with no shape is removed with its start
 * points.
 */
export function deleteCorner(
  boxes: StartBox[],
  ref: CornerRef,
  rule: MirrorRule,
): BoxEdit {
  const old = boxes[ref.box]?.boxes[ref.shape]?.[ref.corner];
  if (!old) return { boxes, selected: null };
  const without = (s: MapPoint[], place: MapPoint) => {
    const i = s.findIndex((c) => near(c, place));
    const left = s.filter((_, k) => k !== i);
    return left.length < MIN_CORNERS ? null : left;
  };
  const changes = [
    { ...ref, left: without(boxes[ref.box].boxes[ref.shape], old) },
    ...twins(boxes, ref, rule).map((t) => ({
      ...t,
      left: without(boxes[t.box].boxes[t.shape], t.fold(old)),
    })),
  ];
  // From the last shape back, so a removal does not move one still to change.
  changes.sort((a, b) => b.box - a.box || b.shape - a.shape);
  let next = boxes;
  for (const change of changes) next = withShape(next, change, change.left);
  const gone = new Set(
    changes.map((c) => c.box).filter((b) => next[b].boxes.length === 0),
  );
  const box = ref.box - [...gone].filter((b) => b < ref.box).length;
  return {
    boxes: next.filter((_, i) => !gone.has(i)),
    selected: gone.has(ref.box) ? null : { kind: "box", box },
  };
}

/** Remove a box, and each box that is a copy of it: one with a copy of every
 *  shape, all made by the same fold, and nothing else. */
export function deleteBox(
  boxes: StartBox[],
  box: number,
  rule: MirrorRule,
): BoxEdit {
  const entry = boxes[box];
  if (!entry) return { boxes, selected: null };
  const gone = new Set([box]);
  const folds =
    rule.on && entry.boxes.length > 0
      ? copyFolds(rule.symmetry, rule.worldWidth, rule.worldHeight)
      : [];
  for (const fold of folds) {
    const copies = entry.boxes.map((shape) => shape.map(fold));
    const twin = boxes.findIndex(
      ({ boxes: shapes }, i) =>
        !gone.has(i) &&
        shapes.length === copies.length &&
        copies.every((copy) => shapes.some((s) => sameShape(s, copy))) &&
        shapes.every((s) => copies.some((copy) => sameShape(s, copy))),
    );
    if (twin >= 0) gone.add(twin);
  }
  return { boxes: boxes.filter((_, i) => !gone.has(i)), selected: null };
}

/** `boxes` with one box's start points changed. */
function withPoints(
  boxes: StartBox[],
  box: number,
  change: (points: MapPoint[]) => MapPoint[],
): StartBox[] {
  return boxes.map((b, i) =>
    i === box ? { ...b, startPoints: change(b.startPoints) } : b,
  );
}

/**
 * Add a start point to a box, and its mirrored copies to the boxes they land
 * in. Null when `at` is outside the box, which is refused.
 */
export function addStartPoint(
  boxes: StartBox[],
  box: number,
  at: MapPoint,
  rule: MirrorRule,
): BoxEdit | null {
  const entry = boxes[box];
  const point = onMap(at, rule);
  if (!entry || !insideBox(entry, point)) return null;
  let next = withPoints(boxes, box, (p) => [...p, point]);
  if (rule.on) {
    for (const fold of copyFolds(
      rule.symmetry,
      rule.worldWidth,
      rule.worldHeight,
    )) {
      if (leavesMap([fold(point)], rule)) continue;
      const copy = onMap(fold(point), rule);
      if (next.some((b) => b.startPoints.some((p) => near(p, copy)))) continue;
      const into = next.findIndex((b) => insideBox(b, copy));
      if (into >= 0) next = withPoints(next, into, (p) => [...p, copy]);
    }
  }
  return {
    boxes: next,
    selected: { kind: "point", box, point: entry.startPoints.length },
  };
}

/** The start points that are copies of the one at `ref`. */
function pointTwins(boxes: StartBox[], ref: PointRef, rule: MirrorRule) {
  const old = boxes[ref.box]?.startPoints[ref.point];
  if (!old || !rule.on) return [];
  const claimed = new Set([`${ref.box}.${ref.point}`]);
  const found: (PointRef & { fold: (p: MapPoint) => MapPoint })[] = [];
  for (const fold of copyFolds(
    rule.symmetry,
    rule.worldWidth,
    rule.worldHeight,
  )) {
    const place = fold(old);
    for (const [box, entry] of boxes.entries()) {
      const at = entry.startPoints.findIndex(
        (p, i) => !claimed.has(`${box}.${i}`) && near(p, place),
      );
      if (at < 0) continue;
      claimed.add(`${box}.${at}`);
      found.push({ box, point: at, fold });
      break;
    }
  }
  return found;
}

/** Move a start point, and its copies. Null when `to` is outside its box. */
export function moveStartPoint(
  boxes: StartBox[],
  ref: PointRef,
  to: MapPoint,
  rule: MirrorRule,
): BoxEdit | null {
  const entry = boxes[ref.box];
  const target = onMap(to, rule);
  if (!entry?.startPoints[ref.point] || !insideBox(entry, target)) return null;
  const set = (list: StartBox[], at: PointRef, p: MapPoint) =>
    withPoints(list, at.box, (points) =>
      points.map((old, i) => (i === at.point ? p : old)),
    );
  let next = set(boxes, ref, target);
  for (const twin of pointTwins(boxes, ref, rule)) {
    const place = twin.fold(target);
    if (!leavesMap([place], rule)) next = set(next, twin, onMap(place, rule));
  }
  return { boxes: next, selected: { kind: "point", ...ref } };
}

/** Remove a start point, and its copies. */
export function deleteStartPoint(
  boxes: StartBox[],
  ref: PointRef,
  rule: MirrorRule,
): BoxEdit {
  if (!boxes[ref.box]?.startPoints[ref.point]) {
    return { boxes, selected: null };
  }
  const gone = [ref, ...pointTwins(boxes, ref, rule)];
  return {
    boxes: boxes.map((b, box) => ({
      ...b,
      startPoints: b.startPoints.filter(
        (_, point) => !gone.some((g) => g.box === box && g.point === point),
      ),
    })),
    selected: { kind: "box", box: ref.box },
  };
}

/** The boxes of a map's own file, as the document keeps them. A shape with too
 *  few corners to hold any ground is left out, as is a box left with none. */
export function fromMapBoxes(boxes: Omit<MapStartBox, "id">[]): StartBox[] {
  const point = ([x, z]: [number, number]) => ({ x, z });
  return boxes
    .map((b) => ({
      nameLong: b.nameLong ?? "",
      nameShort: b.nameShort ?? "",
      startPoints: b.startPoints.map(point),
      boxes: b.boxes
        .filter((s) => s.length >= MIN_CORNERS)
        .map((s) => s.map(point)),
    }))
    .filter((b) => b.boxes.length > 0);
}

/** A box's long or short name changed. */
export function renameBox(
  boxes: StartBox[],
  box: number,
  field: "nameLong" | "nameShort",
  name: string,
): StartBox[] {
  return boxes.map((b, i) => (i === box ? { ...b, [field]: name } : b));
}

/** A selection that still points at something, or null. A selection from before
 *  an undo can point past the end. */
export function heldSelection(
  boxes: StartBox[],
  selected: BoxSelection,
): BoxSelection {
  if (!selected) return null;
  const entry = boxes[selected.box];
  if (!entry) return null;
  if (
    (selected.kind === "corner" &&
      !entry.boxes[selected.shape]?.[selected.corner]) ||
    (selected.kind === "point" && !entry.startPoints[selected.point])
  ) {
    return { kind: "box", box: selected.box };
  }
  return selected;
}

/** Whether a box is one shape with four corners and level or upright sides. */
function isRectangle(box: StartBox): boolean {
  const [shape, ...more] = box.boxes;
  if (more.length > 0 || shape?.length !== 4) return false;
  return (
    new Set(shape.map((c) => `${c.x},${c.z}`)).size === 4 &&
    new Set(shape.map((c) => c.x)).size === 2 &&
    new Set(shape.map((c) => c.z)).size === 2 &&
    shape.every((c, i) => {
      const next = shape[(i + 1) % 4];
      return c.x === next.x || c.z === next.z;
    })
  );
}

/**
 * The SPADS commands that put these boxes on a battle room: `!clearbox`, then
 * an `!addbox` for each box with its team counted from 1 (issue #6079). SPADS
 * takes only rectangles on a 0..200 grid, so each box is the smallest one
 * holding all its corners, with each edge rounded outward. `reshaped` counts
 * the boxes that were not rectangles to begin with.
 */
export function spadsCommands(
  boxes: StartBox[],
  worldWidth: number,
  worldHeight: number,
): { lines: string[]; reshaped: number } {
  // Multiplied before divided, so a whole grid number stays one.
  const grid = (v: number, size: number, round: (n: number) => number) =>
    Math.max(0, Math.min(GRID, round((v * GRID) / size)));
  const lines = boxes.map((box, i) => {
    const xs = box.boxes.flatMap((shape) => shape.map((c) => c.x));
    const zs = box.boxes.flatMap((shape) => shape.map((c) => c.z));
    const left = grid(Math.min(...xs), worldWidth, Math.floor);
    const top = grid(Math.min(...zs), worldHeight, Math.floor);
    const right = grid(Math.max(...xs), worldWidth, Math.ceil);
    const bottom = grid(Math.max(...zs), worldHeight, Math.ceil);
    return `!addbox ${left} ${top} ${right} ${bottom} ${i + 1}`;
  });
  return {
    lines: ["!clearbox", ...lines],
    reshaped: boxes.filter((box) => !isRectangle(box)).length,
  };
}
