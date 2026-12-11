/**
 * Moves an open-town model's levels onto whole storeys, so its windows, drawn
 * a storey apart from the ground, never stop part way up a mass.
 *
 * Each storey-tall mass has its bottom and top moved to the nearest storey.
 * Every other level, such as a thin plate on a mass, moves with the masses
 * round it, so what stood on something still stands on it.
 */
import type * as THREE from "three";
import { ELMO, STOREY } from "../landmarks/facade";
import type { Placed } from "./buildingDetail";

/** The finishes of a building's masses, which carry its storeys. */
const MASSES = new Set<Placed["finish"]>(["wall", "alt", "ribs"]);
const EPS = 1e-9;

const levelsOf = (g: THREE.BufferGeometry): [number, number] => {
  g.computeBoundingBox();
  const b = g.boundingBox as THREE.Box3;
  return [b.min.y, b.max.y];
};

/** Below this, a dark band round a mass sits in a spandrel rather than filling a storey. */
const THIN_BAND = 24 * ELMO;
/** How far under a floor line a thin band starts, so it covers the spandrel and not the windows. */
const UNDER_FLOOR = 10 * ELMO;

/**
 * Where a dark band round a mass, or a dark core, goes: over whole storeys,
 * or if it is thin, into the spandrel just under a floor line, so it never
 * covers part of a row of windows.
 */
function band(
  [lo, hi]: [number, number],
  top: number,
  wanted: [number, number][],
): void {
  const push = (from: number, to: number) => {
    if (from > EPS && from < top - EPS) wanted.push([from, to]);
  };
  if (hi - lo <= THIN_BAND + EPS) {
    const floor = Math.max(
      STOREY,
      Math.round((lo + UNDER_FLOOR) / STOREY) * STOREY,
    );
    push(lo, floor - UNDER_FLOOR);
    push(hi, floor - UNDER_FLOOR + (hi - lo));
    return;
  }
  const foot = Math.max(STOREY, Math.round(lo / STOREY) * STOREY);
  push(lo, lo > EPS ? foot : 0);
  push(hi, Math.max(foot + STOREY, Math.round(hi / STOREY) * STOREY));
}

/**
 * The height each level of a model moves to. 0 and `top`, the model's own
 * height, stay where they are.
 */
export function storeyLevels(
  placed: readonly Placed[],
  top: number,
): (y: number) => number {
  const wanted: [number, number][] = [];
  for (const p of placed) {
    if (p.finish === "dark") {
      band(levelsOf(p.g), top, wanted);
      continue;
    }
    if (!MASSES.has(p.finish)) continue;
    const [lo, hi] = levelsOf(p.g);
    if (hi - lo < STOREY - EPS) continue;
    for (const y of [lo, hi])
      if (y > EPS && y < top - EPS) {
        // A mass that starts off the ground stays off it, at the first floor.
        const to = Math.max(STOREY, Math.round(y / STOREY) * STOREY);
        wanted.push([y, to]);
      }
  }
  wanted.sort((a, b) => a[0] - b[0]);
  // An anchor that would not land above the last one, or would reach the
  // top, is left to move with its neighbours instead.
  const anchors: [number, number][] = [[0, 0]];
  for (const [from, to] of wanted) {
    const [lastFrom, lastTo] = anchors[anchors.length - 1];
    if (from > lastFrom + EPS && to > lastTo + EPS && to < top - EPS)
      anchors.push([from, to]);
  }
  anchors.push([top, top]);
  return (y) => {
    if (y <= 0 || y >= top) return y;
    let i = 1;
    while (anchors[i][0] < y) i++;
    const [f0, t0] = anchors[i - 1];
    const [f1, t1] = anchors[i];
    return t0 + ((y - f0) / (f1 - f0)) * (t1 - t0);
  };
}

/** Move every part's levels as {@link storeyLevels} says, in place. */
export function snapToStoreys(placed: readonly Placed[], top: number): void {
  const map = storeyLevels(placed, top);
  for (const p of placed) {
    const pos = p.g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) pos.setY(i, map(pos.getY(i)));
    pos.needsUpdate = true;
    p.g.computeBoundingBox();
  }
}
