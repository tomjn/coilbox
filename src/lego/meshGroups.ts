/**
 * The groups of triangles in a mesh that are not joined to each other, and
 * cutting a mesh along them (#7280).
 *
 * Two triangles are joined when a corner of one is at the same position as a
 * corner of the other. Vertices are matched by position and not by index,
 * because a mesh repeats a vertex wherever its normal or texture position
 * changes. `meshVolume` in `balance.ts` matches them the same way.
 *
 * A triangle with two corners at one position joins nothing. Triangle strips
 * leave these behind, and they often run from one part of a model to another.
 */

import { SAME_POSITION } from "./balance";
import {
  FLOATS_PER_VERTEX,
  type RawGeometry,
  type RawMesh,
} from "./rawGeometry";

export interface MeshGroups {
  /** The group each triangle is in, as an index into `triangles`. */
  groupOf: Uint32Array;
  /** How many triangles each group has, the largest group first. */
  triangles: number[];
}

/** The vertices and triangles of a mesh that is not in a file yet. */
export interface NewMesh {
  id: string;
  /** Records of 8 floats, as `RawGeometry.vertices` holds them. */
  vertices: Float32Array;
  /** Addressing this mesh's own vertices. */
  indices: Uint32Array;
}

/**
 * Find the groups of one mesh.
 *
 * The work grows in step with the vertices and triangles, whatever the number
 * of groups: one hash lookup for each vertex and one near constant union for
 * each edge. Only sorting the groups by size grows faster, and there are never
 * more groups than triangles. A made up mesh of 96,000 triangles in 8,000 groups
 * took 170 ms in a test run on a busy machine, so ask through `meshGroups`,
 * which keeps the answer, and not before the game maker wants it.
 */
export function findMeshGroups(raw: RawGeometry, mesh: RawMesh): MeshGroups {
  // The first vertex seen at each position stands for all the others there.
  const at = new Map<string, number>();
  const place = new Uint32Array(mesh.vCount);
  const cell = (index: number) =>
    // Adding 0 makes -0 the same key as 0.
    Math.round(raw.vertices[index] / SAME_POSITION) + 0;
  for (let v = 0; v < mesh.vCount; v++) {
    const from = (mesh.vFirst + v) * FLOATS_PER_VERTEX;
    const key = `${cell(from)},${cell(from + 1)},${cell(from + 2)}`;
    const first = at.get(key);
    if (first === undefined) at.set(key, v);
    place[v] = first ?? v;
  }
  const parent = place.slice();

  const find = (v: number) => {
    let root = v;
    while (parent[root] !== root) {
      parent[root] = parent[parent[root]];
      root = parent[root];
    }
    return root;
  };
  const triangleCount = Math.floor(mesh.iCount / 3);
  const corner = (triangle: number, n: number) =>
    raw.indices[mesh.iFirst + triangle * 3 + n];
  /** The places some triangle with an area has a corner at. */
  const drawn = new Uint8Array(mesh.vCount);
  const flat: number[] = [];
  for (let t = 0; t < triangleCount; t++) {
    const [a, b, c] = [0, 1, 2].map((n) => place[corner(t, n)]);
    if (a === b || b === c || c === a) {
      flat.push(t);
      continue;
    }
    drawn[a] = drawn[b] = drawn[c] = 1;
    const root = find(a);
    parent[find(b)] = root;
    parent[find(c)] = root;
  }

  const rootOf = new Uint32Array(triangleCount);
  const counts = new Map<number, number>();
  const put = (t: number, root: number) => {
    rootOf[t] = root;
    counts.set(root, (counts.get(root) ?? 0) + 1);
  };
  let nextFlat = 0;
  for (let t = 0; t < triangleCount; t++) {
    if (flat[nextFlat] === t) nextFlat++;
    else put(t, find(corner(t, 0)));
  }
  // One with no area cannot be seen, so it is never a group of its own. It goes
  // with a group it touches, or with the largest.
  let largest = 0;
  for (const [root, count] of counts)
    if (count > (counts.get(largest) ?? 0)) largest = root;
  for (const t of flat) {
    const touching = [0, 1, 2]
      .map((n) => place[corner(t, n)])
      .find((v) => drawn[v]);
    put(t, touching === undefined ? largest : find(touching));
  }
  // The sort is stable, so groups of one size stay in the order of the mesh.
  const largestFirst = [...counts].sort((a, b) => b[1] - a[1]);
  const rank = new Map(largestFirst.map(([root], index) => [root, index]));

  const groupOf = new Uint32Array(triangleCount);
  for (let t = 0; t < triangleCount; t++) {
    groupOf[t] = rank.get(rootOf[t]) ?? 0;
  }
  return { groupOf, triangles: largestFirst.map(([, count]) => count) };
}

const cache = new WeakMap<RawGeometry, Map<string, MeshGroups>>();

/** `findMeshGroups`, worked out once for each mesh. Null for a mesh the
 *  geometry does not hold. */
export function meshGroups(
  raw: RawGeometry,
  meshId: string,
): MeshGroups | null {
  let known = cache.get(raw);
  if (!known) {
    known = new Map();
    cache.set(raw, known);
  }
  const found = known.get(meshId);
  if (found) return found;
  const mesh = raw.byId.get(meshId);
  if (!mesh) return null;
  const groups = findMeshGroups(raw, mesh);
  known.set(meshId, groups);
  return groups;
}

/**
 * The triangles of a mesh that `keep` picks, as a mesh of its own. Vertices no
 * kept triangle uses are left out. Every number of a kept vertex, and the order
 * of the triangles, stay as they were.
 */
function cutMesh(
  raw: RawGeometry,
  mesh: RawMesh,
  id: string,
  keep: (triangle: number) => boolean,
): NewMesh {
  const renumbered = new Map<number, number>();
  const indices: number[] = [];
  for (let t = 0; t < Math.floor(mesh.iCount / 3); t++) {
    if (!keep(t)) continue;
    for (let n = 0; n < 3; n++) {
      const was = raw.indices[mesh.iFirst + t * 3 + n];
      let now = renumbered.get(was);
      if (now === undefined) {
        now = renumbered.size;
        renumbered.set(was, now);
      }
      indices.push(now);
    }
  }
  const vertices = new Float32Array(renumbered.size * FLOATS_PER_VERTEX);
  for (const [was, now] of renumbered) {
    const from = (mesh.vFirst + was) * FLOATS_PER_VERTEX;
    vertices.set(
      raw.vertices.subarray(from, from + FLOATS_PER_VERTEX),
      now * FLOATS_PER_VERTEX,
    );
  }
  return { id, vertices, indices: new Uint32Array(indices) };
}

/**
 * A mesh cut in two: the picked groups and the rest. Null when that would leave
 * either side with nothing.
 */
export function cutGroups(
  raw: RawGeometry,
  meshId: string,
  picked: ReadonlySet<number>,
  ids: { rest: string; cut: string },
): { rest: NewMesh; cut: NewMesh } | null {
  const mesh = raw.byId.get(meshId);
  const groups = meshGroups(raw, meshId);
  if (!mesh || !groups) return null;
  const isPicked = (t: number) => picked.has(groups.groupOf[t]);
  const cut = cutMesh(raw, mesh, ids.cut, isPicked);
  const rest = cutMesh(raw, mesh, ids.rest, (t) => !isPicked(t));
  return cut.indices.length > 0 && rest.indices.length > 0
    ? { rest, cut }
    : null;
}
