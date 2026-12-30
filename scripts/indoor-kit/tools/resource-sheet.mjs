// Builds the sheet of the metal spots and vents from height, the same way tools/sheet.mjs builds the kit's sheet.
// usage: node tools/resource-sheet.mjs [size=4096]. Writes data/resource-sheet-normal.png, resource-sheet-<style>-color.png,
// resource-sheet-<style>-mat.png and resource-panels.json. The pieces also use plain panels of the kit's sheet.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  blur,
  clamp,
  Field,
  fbm,
  hash2,
  makePlates,
  mix,
  normalMap,
  plateAt,
  sd,
  sstep,
} from "../field.mjs";
import { MAT, STYLES } from "../styles.mjs";
import { writePNG } from "./png.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SZ = Number(process.argv[2] || 4096);
const EL = 1024,
  PPE = SZ / EL;
const F = new Field(SZ, SZ, PPE);
const panels = {};
mkdirSync(join(here, "../data"), { recursive: true });
// new materials, the same in every style so a spot is known at once
const M = { ...MAT, ore: 18, lode: 19, hot: 20, steam: 21 };
const hx = (s) => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const EXT = (dim) => {
  const e = [];
  e[M.ore] = { c: hx("#a9a6cf"), refl: 0.8, gloss: 0.86 };
  e[M.lode] = { c: hx("#b08cff"), refl: 0, gloss: 0.5, glowK: dim ? 0.8 : 1 };
  e[M.hot] = { c: hx("#ff7420"), refl: 0, gloss: 0.5, glowK: dim ? 0.8 : 1 };
  e[M.steam] = { c: hx("#e6ecf0"), refl: 0, gloss: 0.5 };
  return e;
};

let shelfX = 0,
  shelfY = 0,
  shelfH = 0;
const GUT = 2;
function panel(name, w, h, mat, paintFn) {
  if (shelfX + w > EL) {
    shelfX = 0;
    shelfY += shelfH + GUT;
    shelfH = 0;
  }
  const x = shelfX,
    y = shelfY;
  if (y + h > EL) throw new Error(`sheet full at ${name}`);
  shelfX += w + GUT;
  shelfH = Math.max(shelfH, h);
  panels[name] = { x, y, w, h };
  const rect = [x - 1, y - 1, x + w + 1, y + h + 1];
  const local = (f) => (X, Y) => f(X - x, Y - y);
  const c = {
    w,
    h,
    p: (f, o) => F.paint(local(f), rect, o),
    fill: (m, tint = 0) => F.paint(() => -1, rect, { mat: m, tint, bevel: 0 }),
    groove: (x1, y1, x2, y2, wd = 0.5, dp = 0.5) =>
      F.paint(local(sd.capsule(x1, y1, x2, y2, wd)), rect, {
        h: -dp,
        bevel: wd,
      }),
    bolt: (cx, cy, r = 1.1, m) =>
      F.paint(local(sd.circle(cx, cy, r)), rect, {
        h: 0.3,
        bevel: r,
        round: true,
        mat: m,
      }),
    up: (f, h2 = 1, bev = 0.8, m, extra = {}) =>
      F.paint(local(f), rect, { h: h2, bevel: bev, mat: m, ...extra }),
    down: (f, h2 = 1, bev = 0.8, m, extra = {}) =>
      F.paint(local(f), rect, { h: -h2, bevel: bev, mat: m, ...extra }),
    glow: (f, m, g = 1, h2 = 0.3) =>
      F.paint(local(f), rect, {
        h: h2,
        bevel: 0.6,
        round: true,
        mat: m,
        glow: g,
      }),
    each: (fn) => {
      const i0 = Math.max(0, Math.floor(rect[0] * PPE)),
        i1 = Math.min(SZ, Math.ceil(rect[2] * PPE));
      const j0 = Math.max(0, Math.floor(rect[1] * PPE)),
        j1 = Math.min(SZ, Math.ceil(rect[3] * PPE));
      for (let j = j0; j < j1; j++)
        for (let i = i0; i < i1; i++)
          fn((i + 0.5) / PPE - x, (j + 0.5) / PPE - y, j * SZ + i);
    },
  };
  c.fill(mat);
  if (paintFn) paintFn(c);
  return c;
}
const B = sd.box,
  C = sd.circle;
const frame = (c, t = 2, h = 0.8, m) =>
  c.up(
    sd.sub(
      B(c.w / 2, c.h / 2, c.w / 2, c.h / 2),
      B(c.w / 2, c.h / 2, c.w / 2 - t, c.h / 2 - t, 1),
    ),
    h,
    0.8,
    m,
  );
const plating = (c, seed, o = {}) => {
  const t = makePlates(seed, -8, -8, c.w + 8, c.h + 8, {
    maxArea: o.area || 2600,
    minW: o.minW || 10,
    diag: o.diag ?? 0.75,
    snap: 4,
  });
  c.each((x, y, k) => {
    const p = plateAt(t, x, y);
    F.H[k] +=
      p.leaf.step * (o.step ?? 0.5) -
      (1 - clamp(p.d / (o.seam || 0.7))) * (o.depth || 0.55);
    F.T[k] = (p.leaf.tint - 0.5) * (o.tint ?? 0.5);
  });
};
const octPts = (o, hw, cut) => [
  [o - hw + cut, o - hw],
  [o + hw - cut, o - hw],
  [o + hw, o - hw + cut],
  [o + hw, o + hw - cut],
  [o + hw - cut, o + hw],
  [o - hw + cut, o + hw],
  [o - hw, o + hw - cut],
  [o - hw, o - hw + cut],
];
const TAU = 6.2832;

// ================= strips and lamps =================
const strip = (name, h, mat, fn) => panel(name, 128, h, mat, fn);
strip("r-cable", 14, M.black, (c) => {
  for (const y of [2.4, 7, 11.6])
    c.up(B(64, y, 70, 1.8), 1.2, 1.8, undefined, { round: true });
  for (const x of [0, 43, 86, 128]) c.up(B(x, 7, 2, 8), 1.4, 0.6, M.trim);
  c.glow(B(22, 7, 6, 0.7), M.lode, 0.8, 0.1);
  c.glow(B(64, 7, 6, 0.7), M.lode, 0.8, 0.1);
  c.glow(B(106, 7, 6, 0.7), M.lode, 0.8, 0.1);
});
for (const [n, m] of [
  ["lode", M.lode],
  ["hot", M.hot],
]) {
  strip(`r-strip-${n}`, 6, M.recess, (c) => {
    c.glow(B(64, 3, 70, 1.6), m, 1, 0.5);
    for (const x of [0, 64, 128])
      c.up(B(x, 3, 1.5, 3.5), 0.6, 0.5, M.trim, { glow: 0 });
  });
  panel(`r-g-${n}`, 16, 16, m, (c) => c.p(() => -1, { glow: 1 }));
  panel(`r-lens-${n}`, 16, 16, M.trim, (c) => {
    c.down(C(8, 8, 6), 0.6, 0.8, M.recess);
    c.glow(C(8, 8, 4.8), m, 1, 1.4);
  });
}
// the top of a corner clamp: a jaw plate with three pips. n of them are lit, which is how a clamp shows the amount
for (let n = 1; n <= 3; n++)
  panel(`r-clamp-${n}`, 32, 32, M.face, (c) => {
    frame(c, 2.2, 0.6, M.trim);
    c.down(B(16, 20, 10, 5.5, 1.5), 0.9, 0.9, M.recess);
    for (let i = 0; i < 3; i++) {
      if (i < n) c.glow(B(9 + i * 7, 20, 1.5, 2.8, 0.6), M.lode, 0.62, 0.5);
      else c.up(B(9 + i * 7, 20, 1.5, 2.8, 0.6), 0.5, 0.6, M.hull);
    }
    c.up(B(16, 8.5, 9, 2.4, 1), 0.7, 0.8, M.accent);
    c.bolt(5, 5, 1, M.bare);
    c.bolt(27, 5, 1, M.bare);
  });
panel("r-clamp-vent", 32, 32, M.face, (c) => {
  frame(c, 2.2, 0.6, M.trim);
  c.p(B(16, 20, 11, 5.5), { mat: M.hazard });
  for (let x = -4; x < 36; x += 8)
    c.p(
      sd.and(
        B(16, 20, 11, 5.5),
        sd.poly([
          [x, 26],
          [x + 6, 14],
          [x + 10, 14],
          [x + 4, 26],
        ]),
      ),
      { mat: M.black },
    );
  c.glow(B(16, 8.5, 8, 1.6, 0.8), M.hot, 1, 0.6);
});
panel("r-clamp-side", 32, 16, M.face, (c) => {
  frame(c, 1.6, 0.5, M.trim);
  c.down(B(16, 8, 9, 3, 1), 0.8, 0.8, M.recess);
  for (let x = 9; x < 24; x += 3)
    c.up(B(x, 8, 0.8, 2.6, 0.3), 0.9, 0.8, M.hull);
});
// native metal: bright facets with fine glowing seams
panel("r-ore", 64, 64, M.ore, (c) => {
  const t = makePlates(61, -8, -8, 72, 72, {
    maxArea: 620,
    minW: 8,
    diag: 0.85,
    snap: 2,
  });
  c.each((x, y, k) => {
    const p = plateAt(t, x, y);
    F.H[k] +=
      p.leaf.step * 0.9 +
      (p.leaf.tint - 0.5) * 1.2 -
      (1 - clamp(p.d / 0.8)) * 0.7;
    F.T[k] = (p.leaf.tint - 0.5) * 0.9;
    F.G[k] = 0.03;
    if (p.d < 0.4 && p.leaf.tint > 0.72) {
      F.M[k] = M.lode;
      F.G[k] = 0.4;
    }
  });
});
panel("r-collar", 48, 48, M.hull, (c) => {
  c.up(sd.ring(24, 24, 20, 7), 1, 1.2, M.trim);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.39;
    c.bolt(24 + Math.cos(a) * 20, 24 + Math.sin(a) * 20, 1.3, M.bare);
  }
  c.down(C(24, 24, 15), 1.6, 1.4, M.black);
  c.each((x, y, k) => {
    const d = Math.hypot(x - 24, y - 24);
    if (d < 14) {
      F.M[k] = M.lode;
      F.G[k] = 0.55 * (1 - d / 15);
    }
  });
});
panel("r-steam", 32, 128, M.steam, (c) => {
  c.each((x, y, k) => {
    const t = y / 128,
      wd = 6 + 10 * (1 - t);
    F.G[k] =
      clamp(1 - Math.abs(x - 16) / wd) ** 2 *
      t ** 0.9 *
      sstep(0.25, 0.75, fbm(x * 0.14, y * 0.045, 7, 4)) *
      0.3;
  });
});
panel("r-stack", 32, 32, M.face, (c) => {
  for (const y of [5, 16, 27]) c.up(B(16, y, 18, 2, 0.6), 0.8, 0.8, M.trim);
  c.p(B(16, 10.5, 18, 2.4), { mat: M.hazard });
  for (let x = -4; x < 36; x += 8)
    c.p(
      sd.and(
        B(16, 10.5, 18, 2.4),
        sd.poly([
          [x, 13],
          [x + 4, 8],
          [x + 8, 8],
          [x + 4, 13],
        ]),
      ),
      { mat: M.black },
    );
  for (let x = 4; x < 32; x += 6)
    c.down(B(x, 21.5, 1.2, 3, 0.5), 0.8, 0.7, M.black);
});
panel("r-stack-top", 32, 32, M.trim, (c) => {
  c.down(C(16, 16, 11), 2.4, 2, M.black);
  c.each((x, y, k) => {
    const d = Math.hypot(x - 16, y - 16);
    if (d < 10.5) {
      F.M[k] = M.hot;
      F.G[k] = clamp(1.1 - d / 11);
    }
  });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    c.up(
      sd.capsule(16, 16, 16 + Math.cos(a) * 11, 16 + Math.sin(a) * 11, 0.9),
      2,
      0.9,
      M.hull,
      { glow: 0 },
    );
  }
});

// ================= metal: an iris apron over the lode =================
// a: aperture radius, which is how the apron shows the amount. 8 leaves overlap round it and light leaks at their seams.
const APRON = 152,
  AO = 76,
  CUT = 22;
function apronBase(c) {
  const o = AO,
    body = sd.poly(octPts(o, AO, CUT)),
    inner = sd.poly(octPts(o, AO - 3.4, CUT - 1.4));
  c.each((x, y, k) => {
    const dx = Math.abs(x - o),
      dy = Math.abs(y - o),
      s = dx + dy,
      inb = inner(x, y);
    if (inb < 0 && s > 2 * AO - CUT - 15 && s < 2 * AO - CUT - 5) {
      F.M[k] =
        ((x - o) * Math.sign(y - o) * Math.sign(x - o) - dy + 400) % 9 < 4.5
          ? M.black
          : M.hazard;
      F.H[k] += 0.12;
    }
  });
  c.up(sd.sub(body, inner), 0.7, 0.9, M.trim);
  for (const [px, py] of octPts(o, AO - 1.7, CUT - 0.7))
    c.bolt(px, py, 1.1, M.bare);
}
const facets = makePlates(97, -8, -8, 168, 168, {
  maxArea: 110,
  minW: 3.5,
  diag: 0.85,
  snap: 1,
});
// crust: which seams the native metal has crept along, and how far (1 = to the apron's edge)
function iris(c, a, bright, crust) {
  const o = AO,
    N = 8,
    st = TAU / N,
    phi = Math.asin(a / AO) - 0.3927; // seams leave the square 31 from the middle of each side
  const inside = (dx, dy) =>
    Math.max(Math.abs(dx), Math.abs(dy)) < AO - 3.4 &&
    Math.abs(dx) + Math.abs(dy) < 2 * AO - CUT - 15;
  c.each((x, y, k) => {
    const dx = x - o,
      dy = y - o,
      r = Math.hypot(dx, dy);
    if (r <= a || !inside(dx, dy)) return;
    const th = Math.atan2(dy, dx) - Math.acos(a / r) - phi,
      u = (((th / st) % N) + N) % N,
      kI = Math.floor(u),
      f = u - kI;
    const tk = phi + kI * st,
      cs = Math.cos(tk),
      sn = Math.sin(tk);
    const dk = a - (dx * cs + dy * sn),
      t = -dx * sn + dy * cs; // distance past this leaf's seam, and along it
    // each leaf is a shallow ramp that drops at the next seam, so the leaves read as overlapping from the normal map alone
    F.H[k] += 1.7 * (1 - f) * Math.min(1, dk / 0.9) - 0.5;
    F.T[k] =
      (hash2(kI, 3, 5) - 0.5) * 0.7 + 0.5 * (1 - f) + (kI % 2 ? -1.1 : 0.9);
    F.M[k] = kI % 2 ? M.trim : M.hull;
    if (dk < 0.8 && t < 16 + a * 0.5) {
      F.M[k] = M.lode;
      F.G[k] = bright * 0.8 * (1 - t / (16 + a * 0.5)) ** 1.3;
      F.H[k] -= 0.3;
    }
  });
  for (let i = 0; i < N; i++) {
    if (crust[i]) continue;
    const tk = phi + i * st,
      cs = Math.cos(tk),
      sn = Math.sin(tk),
      q = (t, n) => [
        o + a * cs - t * sn + n * cs,
        o + a * sn + t * cs + n * sn,
      ];
    const p1 = q(40, 7),
      p2 = q(52, 7);
    c.down(sd.capsule(...p1, ...p2, 2.2), 0.7, 0.8, M.recess);
    c.glow(sd.capsule(...p1, ...p2, 0.9), M.lode, 0.55 * bright, 0.25);
    c.bolt(...q(33, 6), 1.2, M.bare);
    c.bolt(...q(59, 6), 1.2, M.bare);
  }
  const seen = new Map();
  // native metal grown along some seams, flat but faceted, wider where it leaves the aperture and where it reaches the edge
  c.each((x, y, k) => {
    const dx = x - o,
      dy = y - o,
      r = Math.hypot(dx, dy);
    if (r <= a || !inside(dx, dy)) return;
    // decided once per facet, so the growth is made of whole angular plates and its edge is never a smooth ribbon
    const p = plateAt(facets, x, y),
      id = p.leaf.id;
    let best = seen.get(id);
    if (best === undefined) {
      best = 0;
      for (let i = 0; i < N; i++) {
        if (!crust[i]) continue;
        const tk = phi + i * st,
          cs = Math.cos(tk),
          sn = Math.sin(tk),
          d = Math.abs(a - (dx * cs + dy * sn)),
          t = -dx * sn + dy * cs,
          len = crust[i] * 92;
        if (t < -2 || t > len) continue;
        const nz = fbm(x * 0.06, y * 0.06, 40 + i, 3);
        const wd =
          (2.5 +
            8 * sstep(30, 0, t) +
            7 * sstep(len - 30, len, t) * (crust[i] >= 1 ? 1 : 0.2)) *
          sstep(0.3, 0.6, nz) *
          1.9 *
          Math.min(1, (len - t) / 6);
        best = Math.max(best, wd > 0.5 ? 1 - (d - 3) / wd : 0);
      }
      const ringW = 3 + 12 * fbm(x * 0.09, y * 0.09, 57, 3); // and a ragged collar of it round the aperture
      best = Math.max(best, 1 - (r - a - 9) / ringW - 0.15);
      seen.set(id, best);
    }
    if (best <= 0) return;
    F.M[k] = M.ore;
    F.H[k] =
      0.5 +
      Math.min(1, best * 3) * (0.9 + p.leaf.step * 0.7 + (p.leaf.tint - 0.5)) -
      (1 - clamp(p.d / 0.7)) * 0.6;
    F.T[k] = (p.leaf.tint - 0.5) * 0.9;
    F.G[k] = 0.03;
    if (
      (p.d < 0.5 && p.leaf.tint > 0.4 && best > 0.2) ||
      (p.leaf.tint > 0.8 && best > 0.3)
    ) {
      F.M[k] = M.lode;
      F.G[k] = 0.42 * bright;
    }
  });
  // the throat: the lode itself, a geode of native metal lit from below, under heavy bars in a raised coaming
  c.down(C(o, o, a), 1.8, 1.6, M.black);
  c.each((x, y, k) => {
    const dx = x - o,
      dy = y - o,
      r = Math.hypot(dx, dy);
    if (r >= a - 0.4) return;
    const p = plateAt(facets, x, y),
      core = clamp(1 - r / (a * 0.55));
    F.M[k] = M.ore;
    F.H[k] +=
      p.leaf.step * 0.9 +
      (p.leaf.tint - 0.5) * 1.4 -
      (1 - clamp(p.d / 0.8)) * 0.8;
    F.T[k] = (p.leaf.tint - 0.5) * 1.1;
    F.G[k] = 0.04;
    if (p.d < 0.7 + core * 2.2 || p.leaf.tint > 0.6 - core * 0.5) {
      F.M[k] = M.lode;
      F.G[k] = bright * (0.26 + 0.26 * core);
    }
    const b1 = Math.abs((((dx + dy) / Math.SQRT2 + 700) % 14) - 7);
    if (b1 < 1.4) {
      F.M[k] = M.trim;
      F.G[k] = 0;
      F.H[k] = 0.2 * clamp((1.5 - b1) / 0.6) - 0.1;
      F.T[k] = 0;
    }
  });
  c.up(sd.ring(o, o, a + 2.2, 4.4), 1.1, 1.3, M.trim);
  for (let i = 0; i < N; i++) {
    const tk = phi + i * st + st / 2;
    c.up(
      sd.capsule(
        o + Math.cos(tk) * (a + 1),
        o + Math.sin(tk) * (a + 1),
        o + Math.cos(tk) * (a + 7),
        o + Math.sin(tk) * (a + 7),
        2,
      ),
      0.8,
      1,
      M.accent,
    );
    c.bolt(o + Math.cos(tk) * (a + 5), o + Math.sin(tk) * (a + 5), 1, M.bare);
  }
}
// seams by where they leave the apron: 0 south right, 1 south left, 2 west lower, 3 west upper, 4 north left, 5 north right, 6 east upper, 7 east lower
const CRUST = {
  1: [0, 0, 0, 0.45, 1, 0, 0, 0],
  2: [0, 0, 0, 1, 1, 0.5, 1, 0],
  3: [0, 0, 1, 1, 1, 1, 1, 0.4],
};
for (const [n, a, br] of [
  [1, 13, 0.7],
  [2, 21, 0.9],
  [3, 30, 1],
])
  panel(`r-apron-${n}`, APRON, APRON, M.floorD, (c) => {
    iris(c, a, br, CRUST[n]);
    apronBase(c);
  });

// the vent: a louvred diamond over the heat, hazard band, finned sinks. No iris, no violet.
panel("r-apron-vent", APRON, APRON, M.floorD, (c) => {
  const o = AO;
  plating(c, 19, { area: 1500, minW: 12, depth: 0.5, step: 0.35, tint: 0.4 });
  c.each((x, y, k) => {
    const r = Math.hypot(x - o, y - o);
    F.T[k] -= 0.5 * sstep(70, 34, r);
  });
  const dia = (hw) => (x, y) =>
    (Math.abs(x - o) + Math.abs(y - o) - hw) / Math.SQRT2;
  // hazard band
  c.each((x, y, k) => {
    const d = dia(64)(x, y);
    if (d < 0 && d > -6) {
      F.M[k] = (x + 400) % 9 < 4.5 ? M.black : M.hazard;
      F.H[k] += 0.12;
    }
  });
  c.down(dia(50), 2.2, 1.8, M.black);
  c.each((x, y, k) => {
    const dx = x - o,
      dy = y - o,
      d = dia(48)(x, y);
    if (d >= 0) return;
    const n = fbm(x * 0.1, y * 0.1, 51, 3);
    F.M[k] = M.hot;
    F.G[k] = clamp(mix(0.45, 1.0, clamp(-d / 30)) + (n - 0.5) * 0.5);
    const b1 = Math.abs(((dy + 700) % 6.5) - 3.25),
      b2 = Math.abs(dx) < 2 ? 0 : 9;
    if (b1 < 1.9 || b2 < 2) {
      F.M[k] = M.hull;
      F.G[k] = 0;
      F.H[k] +=
        1.8 * clamp((1.9 - Math.min(b1, b2)) / 0.5) +
        (b1 < 1.9 ? (((dy + 700) % 6.5) - 3.25) * 0.25 : 0);
    }
  });
  c.up(sd.sub(dia(54), dia(48)), 1.2, 1.3, M.trim);
  for (const [sx, sy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ])
    c.bolt(o + sx * 51, o + sy * 51, 1.6, M.bare);
  // finned sinks in the four corners
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    const cx = o + sx * 50,
      cy = o + sy * 50;
    c.down(B(cx, cy, 14, 14, 2), 0.9, 1, M.recess);
    for (let i = -11; i <= 11; i += 3.6)
      c.up(
        sd.capsule(
          cx + i - 9 * sx * sy,
          cy - 9,
          cx + i + 9 * sx * sy,
          cy + 9,
          0.8,
        ),
        1.2,
        0.9,
        M.accent,
      );
  }
  apronBase(c);
});

// ================= derive, as the kit sheet does =================
const usedH = shelfY + shelfH;
console.log(
  "painted",
  Object.keys(panels).length,
  "panels, used height",
  usedH,
  "of",
  EL,
);
const N = SZ * SZ,
  H = F.H,
  JMAX = Math.min(SZ, Math.ceil((usedH + 2) * PPE));
const b1 = blur(H, SZ, SZ, Math.round(1.2 * PPE)),
  b2 = blur(H, SZ, SZ, Math.round(5 * PPE));
const normal = new Uint8Array(N * 3);
normalMap(H, SZ, SZ, PPE, normal, 3, 1);
writePNG(join(here, "../data/resource-sheet-normal.png"), SZ, SZ, normal, 3);
for (const [sname, S] of Object.entries(STYLES)) {
  const col = new Uint8Array(N * 3),
    mat = new Uint8Array(N * 3);
  const P = S.mats.slice(),
    ext = EXT(sname === "dim");
  for (const k of Object.keys(ext)) P[k] = ext[k];
  for (let j = 0; j < JMAX; j++)
    for (let i = 0; i < SZ; i++) {
      const k = j * SZ + i,
        m = P[F.M[k]] || P[0],
        x = i / PPE,
        y = j / PPE;
      const cav =
        clamp((b1[k] - H[k]) * 1.6, -1, 1) * 0.6 +
        clamp((b2[k] - H[k]) * 0.7, -1, 1) * 0.4;
      const ao = 1 - clamp(cav, 0, 1) * 0.42;
      const edge = clamp(-cav * 2.2);
      const n1 = fbm(x * 0.09, y * 0.09, 3, 3),
        n2 = fbm(x * 0.9, y * 0.9, 9, 2);
      let r = m.c[0],
        g = m.c[1],
        b = m.c[2],
        refl = m.refl,
        gloss = m.gloss;
      const glow = F.G[k];
      if (glow < 0.5) {
        const tint = 1 + F.T[k] * 0.22 + (n1 - 0.5) * 0.1;
        r *= tint;
        g *= tint;
        b *= tint;
        if (m.paint && S.wear > 0) {
          const wv =
            clamp(
              (edge * 1.5 +
                sstep(0.62, 0.8, n2) * 0.5 * sstep(0.5, 0.7, n1) -
                0.42) *
                3,
            ) * S.wear;
          const bm = P[M.bare];
          r = mix(r, bm.c[0], wv);
          g = mix(g, bm.c[1], wv);
          b = mix(b, bm.c[2], wv);
          refl = mix(refl, bm.refl, wv);
          gloss = mix(gloss, bm.gloss, wv);
        }
        const hl = 1 + edge * S.edgeLight;
        r *= ao * hl;
        g *= ao * hl;
        b *= ao * hl;
        if (S.grime > 0 && F.M[k] < 18) {
          const gv =
            clamp(
              clamp(cav, 0, 1) * 1.2 +
                sstep(0.5, 0.75, fbm(x * 0.05, y * 0.05, 31, 4)) * 0.6,
            ) * S.grime;
          r = mix(r, S.grimeC[0], gv);
          g = mix(g, S.grimeC[1], gv);
          b = mix(b, S.grimeC[2], gv);
          gloss *= 1 - gv * 0.6;
        }
        gloss = clamp(gloss + (n2 - 0.5) * 0.12 * (m.paint ? 1 : 0.5));
      }
      col[k * 3] = clamp(r, 0, 255);
      col[k * 3 + 1] = clamp(g, 0, 255);
      col[k * 3 + 2] = clamp(b, 0, 255);
      mat[k * 3] = clamp(glow * (m.glowK ?? 1), 0, 1) * 255;
      mat[k * 3 + 1] = clamp(refl) * 255;
      mat[k * 3 + 2] = clamp(gloss) * 255;
    }
  writePNG(
    join(here, `../data/resource-sheet-${sname}-color.png`),
    SZ,
    SZ,
    col,
    3,
  );
  writePNG(
    join(here, `../data/resource-sheet-${sname}-mat.png`),
    SZ,
    SZ,
    mat,
    3,
  );
  console.log("wrote", sname);
}
writeFileSync(
  join(here, "../data/resource-panels.json"),
  JSON.stringify({ elmos: EL, size: SZ, panels }, null, 0),
);
