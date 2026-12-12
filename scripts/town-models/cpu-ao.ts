/**
 * Ambient occlusion traced on the CPU, which Persepolis bakes with. The model
 * package traces its AO on the GPU instead, so its cache does not key on this.
 */
import * as THREE from "three";
import { fract, hash3 } from "./bake-math";
import { AO_RAYS, AO_REACH, PAD, rasterise, type Unwrap } from "./townkit";

/** A bounding volume hierarchy over a model's triangles, for shadow rays. */
interface Bvh {
  /** Triangle corners, nine floats each, in leaf order. */
  tri: Float32Array;
  /** Per node: min xyz, max xyz. */
  box: Float32Array;
  /** Per node: first child, or for a leaf the first triangle. */
  start: Uint32Array;
  /** Per node: 0 for an inner node with children start and start + 1, else the leaf's triangle count. */
  count: Uint32Array;
}

function buildBvh(g: THREE.BufferGeometry): Bvh {
  const pos = g.getAttribute("position");
  const n = pos.count / 3;
  const src = new Float32Array(n * 9);
  const centre = new Float32Array(n * 3);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      src[t * 9 + k * 3] = pos.getX(t * 3 + k);
      src[t * 9 + k * 3 + 1] = pos.getY(t * 3 + k);
      src[t * 9 + k * 3 + 2] = pos.getZ(t * 3 + k);
      for (let a = 0; a < 3; a++)
        centre[t * 3 + a] += src[t * 9 + k * 3 + a] / 3;
    }
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const nodes = Math.max(1, 2 * n);
  const box = new Float32Array(nodes * 6);
  const start = new Uint32Array(nodes);
  const count = new Uint32Array(nodes);
  let used = 1;
  // Split each node at the median along its longest side until four or fewer triangles are left.
  const stack: [number, number, number][] = [[0, 0, n]];
  while (stack.length > 0) {
    const [node, lo, hi] = stack.pop() as [number, number, number];
    const b = node * 6;
    box.fill(Infinity, b, b + 3);
    box.fill(-Infinity, b + 3, b + 6);
    for (let i = lo; i < hi; i++)
      for (let v = 0; v < 9; v++) {
        const x = src[order[i] * 9 + v];
        const a = v % 3;
        if (x < box[b + a]) box[b + a] = x;
        if (x > box[b + 3 + a]) box[b + 3 + a] = x;
      }
    if (hi - lo <= 4) {
      start[node] = lo;
      count[node] = hi - lo;
      continue;
    }
    const ext = [0, 1, 2].map((a) => box[b + 3 + a] - box[b + a]);
    const axis =
      ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const part = Array.from(order.subarray(lo, hi)).sort(
      (p, q) => centre[p * 3 + axis] - centre[q * 3 + axis],
    );
    order.set(part, lo);
    const mid = (lo + hi) >> 1;
    start[node] = used;
    count[node] = 0;
    stack.push([used, lo, mid], [used + 1, mid, hi]);
    used += 2;
  }
  const tri = new Float32Array(n * 9);
  for (let i = 0; i < n; i++)
    tri.set(src.subarray(order[i] * 9, order[i] * 9 + 9), i * 9);
  return { tri, box, start, count };
}

/** Whether a ray from o along unit d meets a triangle before `reach`. */
function blocked(
  bvh: Bvh,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  reach: number,
  stack: Uint32Array,
): boolean {
  const ix = 1 / dx,
    iy = 1 / dy,
    iz = 1 / dz;
  const { tri, box, start, count } = bvh;
  let top = 0;
  stack[top++] = 0;
  while (top > 0) {
    const node = stack[--top];
    const b = node * 6;
    let t0 = (box[b] - ox) * ix,
      t1 = (box[b + 3] - ox) * ix;
    let near = Math.min(t0, t1),
      far = Math.max(t0, t1);
    t0 = (box[b + 1] - oy) * iy;
    t1 = (box[b + 4] - oy) * iy;
    near = Math.max(near, Math.min(t0, t1));
    far = Math.min(far, Math.max(t0, t1));
    t0 = (box[b + 2] - oz) * iz;
    t1 = (box[b + 5] - oz) * iz;
    near = Math.max(near, Math.min(t0, t1));
    far = Math.min(far, Math.max(t0, t1));
    if (far < Math.max(near, 0) || near > reach) continue;
    if (count[node] === 0) {
      stack[top++] = start[node];
      stack[top++] = start[node] + 1;
      continue;
    }
    for (let i = start[node], end = i + count[node]; i < end; i++) {
      // Möller-Trumbore, from either side.
      const q = i * 9;
      const ax = tri[q],
        ay = tri[q + 1],
        az = tri[q + 2];
      const e1x = tri[q + 3] - ax,
        e1y = tri[q + 4] - ay,
        e1z = tri[q + 5] - az;
      const e2x = tri[q + 6] - ax,
        e2y = tri[q + 7] - ay,
        e2z = tri[q + 8] - az;
      const px = dy * e2z - dz * e2y,
        py = dz * e2x - dx * e2z,
        pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - ax,
        sy = oy - ay,
        sz = oz - az;
      const bu = (sx * px + sy * py + sz * pz) * inv;
      if (bu < 0 || bu > 1) continue;
      const qx = sy * e1z - sz * e1y,
        qy = sz * e1x - sx * e1z,
        qz = sx * e1y - sy * e1x;
      const bv = (dx * qx + dy * qy + dz * qz) * inv;
      if (bv < 0 || bu + bv > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 0 && t < reach) return true;
    }
  }
  return false;
}

/**
 * How much open sky each texel sees, 1 open to 0 enclosed: the share of
 * cosine-weighted rays that travel `AO_REACH` without meeting the model or
 * the ground at height `ground`. It depends only on the shape, so one map
 * serves every colourway of a model on the same unwrap.
 */
export function bakeAo(
  g: THREE.BufferGeometry,
  u: Unwrap,
  ground: number,
): Float32Array {
  const bvh = buildBvh(g);
  const nor = g.getAttribute("normal");
  const ao = new Float32Array(u.w * u.h).fill(1);
  const stack = new Uint32Array(256);
  const n = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const lift = 0.5 / u.density;
  // A square grid of strata, turned and shifted per texel so neighbours do not share a pattern.
  const side = Math.ceil(Math.sqrt(AO_RAYS));
  const pos = g.getAttribute("position");
  const centre = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const cover = rasterise(g, u, (i0, o, p) => {
    // Sample half a texel in from the triangle's edges: a point on an edge
    // where a wall meets a ledge can round into the ledge and see no sky.
    centre.set(0, 0, 0);
    for (let k = 0; k < 3; k++)
      centre.add(corner.fromBufferAttribute(pos, i0 + k));
    centre.divideScalar(3).sub(p);
    const gap = centre.length();
    if (gap > 0) p.addScaledVector(centre, Math.min(lift, gap / 2) / gap);
    n.fromBufferAttribute(nor, i0).normalize();
    t1.set(Math.abs(n.x) > 0.9 ? 0 : 1, Math.abs(n.x) > 0.9 ? 1 : 0, 0)
      .cross(n)
      .normalize();
    t2.crossVectors(n, t1);
    const ox = p.x + n.x * lift,
      oy = p.y + n.y * lift,
      oz = p.z + n.z * lift;
    const jx = hash3(p.x * 913.1, p.y * 571.7, p.z * 337.3);
    const jy = hash3(p.z * 419.9, p.x * 283.3, p.y * 761.1);
    let open = 0;
    for (let s = 0; s < side * side; s++) {
      const r = Math.sqrt(fract(((s % side) + jx) / side));
      const phi = 2 * Math.PI * fract((Math.floor(s / side) + jy) / side);
      const a = r * Math.cos(phi),
        b = r * Math.sin(phi),
        c = Math.sqrt(Math.max(0, 1 - r * r));
      const dx = t1.x * a + t2.x * b + n.x * c;
      const dy = t1.y * a + t2.y * b + n.y * c;
      const dz = t1.z * a + t2.z * b + n.z * c;
      if (dy < 0 && (ground - oy) / dy < AO_REACH) continue;
      if (!blocked(bvh, ox, oy, oz, dx, dy, dz, AO_REACH, stack)) open++;
    }
    ao[o / 4] = open / (side * side);
  });
  // Grow each chart into its padding, as bake does.
  for (let pass = 0; pass < PAD; pass++) {
    const prev = cover.slice();
    for (let y = 0; y < u.h; y++)
      for (let x = 0; x < u.w; x++) {
        if (prev[y * u.w + x] > 0) continue;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = x + dx,
            ny = y + dy;
          if (
            nx < 0 ||
            ny < 0 ||
            nx >= u.w ||
            ny >= u.h ||
            prev[ny * u.w + nx] === 0
          )
            continue;
          ao[y * u.w + x] = ao[ny * u.w + nx];
          cover[y * u.w + x] = 253;
          break;
        }
      }
  }
  return ao;
}
