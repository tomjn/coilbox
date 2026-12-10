/**
 * Where each point of a part's upright walls lies across its own face, so a
 * building's windows can be laid out to fit each face: whole bays, centred,
 * none cut at a corner.
 */
import type * as THREE from "three";

/** A face leaning more than this from upright is not a wall to put windows in. */
const UPRIGHT = 0.02;
/** How far apart two points may be and still count as the same, in world units. */
const SAME = 1 / 512;

/**
 * Per vertex of a flat (non-indexed) geometry with normals: `u`, how far
 * along its face it is from the face's start, and `w`, the face's width. A
 * face that leans, a roof, and a wall whose top or foot is not level, as
 * under a raking edge, get a width of 0: no windows fit them.
 */
export function faceCoords(g: THREE.BufferGeometry): {
  u: Float32Array;
  w: Float32Array;
} {
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const count = pos.count;
  const u = new Float32Array(count);
  const w = new Float32Array(count);
  // The triangles of each upright face, by the way it looks and its plane.
  const faces = new Map<string, number[]>();
  for (let t = 0; t < count; t += 3) {
    const nx = nor.getX(t);
    const ny = nor.getY(t);
    const nz = nor.getZ(t);
    if (Math.abs(ny) > UPRIGHT) continue;
    const len = Math.hypot(nx, nz);
    if (len === 0) continue;
    const plane = (pos.getX(t) * nx + pos.getZ(t) * nz) / len;
    const key = `${Math.round(Math.atan2(nz, nx) * 1e4)}:${Math.round(plane / SAME)}`;
    const list = faces.get(key);
    if (list) list.push(t);
    else faces.set(key, [t]);
  }
  for (const list of faces.values()) {
    const t0 = list[0];
    const nx = nor.getX(t0);
    const nz = nor.getZ(t0);
    const len = Math.hypot(nx, nz);
    // The way along the face: its normal turned a quarter about the vertical.
    const along = (i: number) => (pos.getX(i) * -nz + pos.getZ(i) * nx) / len;
    let lo = Infinity;
    let hi = -Infinity;
    let foot = Infinity;
    let head = -Infinity;
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const a = along(t + k);
        lo = Math.min(lo, a);
        hi = Math.max(hi, a);
        foot = Math.min(foot, pos.getY(t + k));
        head = Math.max(head, pos.getY(t + k));
      }
    // Its width at its foot and at its head: a level-topped wall is as wide at both.
    const span = (y: number) => {
      let a0 = Infinity;
      let a1 = -Infinity;
      for (const t of list)
        for (let k = 0; k < 3; k++)
          if (Math.abs(pos.getY(t + k) - y) < SAME) {
            a0 = Math.min(a0, along(t + k));
            a1 = Math.max(a1, along(t + k));
          }
      return [a0, a1];
    };
    const [f0, f1] = span(foot);
    const [h0, h1] = span(head);
    const level =
      Math.abs(f0 - lo) < SAME &&
      Math.abs(f1 - hi) < SAME &&
      Math.abs(h0 - lo) < SAME &&
      Math.abs(h1 - hi) < SAME;
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        u[t + k] = along(t + k) - lo;
        w[t + k] = level ? hi - lo : 0;
      }
  }
  return { u, w };
}
