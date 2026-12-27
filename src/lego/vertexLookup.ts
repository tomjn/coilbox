import * as THREE from "three";
import type { Vec3 } from "./snapping";

/**
 * The vertices of a mesh, arranged so the nearest to a point is found without
 * measuring them all. Each position is kept once, in the mesh's own space.
 *
 * The tree is the order of `positions`: a range of them splits at its middle
 * one, along the axis `axes` holds there, with nothing greater before it and
 * nothing smaller after it. The middle one is in neither half.
 */
export interface VertexLookup {
  positions: Float32Array;
  axes: Uint8Array;
  count: number;
  box: THREE.Box3;
}

/** A range this short is measured one by one. */
const LEAF = 8;

export function buildVertexLookup(
  geometry: THREE.BufferGeometry,
): VertexLookup {
  // Through the index, never the whole attribute: the imported meshes of a unit
  // share one buffer.
  const attribute = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const total = index ? index.count : (attribute?.count ?? 0);
  const seen = new Set<string>();
  const found: number[] = [];
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (let i = 0; i < total; i++) {
    point.fromBufferAttribute(attribute, index ? index.getX(i) : i);
    const key = `${point.x},${point.y},${point.z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(point.x, point.y, point.z);
    box.expandByPoint(point);
  }

  const count = found.length / 3;
  const order = new Uint32Array(count).map((_, i) => i);
  const axes = new Uint8Array(count);
  split(found, order, axes, 0, count);

  const positions = new Float32Array(found.length);
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      positions[i * 3 + axis] = found[order[i] * 3 + axis];
    }
  }
  return { positions, axes, count, box };
}

/** Halve `order` from `start` to `end` along the longest side of what is in it,
 *  and each half again. */
function split(
  found: number[],
  order: Uint32Array,
  axes: Uint8Array,
  start: number,
  end: number,
) {
  if (end - start <= LEAF) return;
  let axis = 0;
  let longest = -1;
  for (let a = 0; a < 3; a++) {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = start; i < end; i++) {
      const value = found[order[i] * 3 + a];
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (max - min > longest) {
      longest = max - min;
      axis = a;
    }
  }
  const middle = (start + end) >> 1;
  select(found, order, axis, start, end, middle);
  axes[middle] = axis;
  split(found, order, axes, start, middle);
  split(found, order, axes, middle + 1, end);
}

/** Put the value that belongs at `at` there, with nothing greater before it and
 *  nothing smaller after. Equal values are taken together, since a flat face
 *  holds many. */
function select(
  found: number[],
  order: Uint32Array,
  axis: number,
  start: number,
  end: number,
  at: number,
) {
  const value = (i: number) => found[order[i] * 3 + axis];
  const swap = (a: number, b: number) => {
    const held = order[a];
    order[a] = order[b];
    order[b] = held;
  };
  let low = start;
  let high = end;
  while (high - low > 1) {
    const pivot = value((low + high) >> 1);
    let below = low;
    let above = high;
    for (let i = low; i < above; ) {
      const v = value(i);
      if (v < pivot) swap(i++, below++);
      else if (v > pivot) swap(i, --above);
      else i++;
    }
    if (at < below) high = below;
    else if (at >= above) low = above;
    else return;
  }
}

const built = new WeakMap<THREE.BufferGeometry, VertexLookup>();

/** The lookup of a geometry, built at the first ask. */
export function lookupOf(geometry: THREE.BufferGeometry): VertexLookup {
  let lookup = built.get(geometry);
  if (!lookup) {
    lookup = buildVertexLookup(geometry);
    built.set(geometry, lookup);
  }
  return lookup;
}

/** A lookup where it stands in the world. */
interface Placed {
  lookup: VertexLookup;
  toWorld: THREE.Matrix4;
  inverse: THREE.Matrix4;
  /** The least a distance in the mesh's space can grow by on the way to the
   *  world, so a half of the tree can be passed over. */
  least: number;
  box: THREE.Box3;
}

/** Null for a matrix with no way back, such as a scale of 0. */
function place(lookup: VertexLookup, toWorld: THREE.Matrix4): Placed | null {
  const determinant = toWorld.determinant();
  if (determinant === 0 || !Number.isFinite(determinant)) return null;
  const inverse = toWorld.clone().invert();
  const e = inverse.elements;
  const length = Math.hypot(
    e[0],
    e[1],
    e[2],
    e[4],
    e[5],
    e[6],
    e[8],
    e[9],
    e[10],
  );
  return {
    lookup,
    toWorld,
    inverse,
    least: 1 / length,
    box: lookup.box.clone().applyMatrix4(toWorld),
  };
}

interface Best {
  /** The squared distance to beat. */
  distance: number;
  at: THREE.Vector3;
  found: boolean;
}

/** Look for a vertex of `placed` no further from `point` than `best`. */
function ask(placed: Placed, point: THREE.Vector3, best: Best) {
  const { positions, axes, count } = placed.lookup;
  const e = placed.toWorld.elements;
  const local = point.clone().applyMatrix4(placed.inverse);
  const target = [local.x, local.y, local.z];

  const measure = (i: number) => {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
    const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
    const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    const distance =
      (wx - point.x) ** 2 + (wy - point.y) ** 2 + (wz - point.z) ** 2;
    if (distance <= best.distance) {
      best.distance = distance;
      best.at.set(wx, wy, wz);
      best.found = true;
    }
  };
  const visit = (start: number, end: number) => {
    if (end - start <= LEAF) {
      for (let i = start; i < end; i++) measure(i);
      return;
    }
    const middle = (start + end) >> 1;
    const axis = axes[middle];
    const across = target[axis] - positions[middle * 3 + axis];
    const before = across < 0;
    if (before) visit(start, middle);
    else visit(middle + 1, end);
    measure(middle);
    if ((across * placed.least) ** 2 > best.distance) return;
    if (before) visit(middle + 1, end);
    else visit(start, middle);
  };
  visit(0, count);
}

/** The vertex nearest to a point in the world, or null for none in reach. */
export function nearestVertex(
  lookup: VertexLookup,
  toWorld: THREE.Matrix4,
  point: THREE.Vector3,
  reach: number,
): { at: Vec3; distance: number } | null {
  const placed = place(lookup, toWorld);
  if (!placed) return null;
  const best = {
    distance: reach * reach,
    at: new THREE.Vector3(),
    found: false,
  };
  ask(placed, point, best);
  return best.found
    ? { at: best.at.toArray(), distance: Math.sqrt(best.distance) }
    : null;
}

export interface VertexSide {
  lookup: VertexLookup;
  toWorld: THREE.Matrix4;
  owner: string;
}

export interface VertexPair {
  /** How far to move the dragged mesh for the two vertices to meet. */
  delta: Vec3;
  /** The vertex it goes to, and the piece that one is on. */
  at: Vec3;
  owner: string;
}

/**
 * The nearest pair of vertices in reach, one of `moving` and one of a target,
 * or null. The vertices of whichever mesh has fewer are each asked of the
 * other's tree, and only those near enough its box to do better than the best.
 */
export function nearestVertexPair(
  moving: VertexSide,
  targets: readonly VertexSide[],
  reach: number,
): VertexPair | null {
  const from = place(moving.lookup, moving.toWorld);
  if (!from) return null;
  const best = {
    distance: reach * reach,
    at: new THREE.Vector3(),
    found: false,
  };
  let pair: VertexPair | null = null;
  const vertex = new THREE.Vector3();

  for (const target of targets) {
    const to = place(target.lookup, target.toWorld);
    if (!to || boxGap(from.box, to.box) > best.distance) continue;

    const swapped = to.lookup.count < from.lookup.count;
    const [few, many] = swapped ? [to, from] : [from, to];
    const { positions, count } = few.lookup;
    for (let i = 0; i < count; i++) {
      vertex.fromArray(positions, i * 3).applyMatrix4(few.toWorld);
      if (many.box.distanceToPoint(vertex) ** 2 > best.distance) continue;
      best.found = false;
      ask(many, vertex, best);
      if (!best.found) continue;
      const [mine, theirs] = swapped ? [best.at, vertex] : [vertex, best.at];
      pair = {
        delta: [theirs.x - mine.x, theirs.y - mine.y, theirs.z - mine.z],
        at: theirs.toArray(),
        owner: target.owner,
      };
    }
  }
  return pair;
}

/** The squared distance between two boxes, 0 where they overlap. */
function boxGap(a: THREE.Box3, b: THREE.Box3): number {
  let sum = 0;
  for (const axis of ["x", "y", "z"] as const) {
    const gap = Math.max(a.min[axis] - b.max[axis], b.min[axis] - a.max[axis]);
    if (gap > 0) sum += gap * gap;
  }
  return sum;
}
