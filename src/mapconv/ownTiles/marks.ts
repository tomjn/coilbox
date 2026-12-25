/**
 * What the painter of coilbox's own tiles draws with: blades, stones, slabs and grains.
 * Tone comes from the form of a mark and never from a light, so a tile can be turned.
 */

import type { Rng } from "../../conquest/rng";
import {
  blur,
  clamp,
  type Field,
  type FieldOptions,
  rngOf,
  type Sides,
  smooth,
} from "./field";

/** A tile while it is painted. Each pixel is one material and a tone from 0, dark, to 1,
 *  light. */
export interface Canvas {
  set: string;
  id: string;
  n: number;
  sides: Sides;
  material: Uint8Array;
  tone: Float32Array;
  height: Field;
  steep: Field;
  /** How the ground rises to the east and to the south. */
  east: Field;
  south: Field;
  rng: Rng;
  field: (
    name: string,
    cell: number,
    octaves: number,
    options?: FieldOptions,
  ) => Field;
}

export function directionOf(rng: Rng): [number, number] {
  for (;;) {
    const x = rng() * 2 - 1;
    const y = rng() * 2 - 1;
    const d = x * x + y * y;
    if (d > 0.05 && d <= 1) return [x / Math.sqrt(d), y / Math.sqrt(d)];
  }
}
/** The pixel at a place, or the nearest one of the tile. */
export const pixelAt = (c: Canvas, x: number, z: number) =>
  clamp(Math.floor(z), 0, c.n - 1) * c.n + clamp(Math.floor(x), 0, c.n - 1);
export const inside = (c: Canvas, x: number, z: number, r: number) =>
  x > r && z > r && x < c.n - r && z < c.n - r;

/** One blade: a bent line that is dark at its root and light at its tip. */
export function blade(
  c: Canvas,
  x: number,
  z: number,
  dx: number,
  dz: number,
  length: number,
  bend: number,
  material: number,
  root: number,
  tip: number,
) {
  let last = -1;
  for (let k = 0; k <= length; k++) {
    const u = k / length;
    const px = Math.floor(x + dx * k - dz * bend * u * k);
    const pz = Math.floor(z + dz * k + dx * bend * u * k);
    if (px < 0 || pz < 0 || px >= c.n || pz >= c.n || pz * c.n + px === last)
      continue;
    last = pz * c.n + px;
    c.material[last] = material;
    c.tone[last] = root + (tip - root) * u;
  }
}

/** A stone cut by straight planes, each with a tone of its own. The ground round it is in
 *  shade. */
export function stone(
  c: Canvas,
  cx: number,
  cz: number,
  r: number,
  material: number,
  tone: number,
  shade: number,
  long: number,
) {
  const g = c.rng;
  const [ux, uz] = directionOf(g);
  const planes = Array.from({ length: 5 + Math.floor(g() * 4) }, () => [
    ...directionOf(g),
    r * (0.66 + 0.4 * g()),
    (g() - 0.5) * 0.42,
  ]);
  const reach = Math.ceil(r * 1.35 * long + 2);
  for (
    let z = Math.max(0, Math.floor(cz - reach));
    z <= Math.min(c.n - 1, cz + reach);
    z++
  )
    for (
      let x = Math.max(0, Math.floor(cx - reach));
      x <= Math.min(c.n - 1, cx + reach);
      x++
    ) {
      const qx = x + 0.5 - cx;
      const qz = z + 0.5 - cz;
      const a = (qx * ux + qz * uz) / long;
      const b = -qx * uz + qz * ux;
      let edge = (r * 1.22 - Math.sqrt(a * a + b * b)) * 1.4;
      let face = 0;
      for (const [px, pz, far, lit] of planes) {
        const d = far - a * px - b * pz;
        if (d < edge) {
          edge = d;
          face = lit;
        }
      }
      const i = z * c.n + x;
      if (edge < 0) {
        if (edge > -1.3) c.tone[i] *= 1 - shade * (r < 2.2 ? 0.6 : 1);
        continue;
      }
      c.material[i] = material;
      c.tone[i] = clamp(
        tone + (edge >= r * 0.38 ? 0.12 : face - 0.08),
        0,
        0.999,
      );
    }
}

/** Calls back for each place of a jittered grid, in an order without rows. It starts
 *  outside the tile, so marks from there reach in. */
export function scatter(
  c: Canvas,
  gap: number,
  put: (x: number, z: number) => void,
) {
  const g = c.rng;
  const wide = Math.ceil((c.n + 16) / gap);
  const order = Array.from({ length: wide * wide }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(g() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const k of order) {
    const x = ((k % wide) + g()) * gap - 8;
    const z = (Math.floor(k / wide) + g()) * gap - 8;
    if (x < c.n + 8 && z < c.n + 8) put(x, z);
  }
}

export interface Blade {
  material: number;
  root: number;
  tip: number;
  length: number;
}
/** Blades over every pixel that `on` takes. Neighbours lean alike, which makes clumps. */
export function grass(
  c: Canvas,
  gap: number,
  on: (i: number) => boolean,
  lean: readonly [Field, Field],
  lay: (i: number, a: number, b: number) => Blade,
) {
  const g = c.rng;
  scatter(c, gap, (x, z) => {
    const i = pixelAt(c, x, z);
    if (!on(i)) return;
    const b = lay(i, g(), g());
    const [rx, rz] = directionOf(g);
    const dx = lean[0][i] * 0.9 + rx;
    const dz = lean[1][i] * 0.9 + rz;
    const long = Math.sqrt(dx * dx + dz * dz) + 1e-6;
    blade(
      c,
      x,
      z,
      dx / long,
      dz / long,
      b.length,
      (g() - 0.5) * 0.7,
      b.material,
      b.root,
      b.tip,
    );
  });
}
/** A plant that grows in a crack: blades all round one root, over their own shade. */
export function tuft(
  c: Canvas,
  x: number,
  z: number,
  r: number,
  material: number,
) {
  const g = c.rng;
  const count = Math.round(6 + r * 3.5);
  for (let k = 0; k < count; k++) {
    const [a, b] = directionOf(g);
    blade(
      c,
      x + a,
      z + b,
      a,
      b,
      r * (0.8 + 0.5 * g()),
      0,
      material,
      0.02,
      0.12,
    );
  }
  for (let k = 0; k < count; k++) {
    const [a, b] = directionOf(g);
    blade(
      c,
      x,
      z,
      a,
      b,
      r * (0.4 + 0.6 * g()),
      (g() - 0.5) * 0.8,
      material,
      0.2,
      0.2 + 0.35 * (0.5 + 0.5 * g()),
    );
  }
}
/** A few blades that stand alone on open ground and lean one way. */
export function sprig(
  c: Canvas,
  x: number,
  z: number,
  r: number,
  pick: () => number,
) {
  const g = c.rng;
  const [lx, lz] = directionOf(g);
  for (let k = Math.round(4 + 3 * r); k > 0; k--) {
    const [a, b] = directionOf(g);
    const long = Math.sqrt((a + lx) * (a + lx) + (b + lz) * (b + lz)) + 0.3;
    const root = 0.3 + 0.25 * g();
    blade(
      c,
      x + 1.6 * a,
      z + 1.6 * b,
      (a + lx) / long,
      (b + lz) / long,
      r * (0.7 + 0.7 * g()),
      (g() - 0.5) * 0.6,
      pick(),
      root,
      root + 0.3,
    );
  }
}
export interface Pebbles {
  gap: number;
  chance: (i: number) => number;
  from: number;
  to: number;
  tone: number | ((i: number) => number);
  shade: number;
}
export function pebbles(c: Canvas, material: number, p: Pebbles) {
  const g = c.rng;
  scatter(c, p.gap, (x, z) => {
    const i = pixelAt(c, x, z);
    if (g() >= p.chance(i)) return;
    const u = g();
    const r = p.from + (p.to - p.from) * u * u * u;
    if (!inside(c, x, z, r + 1.5) && r > 1.5) return;
    stone(
      c,
      x,
      z,
      r,
      material,
      (typeof p.tone === "number" ? p.tone : p.tone(i)) + (g() - 0.5) * 0.25,
      p.shade,
      1 + 0.5 * g(),
    );
  });
}
/** Grains: ragged clusters of 2 to 6 pixels, from -2, dark, to 2, light. */
export function grains(c: Canvas): Int8Array {
  const a = c.field("speck", 3.2, 1, { reach: 5 });
  const b = c.field("speck2", 7.7, 1, { reach: 8 });
  return Int8Array.from(a, (v, i) => {
    const t = v * 0.8 + b[i] * 0.55 + (c.rng() - 0.5) * 1.3;
    return t > 1.35 ? 2 : t > 0.6 ? 1 : t < -1.35 ? -2 : t < -0.6 ? -1 : 0;
  });
}

export interface Cells {
  /** How far a pixel is from the crack round its slab, in elmos. */
  crack: Field;
  /** The slope of the slab's own top, and a number from 0 to 1 that is the slab's. */
  tilt: Field;
  own: Field;
  /** The pixel in the middle of the slab. */
  seat: Int32Array;
}
/**
 * Rock broken into slabs, which lie along the contours. On a side with rock they are on
 * fixed places in the middle of the line, so both tiles draw half of each.
 */
export function cells(
  c: Canvas,
  name: string,
  size: number,
  long: number,
  wx: Field,
  wz: Field,
  much: number,
): Cells {
  const { n } = c;
  const g = rngOf(`${c.set}/${c.id}/${name}`);
  const slabs: number[][] = [];
  const add = (x: number, z: number, r: Rng) => {
    const i = pixelAt(c, x, z);
    const s = c.steep[i];
    const [ax, az] = directionOf(r);
    const [fx, fz] = directionOf(r);
    const along = s > 0.02;
    slabs.push([
      x,
      z,
      along ? -c.south[i] / s : ax,
      along ? c.east[i] / s : az,
      along ? long : 1,
      fx,
      fz,
      r(),
    ]);
  };
  const fixed = c.sides.map(
    (side) => side.kind === "slope" || side.kind === "cliff",
  );
  const wide = Math.ceil((n + 4 * size) / size);
  for (let j = 0; j < wide; j++)
    for (let i = 0; i < wide; i++) {
      const x = (i + 0.1 + 0.8 * g()) * size - 2 * size;
      const z = (j + 0.1 + 0.8 * g()) * size - 2 * size;
      const far = [z, n - z, x, n - x];
      if (far.every((d, k) => !fixed[k] || Math.abs(d) > size * 0.78))
        add(x, z, g);
    }
  c.sides.forEach((side, k) => {
    if (!fixed[k]) return;
    const r = rngOf(`${c.set}/${name}/side/${side.kind}`);
    for (let s = size / 2; s < n; s += size) {
      const q = s + (r() - 0.5) * size * 0.6;
      const p = side.flip ? n - q : q;
      const one = rngOf(String(Math.floor(r() * 1e9)));
      // Its top leans along the side and never across, so it is the same in a tile that
      // is turned or mirrored.
      const lean = (one() * 2 - 1) * (side.flip ? -1 : 1);
      const own = one();
      slabs.push(
        k < 2
          ? [p, k * n, 1, 0, 1, lean, 0, own]
          : [(k - 2) * n, p, 1, 0, 1, 0, lean, own],
      );
    }
  });
  // Near such a side the cracks bend along it alone, for the same reason.
  const calm = (i: number, across: boolean) => {
    const at = across ? i % n : Math.floor(i / n);
    const first = fixed[across ? 2 : 0] ? at : n;
    const last = fixed[across ? 3 : 1] ? n - 1 - at : n;
    return smooth(Math.min(first, last) / 16);
  };
  const w = Math.ceil((n + 6 * size) / size);
  const grid: number[][] = Array.from({ length: w * w }, () => []);
  slabs.forEach(([x, z], i) => {
    const a = Math.floor(x / size + 3);
    const b = Math.floor(z / size + 3);
    if (a >= 0 && b >= 0 && a < w && b < w) grid[b * w + a].push(i);
  });
  const out: Cells = {
    crack: new Float32Array(n * n),
    tilt: new Float32Array(n * n),
    own: new Float32Array(n * n),
    seat: new Int32Array(n * n),
  };
  for (let z = 0; z < n; z++)
    for (let x = 0; x < n; x++) {
      const i = z * n + x;
      const px = x + 0.5 + wx[i] * much * calm(i, true);
      const pz = z + 0.5 + wz[i] * much * calm(i, false);
      const a = Math.floor(px / size + 3);
      const b = Math.floor(pz / size + 3);
      let first = 1e9;
      let second = 1e9;
      let best = 0;
      for (let v = Math.max(0, b - 2); v <= Math.min(w - 1, b + 2); v++)
        for (let u = Math.max(0, a - 2); u <= Math.min(w - 1, a + 2); u++)
          for (const q of grid[v * w + u]) {
            const s = slabs[q];
            const ex = px - s[0];
            const ez = pz - s[1];
            const l = (ex * s[2] + ez * s[3]) / s[4];
            const m = -ex * s[3] + ez * s[2];
            const d = l * l + m * m;
            if (d < first) {
              second = first;
              first = d;
              best = q;
            } else if (d < second) second = d;
          }
      const s = slabs[best];
      out.crack[i] = (Math.sqrt(second) - Math.sqrt(first)) / 2;
      out.own[i] = s[7];
      out.seat[i] = pixelAt(c, s[0], s[1]);
      out.tilt[i] = clamp(
        ((px - s[0]) * s[5] + (pz - s[1]) * s[6]) / size,
        -0.8,
        0.8,
      );
    }
  return out;
}

/**
 * The tone of solid rock. Slabs of three sizes, each tilted its own way, are laid over
 * each other as a small height map. A pixel is dark where what is close round it is
 * higher, and light where it is lower. So a ledge has a pale lip and a dark foot
 * whichever way it faces.
 */
export function rockTone(
  c: Canvas,
  cliff: boolean,
  lean: readonly [Field, Field],
  tone: Field,
  fine: Field,
  rough: Field,
): Field {
  const count = c.n * c.n;
  const top = new Float32Array(count);
  const wx = lean[0].map((v, i) => v * 3 + rough[i] * 1.5 + fine[i] * 0.6);
  const wz = lean[1].map((v, i) => v * 3 - rough[i] * 1.5 + fine[i] * 0.6);
  let own: Field = top;
  for (const [k, size, long, much, tall, crack] of cliff
    ? [
        [0, 58, 1.5, 1, 9, 1.5],
        [1, 25, 1.5, 0.7, 2.4, 0.6],
        [2, 8, 1.2, 0.3, 0.7, 0],
      ]
    : [
        [0, 36, 1.7, 1, 5, 0.9],
        [1, 14, 1.7, 0.6, 2.6, 0.55],
        [2, 6, 1.2, 0.3, 1.2, 0],
      ]) {
    const a = cells(
      c,
      `${cliff ? "cliff" : "rock"}${k}`,
      size,
      long,
      wx,
      wz,
      much,
    );
    if (k === 0) own = a.own;
    for (let i = 0; i < count; i++)
      top[i] +=
        tall * (a.own[i] + a.tilt[i] * 0.95) -
        (a.crack[i] < crack + 0.3 * tone[i] ? tall * 0.55 : 0);
  }
  for (let i = 0; i < count; i++) top[i] += 0.5 * rough[i] + 0.35 * fine[i];
  const near = blur(top, c.n, 1);
  const mid = blur(top, c.n, 4);
  const far = blur(top, c.n, 11);
  return top.map((v, i) =>
    clamp(
      (cliff ? 0.34 : 0.5) +
        0.1 * (own[i] - 0.5) +
        0.1 * (v - near[i]) +
        0.062 * (v - mid[i]) +
        0.032 * (v - far[i]),
      0.02,
      0.98,
    ),
  );
}
