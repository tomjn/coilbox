// Shared height-field tools for the indoor kit. Pure JS, runs in node and the browser.
// Everything is authored as height in elmos. Normal, AO and wear are derived from that height.

export const clamp = (x, a = 0, b = 1) => (x < a ? a : Math.min(x, b));
export const mix = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function hash2(x, y, s = 0) {
  let h =
    Math.imul(x | 0, 374761393) ^
    Math.imul(y | 0, 668265263) ^
    Math.imul((s | 0) + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function vnoise(x, y, s = 0) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  let fx = x - xi,
    fy = y - yi;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, s),
    b = hash2(xi + 1, yi, s),
    c = hash2(xi, yi + 1, s),
    d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export function fbm(x, y, s = 0, oct = 4) {
  let v = 0,
    a = 0.5,
    n = 0;
  for (let i = 0; i < oct; i++) {
    v += a * vnoise(x, y, s + i * 17);
    n += a;
    x *= 2.03;
    y *= 2.03;
    a *= 0.5;
  }
  return v / n;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- signed distance shapes (negative inside), all in elmos ----
export const sd = {
  box:
    (cx, cy, hw, hh, r = 0) =>
    (x, y) => {
      const dx = Math.abs(x - cx) - hw + r,
        dy = Math.abs(y - cy) - hh + r;
      return (
        Math.min(Math.max(dx, dy), 0) +
        Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) -
        r
      );
    },
  circle: (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r,
  ring: (cx, cy, r, w) => (x, y) =>
    Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2,
  ngon:
    (cx, cy, r, n, rot = 0) =>
    (x, y) => {
      // r is the inscribed radius
      const a = Math.atan2(y - cy, x - cx) - rot,
        k = (2 * Math.PI) / n;
      const b = a - k * Math.round(a / k);
      return Math.hypot(x - cx, y - cy) * Math.cos(b) - r;
    },
  capsule: (x1, y1, x2, y2, r) => (x, y) => {
    const px = x - x1,
      py = y - y1,
      bx = x2 - x1,
      by = y2 - y1;
    const h = clamp((px * bx + py * by) / (bx * bx + by * by || 1));
    return Math.hypot(px - bx * h, py - by * h) - r;
  },
  poly: (pts) => (x, y) => {
    let d = Infinity,
      inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i],
        [xj, yj] = pts[j];
      const ex = xj - xi,
        ey = yj - yi,
        wx = x - xi,
        wy = y - yi;
      const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey));
      d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside ? -d : d;
  },
  arc: (cx, cy, r, w, a0, a1) => (x, y) => {
    // ring segment between angles a0..a1 (radians)
    let a = Math.atan2(y - cy, x - cx);
    while (a < a0) a += 2 * Math.PI;
    const dr = Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
    if (a <= a1) return dr;
    const e0 =
      Math.hypot(x - cx - r * Math.cos(a0), y - cy - r * Math.sin(a0)) - w / 2;
    const e1 =
      Math.hypot(x - cx - r * Math.cos(a1), y - cy - r * Math.sin(a1)) - w / 2;
    return Math.min(e0, e1);
  },
  sub: (a, b) => (x, y) => Math.max(a(x, y), -b(x, y)),
  and: (a, b) => (x, y) => Math.max(a(x, y), b(x, y)),
  or:
    (...f) =>
    (x, y) => {
      let d = Infinity;
      for (const g of f) d = Math.min(d, g(x, y));
      return d;
    },
  // hexagon grid: distance to the nearest cell edge (negative inside a cell), pointy-top cells of inscribed radius r
  hexgrid:
    (r, gap = 0) =>
    (x, y) =>
      -(hexCell(x, y, r).d - gap),
};

// Pointy-top hexagon lattice. Returns the cell's column and row and the distance from (x,y) to its edge.
export function hexCell(x, y, r) {
  const w = 2 * r,
    sx = w,
    sy = w * 0.8660254;
  let best = 1e9,
    bi = 0,
    bj = 0,
    bx = 0,
    by = 0;
  const j0 = Math.round(y / sy);
  for (let j = j0 - 1; j <= j0 + 1; j++) {
    const off = j & 1 ? 0.5 * sx : 0;
    const i0 = Math.round((x - off) / sx);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const cx = i * sx + off,
        cy = j * sy;
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d < best) {
        best = d;
        bi = i;
        bj = j;
        bx = cx;
        by = cy;
      }
    }
  }
  // pointy-top hex distance for this lattice
  const px = Math.abs(x - bx),
    py = Math.abs(y - by);
  const dist = Math.max(px, px * 0.5 + py * 0.8660254);
  return { i: bi, j: bj, cx: bx, cy: by, d: r - dist };
}

// ---- irregular plating: a binary split of a region by lines at 0, 45, 90 and 135 degrees ----
function clipPoly(pts, a, b, c, keepNeg) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    let dp = a * p[0] + b * p[1] - c,
      dq = a * q[0] + b * q[1] - c;
    if (!keepNeg) {
      dp = -dp;
      dq = -dq;
    }
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}
function polyArea(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    s += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return Math.abs(s) / 2;
}
function polyThin(p) {
  // rough width: area / longest extent
  let m = 0;
  for (let i = 0; i < p.length; i++)
    for (let j = i + 1; j < p.length; j++)
      m = Math.max(m, Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]));
  return polyArea(p) / (m || 1);
}
export function makePlates(seed, x0, y0, x1, y1, o = {}) {
  const r = rng(seed);
  const maxArea = o.maxArea || 20000,
    minW = o.minW || 24,
    diag = o.diag ?? 0.7,
    snap = o.snap || 8;
  let nextId = 0;
  const steps = o.steps || [0, 0, 0, 0.8, 1.6, -0.8];
  const build = (poly, depth) => {
    const area = polyArea(poly);
    if (depth > 14 || area < maxArea * (0.35 + 0.65 * r()))
      return {
        id: nextId++,
        step: steps[(r() * steps.length) | 0],
        tint: r(),
        area,
      };
    for (let tries = 0; tries < 8; tries++) {
      const k = r();
      const ang =
        k < diag / 2 ? 45 : k < diag ? 135 : k < diag + (1 - diag) / 2 ? 0 : 90;
      const a = Math.cos((ang * Math.PI) / 180),
        b = Math.sin((ang * Math.PI) / 180);
      let lo = Infinity,
        hi = -Infinity;
      for (const p of poly) {
        const v = a * p[0] + b * p[1];
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      let c = lo + (hi - lo) * (0.3 + 0.4 * r());
      c = Math.round(c / snap) * snap;
      const L = clipPoly(poly, a, b, c, true),
        R = clipPoly(poly, a, b, c, false);
      if (
        L.length < 3 ||
        R.length < 3 ||
        polyThin(L) < minW ||
        polyThin(R) < minW
      )
        continue;
      return { a, b, c, l: build(L, depth + 1), r: build(R, depth + 1) };
    }
    return {
      id: nextId++,
      step: steps[(r() * steps.length) | 0],
      tint: r(),
      area,
    };
  };
  const tree = build(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    0,
  );
  tree.count = nextId;
  return tree;
}
const _pl = { leaf: null, d: 0 };
export function plateAt(tree, x, y) {
  let n = tree,
    d = 1e9;
  while (n.l) {
    const v = n.a * x + n.b * y - n.c;
    const av = v < 0 ? -v : v;
    if (av < d) d = av;
    n = v < 0 ? n.l : n.r;
  }
  _pl.leaf = n;
  _pl.d = d;
  return _pl;
}

// ---- a height field with material ids and glow ----
export class Field {
  constructor(w, h, ppe) {
    this.w = w;
    this.h = h;
    this.s = ppe;
    this.H = new Float32Array(w * h);
    this.M = new Uint8Array(w * h);
    this.G = new Float32Array(w * h);
    this.T = new Float32Array(w * h); // tint, -1..1
  }
  // Paints a shape. rect = [x0,y0,x1,y1] in elmos clips it. o: {h, bevel, round, mode:'add'|'set'|'max', base, mat, glow, inset, tint}
  paint(f, rect, o) {
    const s = this.s;
    const i0 = Math.max(0, Math.floor(rect[0] * s)),
      i1 = Math.min(this.w, Math.ceil(rect[2] * s));
    const j0 = Math.max(0, Math.floor(rect[1] * s)),
      j1 = Math.min(this.h, Math.ceil(rect[3] * s));
    const bev = o.bevel ?? 0.6,
      inset = o.inset || 0,
      mode = o.mode || "add";
    for (let j = j0; j < j1; j++) {
      const y = (j + 0.5) / s;
      for (let i = i0; i < i1; i++) {
        const d = f((i + 0.5) / s, y);
        if (d >= 0) continue;
        const k = j * this.w + i;
        let t = bev <= 0 ? 1 : Math.min(1, -d / bev);
        if (o.round) t = Math.sqrt(1 - (1 - t) * (1 - t));
        if (o.h !== undefined) {
          if (mode === "set") this.H[k] = (o.base || 0) + o.h * t;
          else if (mode === "max")
            this.H[k] = Math.max(this.H[k], (o.base || 0) + o.h * t);
          else this.H[k] += o.h * t;
        }
        if (d < -inset) {
          if (o.mat !== undefined) this.M[k] = o.mat;
          if (o.glow !== undefined) this.G[k] = o.glow;
          if (o.tint !== undefined) this.T[k] = o.tint;
        }
      }
    }
  }
}

// Box blur of a float array, radius in pixels, separable. Edges clamp.
export function blur(src, w, h, r) {
  const tmp = new Float32Array(w * h),
    out = new Float32Array(w * h),
    n = 2 * r + 1;
  for (let j = 0; j < h; j++) {
    let acc = 0;
    const row = j * w;
    for (let i = -r; i <= r; i++) acc += src[row + clamp(i, 0, w - 1)];
    for (let i = 0; i < w; i++) {
      tmp[row + i] = acc / n;
      acc +=
        src[row + Math.min(w - 1, i + r + 1)] - src[row + Math.max(0, i - r)];
    }
  }
  for (let i = 0; i < w; i++) {
    let acc = 0;
    for (let j = -r; j <= r; j++) acc += tmp[clamp(j, 0, h - 1) * w + i];
    for (let j = 0; j < h; j++) {
      out[j * w + i] = acc / n;
      acc +=
        tmp[Math.min(h - 1, j + r + 1) * w + i] -
        tmp[Math.max(0, j - r) * w + i];
    }
  }
  return out;
}

// Tangent space normal map (RGB bytes, OpenGL convention with v up when the image is drawn top row first).
export function normalMap(H, w, h, ppe, out, stride = 4, strength = 1) {
  for (let j = 0; j < h; j++) {
    const ja = Math.max(0, j - 1),
      jb = Math.min(h - 1, j + 1);
    for (let i = 0; i < w; i++) {
      const ia = Math.max(0, i - 1),
        ib = Math.min(w - 1, i + 1);
      const sx =
        ((H[j * w + ib] - H[j * w + ia]) * ppe * strength) / (ib - ia || 1);
      const sy =
        ((H[jb * w + i] - H[ja * w + i]) * ppe * strength) / (jb - ja || 1);
      const l = 1 / Math.hypot(sx, sy, 1),
        k = (j * w + i) * stride;
      out[k] = 127.5 - sx * l * 127.5;
      out[k + 1] = 127.5 + sy * l * 127.5;
      out[k + 2] = 127.5 + l * 127.5;
      if (stride === 4) out[k + 3] = 255;
    }
  }
  return out;
}

export const hex = (s) => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
