/**
 * A picture of a baked model for browsing the package: drawn from the
 * south-east and above at the true isometric angle, its baked texture lit by
 * a sun from the upper left, on a transparent background.
 */
import * as THREE from "three";
import type { Unwrap } from "./townkit";

/** Samples per pixel along each side, averaged down to smooth the edges. */
const SUPERSAMPLE = 2;
/** The share of a face's brightness its angle to the sun decides. */
const SUN = 0.45;

/**
 * Where the picture's samples land on a model, which depends only on its
 * shape: per sample, the atlas texel seen there, or -1 for none, and the
 * sunlight on it. Every colourway of the model shares one.
 */
export interface PreviewShape {
  size: number;
  texel: Int32Array;
  light: Float64Array;
}

/** The samples of a picture `size` square of `g`, its atlas laid on through `u`. */
export function previewShape(
  g: THREE.BufferGeometry,
  u: Unwrap,
  size: number,
): PreviewShape {
  const pos = g.getAttribute("position");
  const view = new THREE.Matrix4().lookAt(
    new THREE.Vector3(1, 1, 1),
    new THREE.Vector3(),
    new THREE.Vector3(0, 1, 0),
  );
  const [right, up, toward] = [0, 1, 2].map((k) =>
    new THREE.Vector3().setFromMatrixColumn(view, k),
  );
  const sun = new THREE.Vector3(-0.4, 1, 0.6).normalize();
  const n = pos.count;
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const sz = new Float32Array(n);
  const p = new THREE.Vector3();
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    sx[i] = p.dot(right);
    sy[i] = p.dot(up);
    sz[i] = p.dot(toward);
    lo[0] = Math.min(lo[0], sx[i]);
    hi[0] = Math.max(hi[0], sx[i]);
    lo[1] = Math.min(lo[1], sy[i]);
    hi[1] = Math.max(hi[1], sy[i]);
  }
  const big = size * SUPERSAMPLE;
  const scale = (big * 0.92) / Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  for (let i = 0; i < n; i++) {
    sx[i] = big / 2 + (sx[i] - (lo[0] + hi[0]) / 2) * scale;
    sy[i] = big / 2 - (sy[i] - (lo[1] + hi[1]) / 2) * scale;
  }
  const texel = new Int32Array(big * big).fill(-1);
  const lit = new Float64Array(big * big);
  const depth = new Float32Array(big * big).fill(-Infinity);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const normal = new THREE.Vector3();
  for (let t = 0; t < n / 3; t++) {
    const [i0, i1, i2] = [t * 3, t * 3 + 1, t * 3 + 2];
    const area =
      (sx[i1] - sx[i0]) * (sy[i2] - sy[i0]) -
      (sx[i2] - sx[i0]) * (sy[i1] - sy[i0]);
    if (Math.abs(area) < 1e-9) continue;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    normal.subVectors(b, a).cross(c.sub(a)).normalize();
    // Faces are drawn from both sides, so a face lit from behind takes the light its other side would.
    if (normal.dot(toward) < 0) normal.negate();
    const light = 1 - SUN + SUN * Math.max(0, normal.dot(sun));
    const x0 = Math.max(0, Math.floor(Math.min(sx[i0], sx[i1], sx[i2])));
    const x1 = Math.min(big - 1, Math.ceil(Math.max(sx[i0], sx[i1], sx[i2])));
    const y0 = Math.max(0, Math.floor(Math.min(sy[i0], sy[i1], sy[i2])));
    const y1 = Math.min(big - 1, Math.ceil(Math.max(sy[i0], sy[i1], sy[i2])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w1 =
          ((px - sx[i0]) * (sy[i2] - sy[i0]) -
            (sx[i2] - sx[i0]) * (py - sy[i0])) /
          area;
        const w2 =
          ((sx[i1] - sx[i0]) * (py - sy[i0]) -
            (px - sx[i0]) * (sy[i1] - sy[i0])) /
          area;
        const w0 = 1 - w1 - w2;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = sz[i0] * w0 + sz[i1] * w1 + sz[i2] * w2;
        const o = y * big + x;
        if (z <= depth[o]) continue;
        depth[o] = z;
        const tu = u.uv[i0 * 2] * w0 + u.uv[i1 * 2] * w1 + u.uv[i2 * 2] * w2;
        const tv =
          u.uv[i0 * 2 + 1] * w0 + u.uv[i1 * 2 + 1] * w1 + u.uv[i2 * 2 + 1] * w2;
        const tx = Math.min(u.w - 1, Math.max(0, Math.floor(tu)));
        const ty = Math.min(u.h - 1, Math.max(0, Math.floor(tv)));
        texel[o] = ty * u.w + tx;
        lit[o] = light;
      }
  }
  return { size, texel, light: lit };
}

/** A colourway's picture, RGBA, from its model's samples and its atlas `colour`. */
export function previewPaint(
  shape: PreviewShape,
  colour: Uint8Array,
): Uint8Array {
  const { size, texel, light } = shape;
  const big = size * SUPERSAMPLE;
  const rgb = new Float32Array(big * big * 3);
  for (let o = 0; o < big * big; o++) {
    if (texel[o] < 0) continue;
    const s = texel[o] * 4;
    for (let k = 0; k < 3; k++) rgb[o * 3 + k] = colour[s + k] * light[o];
  }
  // Each pixel averages the samples that hit the model, and its alpha is the share that did.
  const img = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let hits = 0;
      const sum = [0, 0, 0];
      for (let j = 0; j < SUPERSAMPLE; j++)
        for (let i = 0; i < SUPERSAMPLE; i++) {
          const o = (y * SUPERSAMPLE + j) * big + x * SUPERSAMPLE + i;
          if (texel[o] < 0) continue;
          hits++;
          for (let k = 0; k < 3; k++) sum[k] += rgb[o * 3 + k];
        }
      if (!hits) continue;
      const o = (y * size + x) * 4;
      for (let k = 0; k < 3; k++)
        img[o + k] = Math.min(255, Math.round(sum[k] / hits));
      img[o + 3] = Math.round((255 * hits) / SUPERSAMPLE ** 2);
    }
  return img;
}

/** An RGBA image `size` square of `g` with the atlas `colour` laid on it through `u`. */
export function preview(
  g: THREE.BufferGeometry,
  u: Unwrap,
  colour: Uint8Array,
  size: number,
): Uint8Array {
  return previewPaint(previewShape(g, u, size), colour);
}
