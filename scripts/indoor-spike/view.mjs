// Draws the test room without the engine: the ground from above, its heights, and every model
// from the files that the engine will read.
import { readFileSync } from "node:fs";
import { png } from "./files.mjs";
import { SIDE } from "./ground.mjs";
import { features, MAP } from "./layout.mjs";

/** The triangles of an .s3o file with one piece: x, y, z, nx, ny, nz, u, v each. */
export function readS3o(path) {
  const b = readFileSync(path);
  const text = (o) => b.toString("latin1", o, b.indexOf(0, o));
  const piece = b.readUInt32LE(36);
  const count = b.readUInt32LE(piece + 12);
  const vertices = b.readUInt32LE(piece + 16);
  const indices = b.readUInt32LE(piece + 28);
  const at = b.readUInt32LE(piece + 32);
  const out = [];
  for (let n = 0; n < indices; n++) {
    const v = b.readUInt32LE(at + n * 4);
    if (v >= count) throw new Error(`${path}: corner ${v} of ${count}`);
    out.push(
      Array.from({ length: 8 }, (_, k) =>
        b.readFloatLE(vertices + v * 32 + k * 4),
      ),
    );
  }
  return {
    corners: out,
    first: text(b.readUInt32LE(44)),
    second: text(b.readUInt32LE(48)),
  };
}

const LIGHT = [-0.45, 0.8, 0.4];

/** Draws triangles into a square of the picture, seen from the south east and above. */
function draw(target, ox, oy, size, corners, sheet, span, middle) {
  const { rgba, wide } = target;
  const depth = new Float32Array(size * size).fill(-Infinity);
  const [ca, sa] = [Math.cos(-0.6), Math.sin(-0.6)];
  const [cp, sp] = [Math.cos(0.55), Math.sin(0.55)];
  const scale = (size * 0.92) / span;
  const see = (c) => {
    const x = c[0] - middle[0];
    const y = c[1] - middle[1];
    const z = c[2] - middle[2];
    const rx = x * ca + z * sa;
    const rz = -x * sa + z * ca;
    return [
      size / 2 + rx * scale,
      size / 2 - (y * cp - rz * sp) * scale,
      y * sp + rz * cp,
    ];
  };
  for (let t = 0; t < corners.length; t += 3) {
    const tri = corners.slice(t, t + 3);
    const [a, b, c] = tri.map(see);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    // Faces that look away are not drawn, as in the engine. A piece with its corners the
    // wrong way round would show its inside here.
    if (area >= 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const wb =
          ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) / area;
        const wc =
          ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area;
        const wa = 1 - wb - wc;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const z = wa * a[2] + wb * b[2] + wc * c[2];
        if (z <= depth[y * size + x]) continue;
        depth[y * size + x] = z;
        const mix = (k) => wa * tri[0][k] + wb * tri[1][k] + wc * tri[2][k];
        const lit =
          0.45 +
          0.75 *
            Math.max(
              0,
              mix(3) * LIGHT[0] + mix(4) * LIGHT[1] + mix(5) * LIGHT[2],
            );
        const u = Math.min(sheet.w - 1, Math.max(0, mix(6) * sheet.w)) | 0;
        const v = Math.min(sheet.h - 1, Math.max(0, mix(7) * sheet.h)) | 0;
        const s = (v * sheet.w + u) * 4;
        const o = ((oy + y) * wide + ox + x) * 4;
        for (let k = 0; k < 3; k++)
          rgba[o + k] = Math.min(255, sheet.data[s + k] * lit * 1.5);
      }
  }
}

/** One picture of every model, and where each is in it. */
export function drawModels(models, objects, sheet, path) {
  const size = 230;
  const across = 8;
  const wide = across * size;
  const high = Math.ceil(models.length / across) * size;
  const rgba = new Uint8Array(wide * high * 4).fill(255);
  for (let k = 0; k < wide * high; k++) rgba.set([38, 42, 48], k * 4);
  const names = [];
  models.forEach((m, n) => {
    const { corners } = readS3o(`${objects}${m.type}.s3o`);
    const low = [0, 1, 2].map((k) => Math.min(...corners.map((c) => c[k])));
    const top = [0, 1, 2].map((k) => Math.max(...corners.map((c) => c[k])));
    draw(
      { rgba, wide },
      (n % across) * size,
      Math.floor(n / across) * size,
      size,
      corners,
      sheet,
      Math.hypot(...top.map((v, k) => v - low[k])),
      top.map((v, k) => (v + low[k]) / 2),
    );
    names.push(
      `row ${Math.floor(n / across) + 1}, ${(n % across) + 1}: ${m.type}`,
    );
  });
  png(path, rgba, wide, high);
  return names;
}

/** The ground from above with every feature on it, a quarter of its size. */
export function drawPlan(colour, objects, sheet, path) {
  const scale = 4;
  const side = MAP / scale;
  const rgba = new Uint8Array(side * side * 4).fill(255);
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const s = (j * scale * MAP + i * scale) * 4;
      const o = (j * side + i) * 4;
      // Pink is ground that is not drawn.
      if (colour[s + 3] === 0) rgba.set([255, 0, 160], o);
      else rgba.set(colour.subarray(s, s + 3), o);
    }
  const depth = new Float32Array(side * side).fill(-Infinity);
  const read = new Map();
  for (const f of features) {
    if (!read.has(f.type))
      read.set(f.type, readS3o(`${objects}${f.type}.s3o`).corners);
    const a = (f.rot * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const corners = read.get(f.type);
    for (let t = 0; t < corners.length; t += 3) {
      const tri = [0, 1, 2].map((n) => {
        const q = corners[t + n];
        return [
          (f.x + q[0] * c + q[2] * s) / scale,
          (f.z - q[0] * s + q[2] * c) / scale,
          q[1],
          q[6],
          q[7],
          q[4],
        ];
      });
      const [p, q, r] = tri;
      const area =
        (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      if (Math.abs(area) < 1e-6) continue;
      const x0 = Math.max(0, Math.floor(Math.min(p[0], q[0], r[0])));
      const x1 = Math.min(side - 1, Math.ceil(Math.max(p[0], q[0], r[0])));
      const y0 = Math.max(0, Math.floor(Math.min(p[1], q[1], r[1])));
      const y1 = Math.min(side - 1, Math.ceil(Math.max(p[1], q[1], r[1])));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const wq =
            ((x + 0.5 - p[0]) * (r[1] - p[1]) -
              (y + 0.5 - p[1]) * (r[0] - p[0])) /
            area;
          const wr =
            ((q[0] - p[0]) * (y + 0.5 - p[1]) -
              (q[1] - p[1]) * (x + 0.5 - p[0])) /
            area;
          const wp = 1 - wq - wr;
          if (wp < 0 || wq < 0 || wr < 0) continue;
          const mix = (k) => wp * p[k] + wq * q[k] + wr * r[k];
          const k = y * side + x;
          if (mix(2) <= depth[k]) continue;
          depth[k] = mix(2);
          const u = Math.min(sheet.w - 1, Math.max(0, mix(3) * sheet.w)) | 0;
          const v = Math.min(sheet.h - 1, Math.max(0, mix(4) * sheet.h)) | 0;
          const from = (v * sheet.w + u) * 4;
          for (let n = 0; n < 3; n++)
            rgba[k * 4 + n] = Math.min(
              255,
              sheet.data[from + n] * (0.7 + 0.8 * Math.max(0, mix(5))),
            );
        }
    }
  }
  png(path, rgba, side, side);
}

/** The heights: blue is the drop, grey the floor, and white 48 over it. */
export function drawHeights(h, floor, mass, path) {
  const rgba = new Uint8Array(SIDE * SIDE * 4).fill(255);
  for (let k = 0; k < SIDE * SIDE; k++) {
    const up = h[k] - floor;
    if (up >= 0) rgba.fill(90 + (165 * up) / mass, k * 4, k * 4 + 3);
    else {
      const t = 1 + up / floor;
      rgba.set([90 * t * 0.6, 90 * t * 0.8, 90 + (1 - t) * 90], k * 4);
    }
  }
  png(path, rgba, SIDE, SIDE);
}
