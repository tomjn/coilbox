// Part generators for the interior kit. Every part is real geometry in elmos, mapped to one panel of the sheet.
// A raw mesh is { v: number[] (x,y,z,nx,ny,nz,u,v per vertex), i: number[] }.
import * as THREE from "three";

let PAN = null,
  EL = 1024;
export function setPanels(p) {
  PAN = p.panels;
  EL = p.elmos;
}
export const panelOf = (n) => {
  const p = PAN[n];
  if (!p) throw new Error(`no panel ${n}`);
  return p;
};
const UV = (p, s, t) => [(p.x + s) / EL, 1 - (p.y + t) / EL];

class Raw {
  constructor() {
    this.v = [];
    this.i = [];
  }
  // pts: 3 or 4 points, uvs to match, hint: wanted normal direction, ns: optional per vertex normals
  face(pts, uvs, hint, ns) {
    // Newell's method, so a quad with one collapsed edge still gets a normal
    let nx = 0,
      ny = 0,
      nz = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k],
        q = pts[(k + 1) % pts.length];
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l;
    ny /= l;
    nz /= l;
    let flip = false;
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      flip = true;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const base = this.v.length / 8;
    for (let k = 0; k < pts.length; k++) {
      const n = ns ? ns[k] : [nx, ny, nz];
      this.v.push(
        pts[k][0],
        pts[k][1],
        pts[k][2],
        n[0],
        n[1],
        n[2],
        uvs[k][0],
        uvs[k][1],
      );
    }
    const order = pts.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3];
    for (let k = 0; k < order.length; k += 3)
      this.i.push(
        base + order[k],
        base + order[k + (flip ? 2 : 1)],
        base + order[k + (flip ? 1 : 2)],
      );
  }
}

// Extrudes a profile along +x. prof: [[o, y, t, smooth?]...] where o is the offset to the room side (+z),
// t is the place across the panel in elmos. ka and kb shear the two ends for mitres (x shift per unit o).
// rise is how much higher the strip gets for each elmo along it, for the side of a ramp.
export function strip(a) {
  const R = new Raw(),
    p = panelOf(a.panel),
    prof = a.prof,
    len = a.len,
    ka = a.ka || 0,
    kb = a.kb || 0,
    u0 = a.u0 || 0,
    rise = a.rise || 0;
  const segN = [];
  for (let k = 0; k < prof.length - 1; k++) {
    const d0 = prof[k + 1][0] - prof[k][0],
      dy = prof[k + 1][1] - prof[k][1],
      l = Math.hypot(d0, dy) || 1;
    const tilt = Math.hypot(1, (rise * d0) / l);
    segN.push([(rise * d0) / l / tilt, -d0 / l / tilt, dy / l / tilt]);
  }
  const vn = (k, seg) => {
    if (!prof[k][3] || k === 0 || k === prof.length - 1) return segN[seg];
    const A = segN[k - 1],
      B = segN[k],
      l = Math.hypot(A[1] + B[1], A[2] + B[2]) || 1;
    return [0, (A[1] + B[1]) / l, (A[2] + B[2]) / l];
  };
  let x = 0;
  while (x < len - 1e-6) {
    const ph = (x + u0) % p.w,
      xb = Math.min(len, x + (p.w - ph));
    for (let k = 0; k < prof.length - 1; k++) {
      const P = prof[k],
        Q = prof[k + 1];
      const X = (xx, o) =>
        xx <= 1e-6 ? ka * o : xx >= len - 1e-6 ? len + kb * o : xx;
      R.face(
        [
          [X(x, P[0]), P[1] + rise * x, P[0]],
          [X(xb, P[0]), P[1] + rise * xb, P[0]],
          [X(xb, Q[0]), Q[1] + rise * xb, Q[0]],
          [X(x, Q[0]), Q[1] + rise * x, Q[0]],
        ],
        [
          UV(p, ph, P[2]),
          UV(p, ph + (xb - x), P[2]),
          UV(p, ph + (xb - x), Q[2]),
          UV(p, ph, Q[2]),
        ],
        segN[k],
        [vn(k, k), vn(k, k), vn(k + 1, k), vn(k + 1, k)],
      );
    }
    x = xb;
  }
  return R;
}

export function shapePts(s) {
  if (s[0] === "box") {
    const w = s[1] / 2,
      d = s[2] / 2;
    return [
      [-w, -d],
      [w, -d],
      [w, d],
      [-w, d],
    ];
  }
  if (s[0] === "cbox") {
    const w = s[1] / 2,
      d = s[2] / 2,
      c = s[3];
    return [
      [-w + c, -d],
      [w - c, -d],
      [w, -d + c],
      [w, d - c],
      [w - c, d],
      [-w + c, d],
      [-w, d - c],
      [-w, -d + c],
    ];
  }
  if (s[0] === "ngon") {
    const out = [];
    for (let k = 0; k < s[2]; k++) {
      const a = ((s[3] || 0) * Math.PI) / 180 + (k / s[2]) * 2 * Math.PI;
      out.push([Math.cos(a) * s[1], Math.sin(a) * s[1]]);
    }
    return out;
  }
  return s[1];
}
function insetPoly(pts, c) {
  const n = pts.length,
    out = [];
  for (let k = 0; k < n; k++) {
    const a = pts[(k + n - 1) % n],
      b = pts[k],
      d = pts[(k + 1) % n];
    const e1 = [b[0] - a[0], b[1] - a[1]],
      e2 = [d[0] - b[0], d[1] - b[1]];
    const l1 = Math.hypot(...e1) || 1,
      l2 = Math.hypot(...e2) || 1;
    const n1 = [-e1[1] / l1, e1[0] / l1],
      n2 = [-e2[1] / l2, e2[0] / l2]; // inward for a counter-clockwise polygon in (x,z) seen with z down
    const k2 = c / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    out.push([b[0] + (n1[0] + n2[0]) * k2, b[1] + (n1[1] + n2[1]) * k2]);
  }
  return out;
}
// An upright prism over a polygon in (x,z), from y0 to y1, with a chamfer round its top edge.
// taper [sx, sz, dx, dz] shrinks and shifts the top. top and side name panels.
export function prism(a) {
  const R = new Raw();
  const pts = shapePts(a.shape).map((q) => [q[0], q[1]]);
  let area = 0;
  for (let k = 0; k < pts.length; k++) {
    const q = pts[(k + 1) % pts.length];
    area += pts[k][0] * q[1] - q[0] * pts[k][1];
  }
  if (area < 0) pts.reverse(); // now inward normals are (-ey, ex)
  const [y0, y1] = a.y,
    c = a.c || 0,
    tp = a.taper || [1, 1, 0, 0];
  const cx = pts.reduce((s, q) => s + q[0], 0) / pts.length,
    cz = pts.reduce((s, q) => s + q[1], 0) / pts.length;
  const top = pts.map((q) => [
    cx + (q[0] - cx) * tp[0] + (tp[2] || 0),
    cz + (q[1] - cz) * tp[1] + (tp[3] || 0),
  ]);
  const ins = c > 0 ? insetPoly(top, c) : top;
  const pt = panelOf(a.top || a.side),
    ps = panelOf(a.side || a.top);
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (const q of pts.concat(top)) {
    x0 = Math.min(x0, q[0]);
    x1 = Math.max(x1, q[0]);
    z0 = Math.min(z0, q[1]);
    z1 = Math.max(z1, q[1]);
  }
  const tm = a.topMap || "fit",
    off = a.topOff || [0, 0],
    ang = ((a.topAng || 0) * Math.PI) / 180,
    ca = Math.cos(ang),
    sa = Math.sin(ang);
  const tuv = (q) => {
    if (tm === "world") {
      const X = q[0] * ca - q[1] * sa + off[0],
        Z = q[0] * sa + q[1] * ca + off[1];
      return UV(pt, X, Z);
    }
    let s = (q[0] - x0) / (x1 - x0 || 1),
      t = (q[1] - z0) / (z1 - z0 || 1);
    for (let r = 0; r < (a.topTurn || 0); r++) {
      const s2 = 1 - t;
      t = s;
      s = s2;
    }
    return UV(pt, s * pt.w, t * pt.h);
  };
  const n = pts.length,
    hSide = y1 - c - y0;
  let perim = 0;
  if (!a.noSide)
    for (let k = 0; k < n; k++) {
      const A = pts[k],
        B = pts[(k + 1) % n],
        TA = top[k],
        TB = top[(k + 1) % n];
      const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const out = [(B[1] - A[1]) / L, 0, -(B[0] - A[0]) / L];
      const su =
          L >= ps.w
            ? 0
            : a.sideFit
              ? (ps.w - L) / 2
              : Math.min(perim % ps.w, ps.w - L),
        sw = Math.min(L, ps.w);
      const sv = a.sideFit ? ps.h : Math.min(hSide, ps.h),
        v0 = a.sideV || 0;
      R.face(
        [
          [A[0], y0, A[1]],
          [B[0], y0, B[1]],
          [TB[0], y1 - c, TB[1]],
          [TA[0], y1 - c, TA[1]],
        ],
        [
          UV(ps, su, v0 + sv),
          UV(ps, su + sw, v0 + sv),
          UV(ps, su + sw, v0),
          UV(ps, su, v0),
        ],
        out,
      );
      perim += L;
    }
  if (c > 0)
    for (let k = 0; k < n; k++) {
      const A = top[k],
        B = top[(k + 1) % n],
        IA = ins[k],
        IB = ins[(k + 1) % n];
      R.face(
        [
          [A[0], y1 - c, A[1]],
          [B[0], y1 - c, B[1]],
          [IB[0], y1, IB[1]],
          [IA[0], y1, IA[1]],
        ],
        [tuv(A), tuv(B), tuv(IB), tuv(IA)],
        [0, 1, 0],
      );
    }
  if (!a.noTop) {
    const tris = THREE.ShapeUtils.triangulateShape(
      ins.map((q) => new THREE.Vector2(q[0], q[1])),
      [],
    );
    for (const t of tris)
      R.face(
        t.map((k) => [ins[k][0], y1, ins[k][1]]),
        t.map((k) => tuv(ins[k])),
        [0, 1, 0],
      );
  }
  if (a.bottom) {
    const tris = THREE.ShapeUtils.triangulateShape(
      pts.map((q) => new THREE.Vector2(q[0], q[1])),
      [],
    );
    const pb = panelOf(a.bottom === true ? a.side || a.top : a.bottom);
    for (const t of tris)
      R.face(
        t.map((k) => [pts[k][0], y0, pts[k][1]]),
        t.map((k) =>
          UV(
            pb,
            ((pts[k][0] - x0) / (x1 - x0 || 1)) * pb.w,
            ((pts[k][1] - z0) / (z1 - z0 || 1)) * pb.h,
          ),
        ),
        [0, -1, 0],
      );
  }
  return R;
}

// A surface of revolution round y. prof: [[r, y, smooth?]...] from the bottom up on the outside.
export function lathe(a) {
  const R = new Raw(),
    p = panelOf(a.panel),
    prof = a.prof,
    segs = a.segs || 12;
  const a0 = ((a.arc?.[0] || 0) * Math.PI) / 180,
    a1 = ((a.arc ? a.arc[1] : 360) * Math.PI) / 180;
  let total = 0;
  const acc = [0];
  for (let k = 0; k < prof.length - 1; k++) {
    total += Math.hypot(
      prof[k + 1][0] - prof[k][0],
      prof[k + 1][1] - prof[k][1],
    );
    acc.push(total);
  }
  const rep = a.rep || 1,
    per = segs / rep;
  const pn = [];
  for (let k = 0; k < prof.length - 1; k++) {
    const dr = prof[k + 1][0] - prof[k][0],
      dy = prof[k + 1][1] - prof[k][1],
      l = Math.hypot(dr, dy) || 1;
    pn.push([dy / l, -dr / l]);
  }
  const nAt = (k, seg) => {
    if (!a.smooth || k === 0 || k === prof.length - 1) return pn[seg];
    const A = pn[k - 1],
      B = pn[k],
      l = Math.hypot(A[0] + B[0], A[1] + B[1]) || 1;
    return [(A[0] + B[0]) / l, (A[1] + B[1]) / l];
  };
  for (let s = 0; s < segs; s++) {
    const t0 = a0 + ((a1 - a0) * s) / segs,
      t1 = a0 + ((a1 - a0) * (s + 1)) / segs;
    const ua = ((s % per) / per) * p.w,
      ub = (((s % per) + 1) / per) * p.w;
    for (let k = 0; k < prof.length - 1; k++) {
      const P = prof[k],
        Q = prof[k + 1];
      if (P[0] < 1e-6 && Q[0] < 1e-6) continue;
      const va = (1 - acc[k] / total) * p.h,
        vb = (1 - acc[k + 1] / total) * p.h;
      const N = (kk, t) => {
        const m = nAt(kk, k);
        return [m[0] * Math.cos(t), m[1], m[0] * Math.sin(t)];
      };
      const tm = (t0 + t1) / 2;
      const sm = a.smooth !== false;
      R.face(
        [
          [P[0] * Math.cos(t0), P[1], P[0] * Math.sin(t0)],
          [P[0] * Math.cos(t1), P[1], P[0] * Math.sin(t1)],
          [Q[0] * Math.cos(t1), Q[1], Q[0] * Math.sin(t1)],
          [Q[0] * Math.cos(t0), Q[1], Q[0] * Math.sin(t0)],
        ],
        [UV(p, ua, va), UV(p, ub, va), UV(p, ub, vb), UV(p, ua, vb)],
        [pn[k][0] * Math.cos(tm), pn[k][1], pn[k][0] * Math.sin(tm)],
        sm ? [N(k, t0), N(k, t1), N(k + 1, t1), N(k + 1, t0)] : undefined,
      );
    }
  }
  if (a.cap) {
    const pc = panelOf(a.cap),
      top = prof[prof.length - 1],
      r = top[0];
    for (let s = 0; s < segs; s++) {
      const t0 = a0 + ((a1 - a0) * s) / segs,
        t1 = a0 + ((a1 - a0) * (s + 1)) / segs;
      const q = (t) => [r * Math.cos(t), top[1], r * Math.sin(t)],
        uvq = (t) =>
          UV(
            pc,
            (0.5 + 0.5 * Math.cos(t)) * pc.w,
            (0.5 + 0.5 * Math.sin(t)) * pc.h,
          );
      R.face(
        [[0, top[1], 0], q(t0), q(t1)],
        [UV(pc, pc.w / 2, pc.h / 2), uvq(t0), uvq(t1)],
        [0, 1, 0],
      );
    }
  }
  return R;
}

// A flat rectangle facing up, w along x and d along z, mapped to a whole panel.
export function plane(a) {
  const R = new Raw(),
    p = panelOf(a.panel),
    w = a.size[0] / 2,
    d = a.size[1] / 2;
  const ru = a.repU || 1;
  for (let k = 0; k < ru; k++) {
    const xa = -w + (2 * w * k) / ru,
      xb = -w + (2 * w * (k + 1)) / ru;
    R.face(
      [
        [xa, 0, d],
        [xb, 0, d],
        [xb, 0, -d],
        [xa, 0, -d],
      ],
      [UV(p, 0, p.h), UV(p, p.w, p.h), UV(p, p.w, 0), UV(p, 0, 0)],
      [0, 1, 0],
    );
  }
  return R;
}

const GEN = { strip, prism, lathe, plane };
const _m = new THREE.Matrix4(),
  _n = new THREE.Matrix3(),
  _q = new THREE.Quaternion(),
  _e = new THREE.Euler(),
  _v = new THREE.Vector3();
function xform(raw, pos, rot, out) {
  _e.set(
    ((rot[0] || 0) * Math.PI) / 180,
    ((rot[1] || 0) * Math.PI) / 180,
    ((rot[2] || 0) * Math.PI) / 180,
    "YXZ",
  );
  _q.setFromEuler(_e);
  _m.compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    _q,
    new THREE.Vector3(1, 1, 1),
  );
  _n.getNormalMatrix(_m);
  const base = out.v.length / 8,
    v = raw.v;
  for (let k = 0; k < v.length; k += 8) {
    _v.set(v[k], v[k + 1], v[k + 2]).applyMatrix4(_m);
    out.v.push(_v.x, _v.y, _v.z);
    _v.set(v[k + 3], v[k + 4], v[k + 5])
      .applyMatrix3(_n)
      .normalize();
    out.v.push(_v.x, _v.y, _v.z, v[k + 6], v[k + 7]);
  }
  for (const i of raw.i) out.i.push(i + base);
}

// Builds a piece from its part list into { solid, fx } raw meshes. lib maps piece names to definitions, profs names to profiles.
const cache = new Map();
// Pieces built from the parts of the unit builder's library, by name. Each has the pieces inside it too.
let library = null;
export function setLibrary(pieces) {
  library = pieces;
}
export function buildPiece(name, lib, profs) {
  if (cache.has(name)) return cache.get(name);
  const def = lib[name];
  if (!def) throw new Error(`no piece ${name}`);
  const out = { solid: { v: [], i: [] }, fx: { v: [], i: [] } };
  const own = library?.[name];
  if (own) out.solid = own;
  for (const part of def.parts) {
    if (own && !part.fx) continue;
    const multi = part.rep && typeof part.rep === "object";
    const copies = multi ? part.rep.n : 1;
    for (let c = 0; c < copies; c++) {
      const pos = (part.pos || [0, 0, 0]).map(
          (q, k) => q + (multi ? part.rep.d[k] * c : 0),
        ),
        rot = part.rot || [0, 0, 0];
      if (part.g === "piece") {
        const sub = buildPiece(part.name, lib, profs);
        xform(sub.solid, pos, rot, out.solid);
        xform(sub.fx, pos, rot, out.fx);
        continue;
      }
      const args = { ...part };
      if (typeof args.prof === "string") args.prof = profs[args.prof];
      xform(GEN[part.g](args), pos, rot, part.fx ? out.fx : out.solid);
    }
  }
  out.tris = (out.solid.i.length + out.fx.i.length) / 3;
  let big = 0;
  for (let k = 0; k < out.solid.v.length; k += 8)
    big = Math.max(
      big,
      Math.abs(out.solid.v[k]),
      Math.abs(out.solid.v[k + 1]),
      Math.abs(out.solid.v[k + 2]),
    );
  if (!(big < 700)) console.error("piece too big or NaN", name, big);
  cache.set(name, out);
  return out;
}

// Collects placed pieces into two big meshes.
export class Batch {
  constructor() {
    this.solid = { v: [], i: [] };
    this.fx = { v: [], i: [] };
    this.count = 0;
    this.tris = 0;
    this.byPiece = {};
  }
  add(piece, name, pos, rotY = 0, rot) {
    xform(piece.solid, pos, rot || [0, rotY, 0], this.solid);
    if (piece.fx.i.length) xform(piece.fx, pos, rot || [0, rotY, 0], this.fx);
    this.count++;
    this.tris += piece.tris;
    this.byPiece[name] ??= { n: 0, tris: piece.tris };
    this.byPiece[name].n++;
  }
  geometry(which) {
    const r = this[which],
      g = new THREE.BufferGeometry();
    const ib = new THREE.InterleavedBuffer(new Float32Array(r.v), 8);
    g.setAttribute("position", new THREE.InterleavedBufferAttribute(ib, 3, 0));
    g.setAttribute("normal", new THREE.InterleavedBufferAttribute(ib, 3, 3));
    g.setAttribute("uv", new THREE.InterleavedBufferAttribute(ib, 2, 6));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(r.i), 1));
    return g;
  }
}
