/**
 * How many copies a ring (issue #7371) or a line (issue #7372) leaves out because they would
 * be outside the map.
 * The document does not say which things are copies of each other. Two that are would have
 * their missing copies in the same places, so each place counts once.
 */

import { leavesMap, sameShape } from "./boxEdits";
import { landformsOf, middleOf } from "./landformEdits";
import type { MapDoc, MapPoint } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { everyCopyOf } from "./patchEdits";
import { copyFolds, isAnyAngle, isLeftOut, near, SAME_PLACE } from "./symmetry";

/** Counts places, each once. They are sorted into squares of one elmo, because a map can
 *  have thousands of trees. */
function placeCounter() {
  const squares = new Map<string, MapPoint[]>();
  let count = 0;
  const around = (at: number) => [
    Math.floor(at - SAME_PLACE),
    Math.floor(at + SAME_PLACE),
  ];
  return {
    add: (at: MapPoint) => {
      const there = around(at.x).some((x) =>
        around(at.z).some((z) =>
          squares.get(`${x} ${z}`)?.some((one) => near(one, at)),
        ),
      );
      if (there) return;
      count++;
      const key = `${Math.floor(at.x)} ${Math.floor(at.z)}`;
      const square = squares.get(key);
      if (square) square.push(at);
      else squares.set(key, [at]);
    },
    count: () => count,
  };
}

function grouped<T>(list: readonly T[], keyOf: (one: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const one of list) {
    const group = groups.get(keyOf(one));
    if (group) group.push(one);
    else groups.set(keyOf(one), [one]);
  }
  return [...groups.values()];
}

/** The things in lists of those that can be each other's copies. A feature that came with a
 *  terrain tile has no copies, as its tile has none. */
function alikeLists(doc: MapDoc): MapPoint[][] {
  const features = grouped(
    doc.features.filter(({ tile }) => tile === undefined),
    ({ name }) => name.toLowerCase(),
  );
  return [
    doc.metalSpots,
    ...features,
    ...(doc.overlays ?? []).map(({ points }) => points),
  ];
}

export function leftOutCopies(doc: MapDoc, rule: MirrorRule): number {
  const { symmetry, worldWidth: w, worldHeight: h } = rule;
  if (!isAnyAngle(symmetry) || w <= 0 || h <= 0) return 0;
  const folds = copyFolds(symmetry, w, h);
  let count = 0;
  const countPlaces = (places: MapPoint[]) => {
    const counter = placeCounter();
    for (const at of places) if (isLeftOut(at, symmetry, w, h)) counter.add(at);
    count += counter.count();
  };
  for (const list of alikeLists(doc))
    countPlaces(list.flatMap((one) => folds.map((fold) => fold(one))));

  for (const patches of grouped(doc.patches ?? [], ({ picture }) => picture))
    countPlaces(
      patches.flatMap((patch) =>
        everyCopyOf(patch, { symmetry, width: w, height: h }),
      ),
    );

  countPlaces(
    landformsOf(doc).flatMap((one) => folds.map((fold) => fold(middleOf(one)))),
  );

  const shapes: MapPoint[][] = [];
  for (const shape of doc.startBoxes.flatMap(({ boxes }) => boxes))
    for (const fold of folds) {
      const copy = shape.map(fold);
      if (leavesMap(copy, rule) && !shapes.some((one) => sameShape(one, copy)))
        shapes.push(copy);
    }
  return count + shapes.length;
}
