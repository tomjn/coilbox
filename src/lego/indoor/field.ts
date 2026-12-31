/**
 * Noise, shapes and plates for the texture sheet of the indoor LEGO library, and the height
 * picture they are drawn on. All lengths are in elmos.
 *
 * The sheet has to be the same bytes on every computer, so this uses only `+`, `-`, `*`,
 * `/`, `Math.sqrt` and the angles of `portableAngles.ts`.
 */

import {
  portableAtan2,
  portableCos,
  portableHypot,
  portableSin,
} from "../portableAngles";

/** Pixels per elmo of the colour picture. */
export const PPE = 4;

export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : Math.min(x, b));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function hash2(x: number, y: number, s = 0): number {
  let h =
    Math.imul(x | 0, 374761393) ^
    Math.imul(y | 0, 668265263) ^
    Math.imul((s | 0) + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth noise. `period` is the number of cells after which it repeats along x, or 0. */
function vnoise(x: number, y: number, s: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let fx = x - xi;
  let fy = y - yi;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const wrap = (i: number) => (period ? ((i % period) + period) % period : i);
  const x0 = wrap(xi);
  const x1 = wrap(xi + 1);
  const a = hash2(x0, yi, s);
  const b = hash2(x1, yi, s);
  const c = hash2(x0, yi + 1, s);
  const d = hash2(x1, yi + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Several layers of noise, each about twice as fine as the last. From 0 to 1. */
export function fbm(x: number, y: number, s = 0, octaves = 4): number {
  let v = 0;
  let a = 0.5;
  let n = 0;
  let [px, py] = [x, y];
  for (let i = 0; i < octaves; i++) {
    v += a * vnoise(px, py, s + i * 17, 0);
    n += a;
    px *= 2.03;
    py *= 2.03;
    a *= 0.5;
  }
  return v / n;
}

/** The same, for a panel that repeats along x: `period` cells across, which is a whole
 *  number, so that its two ends match. */
export function fbmTiled(
  x: number,
  y: number,
  period: number,
  s: number,
  octaves: number,
): number {
  let v = 0;
  let a = 0.5;
  let n = 0;
  let [px, py, p] = [x, y, period];
  for (let i = 0; i < octaves; i++) {
    v += a * vnoise(px, py, s + i * 17, p);
    n += a;
    px *= 2;
    py *= 2;
    p *= 2;
    a *= 0.5;
  }
  return v / n;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How far a place is from the edge of a shape. It is negative inside. */
export interface Shape {
  (x: number, y: number): number;
  /** Left, top, right and bottom of what it covers, if that is not everything. Only the
   *  pixels in there are looked at. */
  box?: readonly [number, number, number, number];
}
export type Point = readonly [number, number];

const TAU = 2 * Math.PI;

const within = (
  box: readonly [number, number, number, number],
  shape: Shape,
): Shape => Object.assign(shape, { box });
const around = (cx: number, cy: number, r: number, shape: Shape) =>
  within([cx - r, cy - r, cx + r, cy + r], shape);

export const sd = {
  box: (cx: number, cy: number, hw: number, hh: number, r = 0) =>
    within([cx - hw, cy - hh, cx + hw, cy + hh], (x, y) => {
      const dx = Math.abs(x - cx) - hw + r;
      const dy = Math.abs(y - cy) - hh + r;
      return (
        Math.min(Math.max(dx, dy), 0) +
        portableHypot(Math.max(dx, 0), Math.max(dy, 0)) -
        r
      );
    }),
  circle: (cx: number, cy: number, r: number) =>
    around(cx, cy, r, (x, y) => portableHypot(x - cx, y - cy) - r),
  ring: (cx: number, cy: number, r: number, w: number) =>
    around(
      cx,
      cy,
      r + w / 2,
      (x, y) => Math.abs(portableHypot(x - cx, y - cy) - r) - w / 2,
    ),
  /** `r` is the distance from the middle to a side. */
  ngon: (cx: number, cy: number, r: number, n: number, rot = 0) =>
    around(cx, cy, r / portableCos(Math.PI / n), (x, y) => {
      const a = portableAtan2(y - cy, x - cx) - rot;
      const k = TAU / n;
      const b = a - k * Math.round(a / k);
      return portableHypot(x - cx, y - cy) * portableCos(b) - r;
    }),
  capsule: (x1: number, y1: number, x2: number, y2: number, r: number) => {
    const bx = x2 - x1;
    const by = y2 - y1;
    return within(
      [
        Math.min(x1, x2) - r,
        Math.min(y1, y2) - r,
        Math.max(x1, x2) + r,
        Math.max(y1, y2) + r,
      ],
      (x, y) => {
        const px = x - x1;
        const py = y - y1;
        const h = clamp((px * bx + py * by) / (bx * bx + by * by || 1));
        return portableHypot(px - bx * h, py - by * h) - r;
      },
    );
  },
  poly: (pts: readonly Point[]) => {
    const xs = pts.map(([x]) => x);
    const ys = pts.map(([, y]) => y);
    return within(
      [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      (x, y) => {
        let d = Number.POSITIVE_INFINITY;
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i];
          const [xj, yj] = pts[j];
          const ex = xj - xi;
          const ey = yj - yi;
          const wx = x - xi;
          const wy = y - yi;
          const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey));
          d = Math.min(d, portableHypot(wx - ex * t, wy - ey * t));
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
            inside = !inside;
        }
        return inside ? -d : d;
      },
    );
  },
  /** The part of a ring between two angles, in radians. */
  arc: (
    cx: number,
    cy: number,
    r: number,
    w: number,
    a0: number,
    a1: number,
  ) => {
    const ends = [a0, a1].map(
      (a): Point => [cx + r * portableCos(a), cy + r * portableSin(a)],
    );
    return around(cx, cy, r + w / 2, (x, y) => {
      const off = Math.abs(portableHypot(x - cx, y - cy) - r) - w / 2;
      if (off >= 0) return off;
      let a = portableAtan2(y - cy, x - cx);
      while (a < a0) a += TAU;
      if (a <= a1) return off;
      return (
        Math.min(...ends.map(([ex, ey]) => portableHypot(x - ex, y - ey))) -
        w / 2
      );
    });
  },
  sub: (a: Shape, b: Shape): Shape =>
    Object.assign((x: number, y: number) => Math.max(a(x, y), -b(x, y)), {
      box: a.box,
    }),
  and: (a: Shape, b: Shape): Shape =>
    Object.assign((x: number, y: number) => Math.max(a(x, y), b(x, y)), {
      box: b.box ?? a.box,
    }),
};

// ---- irregular plating: a region split again and again by lines at 0, 45, 90 and 135 degrees ----

export interface Plate {
  /** How far the plate stands out, before a panel scales it. */
  step: number;
  /** From 0 to 1. */
  tint: number;
}
interface Cut {
  a: number;
  b: number;
  c: number;
  left: Plates;
  right: Plates;
}
export type Plates = Plate | Cut;

function clipPoly(
  pts: readonly Point[],
  a: number,
  b: number,
  c: number,
  side: 1 | -1,
): Point[] {
  const out: Point[] = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const dp = side * (a * p[0] + b * p[1] - c);
    const dq = side * (a * q[0] + b * q[1] - c);
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

function polyArea(p: readonly Point[]): number {
  let s = 0;
  p.forEach(([x, y], i) => {
    const q = p[(i + 1) % p.length];
    s += x * q[1] - q[0] * y;
  });
  return Math.abs(s) / 2;
}

/** The rough width: the area over the longest way across. */
function polyWidth(p: readonly Point[]): number {
  let m = 0;
  for (const [i, a] of p.entries())
    for (const b of p.slice(i + 1))
      m = Math.max(m, portableHypot(a[0] - b[0], a[1] - b[1]));
  return polyArea(p) / (m || 1);
}

export interface PlateOptions {
  maxArea: number;
  minW: number;
  /** The share of the cuts that run at 45 or 135 degrees. */
  diag: number;
  snap: number;
}

const HALF = Math.sqrt(0.5);
const STEPS = [0, 0, 0, 0.8, 1.6, -0.8];

export function makePlates(
  seed: number,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  { maxArea, minW, diag, snap }: PlateOptions,
): Plates {
  const r = rng(seed);
  const plate = (): Plate => ({
    step: STEPS[Math.floor(r() * STEPS.length)],
    tint: r(),
  });
  const build = (poly: readonly Point[], depth: number): Plates => {
    if (depth > 14 || polyArea(poly) < maxArea * (0.35 + 0.65 * r()))
      return plate();
    for (let tries = 0; tries < 8; tries++) {
      const k = r();
      const [a, b] =
        k < diag / 2
          ? [HALF, HALF]
          : k < diag
            ? [-HALF, HALF]
            : k < diag + (1 - diag) / 2
              ? [1, 0]
              : [0, 1];
      const along = poly.map(([x, y]) => a * x + b * y);
      const lo = Math.min(...along);
      const hi = Math.max(...along);
      const c = Math.round((lo + (hi - lo) * (0.3 + 0.4 * r())) / snap) * snap;
      const left = clipPoly(poly, a, b, c, 1);
      const right = clipPoly(poly, a, b, c, -1);
      if (
        left.length >= 3 &&
        right.length >= 3 &&
        polyWidth(left) >= minW &&
        polyWidth(right) >= minW
      )
        return {
          a,
          b,
          c,
          left: build(left, depth + 1),
          right: build(right, depth + 1),
        };
    }
    return plate();
  };
  return build(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    0,
  );
}

/** The plate at a place, and how far its nearest edge is. */
export function plateAt(
  tree: Plates,
  x: number,
  y: number,
): { plate: Plate; d: number } {
  let n = tree;
  let d = Number.POSITIVE_INFINITY;
  while ("left" in n) {
    const v = n.a * x + n.b * y - n.c;
    d = Math.min(d, Math.abs(v));
    n = v < 0 ? n.left : n.right;
  }
  return { plate: n, d };
}

// ---- shards: broken plates of raw metal, all of another size, each leaning its own way ----

export interface Shard {
  id: string;
  /** Two numbers from 0 to 1 that are the shard's own. */
  tint: number;
  lit: number;
  /** A place inside it. */
  x: number;
  y: number;
  /** How much it rises for each elmo to the right and down, from -1 to 1. */
  lean: Point;
}
export interface ShardPlace {
  shard: Shard;
  /** How far the nearest edge is. */
  d: number;
  /** How far the nearest edge of a large shard is. */
  gap: number;
}

/** Shards whose middles are about `cell` apart. Each has a weight as well as a middle, so a
 *  heavy one takes room from those beside it. */
function broken(
  seed: number,
  cell: number,
): (x: number, y: number) => ShardPlace {
  // They are longer than wide, along a slanted line.
  const [cos, sin, squeeze] = [0.8, 0.6, 1.7];
  const made = new Map<
    string,
    Shard & { u: number; v: number; weight: number }
  >();
  const at = (i: number, j: number) => {
    const id = `${seed} ${i} ${j}`;
    let one = made.get(id);
    if (!one) {
      const h = (n: number) => hash2(i, j, seed + n);
      const u = (i + 0.5 + (h(1) - 0.5) * 0.98) * cell;
      const v = (j + 0.5 + (h(2) - 0.5) * 0.98) * cell;
      const heavy = h(5);
      one = {
        id,
        u,
        v,
        x: u * cos - (v / squeeze) * sin,
        y: u * sin + (v / squeeze) * cos,
        tint: h(4),
        lit: h(6),
        lean: [h(7) * 2 - 1, h(8) * 2 - 1],
        weight: heavy * heavy * cell * cell * 0.8,
      };
      made.set(id, one);
    }
    return one;
  };
  return (x, y) => {
    const u = x * cos + y * sin;
    const v = (y * cos - x * sin) * squeeze;
    const ci = Math.floor(u / cell);
    const cj = Math.floor(v / cell);
    let first = at(ci, cj);
    let second = first;
    let [p1, p2] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    for (let j = cj - 2; j <= cj + 2; j++)
      for (let i = ci - 2; i <= ci + 2; i++) {
        const s = at(i, j);
        const p = (u - s.u) * (u - s.u) + (v - s.v) * (v - s.v) - s.weight;
        if (p < p1) {
          [second, p2] = [first, p1];
          [first, p1] = [s, p];
        } else if (p < p2) [second, p2] = [s, p];
      }
    const apart = portableHypot(first.u - second.u, first.v - second.v) || 1;
    const d = (p2 - p1) / (2 * apart * squeeze);
    return { shard: first, d, gap: d };
  };
}

/** Large shards, and about half of them broken again into small ones. */
export function shardsAt(
  seed: number,
  cell: number,
): (x: number, y: number) => ShardPlace {
  const large = broken(seed, cell);
  const small = broken(seed + 100, cell * 0.45);
  return (x, y) => {
    const whole = large(x, y);
    if (whole.shard.tint > 0.5) return whole;
    const part = small(x, y);
    return {
      shard: { ...part.shard, id: `${whole.shard.id} ${part.shard.id}` },
      d: Math.min(whole.d, part.d),
      gap: whole.d,
    };
  };
}

// ---- the height picture of one panel ----

export interface Paint {
  /** What the shape adds to the height, which is negative for a hollow. */
  h?: number;
  /** How wide its sloped edge is. */
  bevel?: number;
  round?: boolean;
  mat?: number;
  glow?: number;
  tint?: number;
}

export class Field {
  /** Size in pixels. */
  readonly w: number;
  readonly h: number;
  /** Height in elmos. */
  readonly H: Float32Array;
  /** The number of the material. */
  readonly M: Uint8Array;
  /** Glow, from 0 to 1. */
  readonly G: Float32Array;
  /** Lighter or darker than the material, about -1 to 1. */
  readonly T: Float32Array;
  /** How much the surface leans, as a rise to the right and down for each elmo. It is added
   *  to the slope of the height, so a plate can lean without standing out at its edges. */
  readonly leanX: Float32Array;
  readonly leanY: Float32Array;
  /** Paint is worn at short parts of the edges only, not all along them. */
  sparse = false;
  /** It is a side of a wall or a machine that stands on the floor. Water runs down it and
   *  stains its lower edge. */
  upright = false;
  /** It is on the outside of a building or a ship, where the sun is on it. */
  outside = false;
  /** 1 where the relief has a seam. Nothing is drawn from it. The test of seams reads it. */
  readonly seam: Uint8Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.H = new Float32Array(w * h);
    this.M = new Uint8Array(w * h);
    this.G = new Float32Array(w * h);
    this.T = new Float32Array(w * h);
    this.leanX = new Float32Array(w * h);
    this.leanY = new Float32Array(w * h);
    this.seam = new Uint8Array(w * h);
  }

  each(
    fn: (x: number, y: number, k: number) => void,
    [left, top, right, bottom] = [0, 0, this.w / PPE, this.h / PPE],
  ): void {
    const i0 = Math.max(0, Math.floor(left * PPE));
    const i1 = Math.min(this.w, Math.ceil(right * PPE));
    const j1 = Math.min(this.h, Math.ceil(bottom * PPE));
    for (let j = Math.max(0, Math.floor(top * PPE)); j < j1; j++)
      for (let i = i0; i < i1; i++)
        fn((i + 0.5) / PPE, (j + 0.5) / PPE, j * this.w + i);
  }

  paint(shape: Shape, o: Paint, seam = false): void {
    const bevel = o.bevel ?? 0.6;
    this.each(
      (x, y, k) => {
        const d = shape(x, y);
        if (d >= 0) return;
        if (o.h !== undefined) {
          let t = bevel <= 0 ? 1 : Math.min(1, -d / bevel);
          if (o.round) t = Math.sqrt(1 - (1 - t) * (1 - t));
          this.H[k] += o.h * t;
        }
        if (seam) this.seam[k] = 1;
        // Another material covers a seam that was there.
        else if (o.mat !== undefined) this.seam[k] = 0;
        if (o.mat !== undefined) {
          this.M[k] = o.mat;
          this.leanX[k] = 0;
          this.leanY[k] = 0;
        }
        if (o.glow !== undefined) this.G[k] = o.glow;
        if (o.tint !== undefined) this.T[k] = o.tint;
      },
      shape.box as [number, number, number, number] | undefined,
    );
  }
}

/** The mean over a square of `2 * r + 1` pixels. The edges go on outwards. */
export function blur(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
): Float32Array {
  const pass = (
    from: Float32Array,
    n: number,
    step: number,
    rows: number,
    jump: number,
  ) => {
    const to = new Float32Array(from.length);
    for (let j = 0; j < rows; j++) {
      const row = j * jump;
      const at = (i: number) => from[row + clamp(i, 0, n - 1) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        to[row + i * step] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    return to;
  };
  return pass(pass(src, w, 1, h, w), h, w, w, 1);
}
