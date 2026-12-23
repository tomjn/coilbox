/**
 * Make what is placed on a map symmetric (issue #6103): what stands on the kept
 * side stays, the rest goes, and mirrored copies of the kept ones take its
 * place. `keptSide` ranks a point the way `mirror.rs` ranks a pixel, so a thing
 * and the ground under it are on the same side.
 */

import type { MirrorKeep } from "./bindings";
import { sideNames } from "./boxEdits";
import type { MapDoc, MapPoint, Mark, StartBox } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import {
  copyFolds,
  mirrored,
  mirroredFeature,
  mirroredMarks,
  type Symmetry,
} from "./symmetry";

/** The sides, halves or quarters each kind can keep, the default first. */
export function sidesOf(symmetry: Symmetry): readonly MirrorKeep[] {
  switch (symmetry) {
    case "none":
      return [];
    case "eastWest":
      return ["west", "east"];
    case "northSouth":
      return ["north", "south"];
    case "diagonal":
      return ["northEast", "southWest"];
    case "otherDiagonal":
      return ["northWest", "southEast"];
    case "centre":
      return ["west", "east", "north", "south"];
    case "quarterTurn":
      return ["northWest", "northEast", "southEast", "southWest"];
  }
}

export interface KeepRule {
  symmetry: Symmetry;
  keep: MirrorKeep;
  worldWidth: number;
  worldHeight: number;
}

const SIDE: Record<MirrorKeep, (a: number, b: number) => number> = {
  west: (a) => -a,
  east: (a) => a,
  north: (_a, b) => -b,
  south: (_a, b) => b,
  northEast: (a, b) => a - b,
  southWest: (a, b) => b - a,
  northWest: (a, b) => -a - b,
  southEast: (a, b) => a + b,
};

/** Whether `p` is the member of its own orbit that is kept. */
export function keptSide(p: MapPoint, rule: KeepRule): boolean {
  const rank = (q: MapPoint) => {
    const a = q.x - rule.worldWidth / 2;
    const b = q.z - rule.worldHeight / 2;
    return [SIDE[rule.keep](a, b), -b, -a];
  };
  const mine = rank(p);
  return copyFolds(rule.symmetry, rule.worldWidth, rule.worldHeight).every(
    (fold) => {
      const other = rank(fold(p));
      const at = other.findIndex((v, i) => v !== mine[i]);
      return at < 0 || other[at] < mine[at];
    },
  );
}

/** The kept entries of `list` and the copies of each, as `copies` makes them. */
function mirroredList<T extends MapPoint>(
  list: T[],
  rule: KeepRule,
  copies: (item: T) => T[],
): T[] {
  const kept = list.filter((item) => keptSide(item, rule));
  return [...kept, ...kept.flatMap(copies)];
}

const near = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) <= 1 && Math.abs(a.z - b.z) <= 1;

const whole = (p: MapPoint) => ({ x: Math.round(p.x), z: Math.round(p.z) });

const sameShape = (a: MapPoint[], b: MapPoint[]) =>
  a.length === b.length && a.every((c) => b.some((o) => near(c, o)));

const middle = (shape: MapPoint[]) => ({
  x: shape.reduce((sum, c) => sum + c.x, 0) / shape.length,
  z: shape.reduce((sum, c) => sum + c.z, 0) / shape.length,
});

/**
 * The start boxes made symmetric. A box keeps its shapes and start points on
 * the kept side. A copy takes the name and place of a box that lost everything,
 * in order, so an East team stays East.
 */
function mirroredBoxes(boxes: StartBox[], rule: KeepRule): StartBox[] {
  const names: MirrorRule = { ...rule, on: true };
  const next: (StartBox | null)[] = [];
  const slots: number[] = [];
  const kept: StartBox[] = [];
  for (const box of boxes) {
    const shapes = box.boxes.filter((s) => keptSide(middle(s), rule));
    const points = box.startPoints.filter((p) => keptSide(p, rule));
    const emptied =
      shapes.length + points.length === 0 &&
      box.boxes.length + box.startPoints.length > 0;
    if (emptied) {
      slots.push(next.length);
      next.push(null);
    } else {
      const stays = { ...box, boxes: shapes, startPoints: points };
      next.push(stays);
      kept.push(stays);
    }
  }
  const emptiedBoxes = slots.map((i) => boxes[i]);
  let filled = 0;
  for (const box of kept) {
    for (const fold of copyFolds(
      rule.symmetry,
      rule.worldWidth,
      rule.worldHeight,
    )) {
      const taken = next.filter((b): b is StartBox => b !== null);
      const shapes = box.boxes
        .map((s) => s.map((c) => whole(fold(c))))
        .filter(
          (s) => !taken.some((b) => b.boxes.some((o) => sameShape(o, s))),
        );
      const points = box.startPoints
        .map((p) => whole(fold(p)))
        .filter(
          (p) => !taken.some((b) => b.startPoints.some((o) => near(o, p))),
        );
      if (shapes.length + points.length === 0) continue;
      const slot = emptiedBoxes[filled];
      const copy = { boxes: shapes, startPoints: points };
      if (slot) {
        next[slots[filled]] = { ...slot, ...copy };
        filled++;
      } else {
        const shape = shapes[0] ?? points;
        next.push({ ...sideNames(shape, taken, names), ...copy });
      }
    }
  }
  return next.filter((b): b is StartBox => b !== null);
}

/** The document with everything placed made symmetric, or `doc` itself when
 *  that changes nothing. */
export function mirrorDoc(doc: MapDoc, rule: KeepRule): MapDoc {
  const { symmetry, worldWidth: w, worldHeight: h } = rule;
  const copy = <T extends MapPoint & { marks?: Mark[] }>(
    item: T,
    places: MapPoint[],
  ): T[] => {
    const marks = mirroredMarks(item, symmetry, w, h);
    return places.map((place, i) => ({
      ...item,
      ...place,
      ...(marks[i] && { marks: marks[i] }),
    }));
  };
  const next: MapDoc = {
    ...doc,
    metalSpots: mirroredList(doc.metalSpots, rule, (spot) =>
      copy(spot, mirrored(spot, symmetry, w, h)),
    ),
    features: mirroredList(doc.features, rule, (feature) =>
      copy(feature, mirroredFeature(feature, symmetry, w, h)),
    ),
    ...(doc.groundMarks && {
      groundMarks: mirroredList(doc.groundMarks, rule, (mark) =>
        mirrored(mark, symmetry, w, h).map((place) => ({ ...mark, ...place })),
      ),
    }),
    startBoxes: mirroredBoxes(doc.startBoxes, rule),
  };
  return JSON.stringify(next) === JSON.stringify(doc) ? doc : next;
}

type StartRow = { x: string; z: string };

const rowPoint = (row: StartRow): MapPoint | null => {
  if (row.x.trim() === "" || row.z.trim() === "") return null;
  const p = { x: Number(row.x), z: Number(row.z) };
  return Number.isFinite(p.x) && Number.isFinite(p.z) ? p : null;
};

/**
 * The form's start positions, one row a team, with those off the kept side
 * replaced in order by copies of those on it. A row with no position stays.
 */
export function mirrorStartRows(rows: StartRow[], rule: KeepRule): StartRow[] {
  const next: (StartRow | null)[] = [...rows];
  const slots: number[] = [];
  const copies: StartRow[] = [];
  rows.forEach((row, i) => {
    const p = rowPoint(row);
    if (!p) return;
    if (!keptSide(p, rule)) {
      slots.push(i);
      next[i] = null;
      return;
    }
    for (const copy of mirrored(
      p,
      rule.symmetry,
      rule.worldWidth,
      rule.worldHeight,
    )) {
      copies.push({ x: String(copy.x), z: String(copy.z) });
    }
  });
  copies.forEach((copy, i) => {
    if (i < slots.length) next[slots[i]] = copy;
    else next.push(copy);
  });
  return next.filter((r): r is StartRow => r !== null);
}
