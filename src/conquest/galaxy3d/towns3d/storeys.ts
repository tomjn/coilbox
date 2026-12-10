/**
 * Moves an open-town model's levels onto whole storeys, so its windows, drawn
 * a storey apart from the ground, never stop part way up a mass.
 *
 * Each storey-tall mass has its bottom and top moved to the nearest storey.
 * Every other level, such as a thin plate on a mass, moves with the masses
 * round it, so what stood on something still stands on it.
 */
import type * as THREE from "three";
import { STOREY } from "../landmarks/facade";
import type { Placed } from "./buildingDetail";

/** The finishes of a building's masses, which carry its storeys. */
const MASSES = new Set<Placed["finish"]>(["wall", "alt", "ribs"]);
const EPS = 1e-9;

const levelsOf = (g: THREE.BufferGeometry): [number, number] => {
  g.computeBoundingBox();
  const b = g.boundingBox as THREE.Box3;
  return [b.min.y, b.max.y];
};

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
