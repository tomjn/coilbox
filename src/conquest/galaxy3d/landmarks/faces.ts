/**
 * Where each point of a part's upright walls lies across its own face, so a
 * building's windows can be laid out to fit each face: whole bays, centred,
 * none cut at a corner.
 */
import type * as THREE from "three";
import { GLASS_LEAN } from "./facade";

/**
 * A face leaning back more than this is a roof, not a wall to put windows
 * in. Glass keeps its panes this far over, as an atrium's slope does, and
 * other walls stop sooner (WINDOW_LEAN in facade.ts). A face leaning out at
 * all is an overhang, and takes none either.
 */
const LEAN_BACK = GLASS_LEAN;
const LEAN_OUT = 0.02;
/** How far apart two points may be and still count as the same, in world units. */
const SAME = 1 / 512;

/**
 * Per vertex of a flat (non-indexed) geometry with normals: `u`, how far
 * along its face it is from the face's edge at that height, and `w`, the
 * face's width at that height. A tapering face, such as a spire's, leaning
 * back a little, narrows as it rises, and both change in a straight line up
 * it. A face leaning out, a roof, and a wall whose top or foot is not level,
 * as under a raking edge, get a width of 0: no windows fit them.
 */
export function faceCoords(g: THREE.BufferGeometry): {
  u: Float32Array;
  w: Float32Array;
  /** How far the face rises above each point, so a storey its top cuts takes no windows. */
  rise: Float32Array;
} {
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const count = pos.count;
  const u = new Float32Array(count);
  const w = new Float32Array(count);
  const rise = new Float32Array(count);
  // The triangles of each upright face, by the way it looks and its plane.
  const faces = new Map<string, number[]>();
  for (let t = 0; t < count; t += 3) {
    const nx = nor.getX(t);
    const ny = nor.getY(t);
    const nz = nor.getZ(t);
    if (ny > LEAN_BACK || ny < -LEAN_OUT) continue;
    const len = Math.hypot(nx, nz);
    if (len === 0) continue;
    const plane = pos.getX(t) * nx + pos.getY(t) * ny + pos.getZ(t) * nz;
    const key = `${Math.round(Math.atan2(nz, nx) * 1e4)}:${Math.round(ny * 1e4)}:${Math.round(plane / SAME)}`;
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
    // Its edges at a height, straight from its foot to its head.
    const tall = head - foot;
    const edge = (a: number, b: number, y: number) =>
      tall > 0 ? a + ((b - a) * (y - foot)) / tall : a;
    // Every point lies between them, or the face is not a straight-sided
    // quadrilateral with a level top and foot, as under a raking edge.
    let fits = tall > 0;
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const y = pos.getY(t + k);
        const a = along(t + k);
        if (a < edge(f0, h0, y) - SAME || a > edge(f1, h1, y) + SAME)
          fits = false;
      }
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const y = pos.getY(t + k);
        const left = edge(f0, h0, y);
        u[t + k] = along(t + k) - left;
        w[t + k] = fits ? edge(f1, h1, y) - left : 0;
        rise[t + k] = fits ? head - y : 0;
      }
  }
  return { u, w, rise };
}
