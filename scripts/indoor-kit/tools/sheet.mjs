// Builds the interior parts sheet from height. usage: node tools/sheet.mjs [size=4096]
// Writes data/sheet-normal.png, sheet-height.png, sheet-<style>-color.png, sheet-<style>-mat.png and panels.json.
// Every panel is authored as height in elmos plus a material id and a glow amount. Nothing is drawn as a line of colour.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  blur,
  clamp,
  Field,
  fbm,
  hash2,
  hexCell,
  makePlates,
  mix,
  normalMap,
  plateAt,
  rng,
  sd,
  sstep,
} from "../field.mjs";
import { MAT, STYLES } from "../styles.mjs";
import { writePNG } from "./png.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SZ = Number(process.argv[2] || 4096);
const EL = 1024; // elmos across the sheet
const PPE = SZ / EL;
const F = new Field(SZ, SZ, PPE);
const panels = {};
mkdirSync(join(here, "../data"), { recursive: true });
const M = MAT;

// ---- shelf packer ----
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
  const rect = [x - 1, y - 1, x + w + 1, y + h + 1]; // one elmo of bleed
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
// frame: a raised border of width t round the panel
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
const boltsRect = (c, x0, y0, x1, y1, n, m) => {
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    c.bolt(mix(x0, x1, t), mix(y0, y1, t), 1, m);
  }
};

// ================= WALL =================
// run: the wall's plinth and rim, unwrapped. v 0..20 plinth, 20..96 cornice and rim top. Tiles along u every 128.
panel("run", 128, 96, M.face, (c) => {
  c.p(B(64, 10, 70, 10), { mat: M.hull });
  for (const x of [0, 32, 64, 96, 128]) c.groove(x, 1, x, 19, 0.5, 0.5);
  c.up(B(64, 4, 70, 2.2), 0.6, 0.8, M.trim);
  for (let x = 8; x < 128; x += 16) c.bolt(x, 14, 0.9);
  // cornice 20..44
  c.p(B(64, 32, 70, 12), { mat: M.trim });
  c.groove(-2, 27, 130, 27, 0.6, 0.6);
  c.groove(-2, 38, 130, 38, 0.6, 0.6);
  for (const x of [0, 48, 80, 128]) c.groove(x, 21, x, 43, 0.5, 0.5);
  // rim top 44..96: outer roll, channel, inner ridge
  c.p(B(64, 52, 70, 8), { mat: M.trim });
  c.p(B(64, 70, 70, 10), { mat: M.recess });
  c.p(B(64, 88, 70, 8), { mat: M.trim });
  for (const x of [0, 24, 64, 104, 128]) {
    c.groove(x, 45, x, 59, 0.5, 0.5);
    c.groove(x + 12, 81, x + 12, 95, 0.5, 0.5);
  }
  c.up(B(64, 70, 70, 2.2), 0.8, 1, M.accent);
  for (let x = 16; x < 128; x += 32) {
    c.up(B(x, 70, 3, 5, 1), 1, 1, M.trim);
    c.bolt(x, 70, 1);
  }
  for (let x = 6; x < 128; x += 12) c.bolt(x, 91, 0.8);
});
// kerb: the deck edge base, v 0..24 outer face, 24..56 top. Tiles every 128.
panel("kerb", 128, 56, M.hull, (c) => {
  for (const x of [0, 40, 64, 104, 128]) c.groove(x, 0, x, 56, 0.5, 0.5);
  c.p(B(64, 26, 70, 2.5), { mat: M.trim });
  c.p(B(64, 53, 70, 3.5), { mat: M.trim });
  c.up(B(64, 40, 70, 7), 0.6, 1.2);
  for (let x = 8; x < 128; x += 16) c.bolt(x, 49, 0.9, M.trim);
  c.p(B(64, 12, 70, 3), { mat: M.recess, h: -0.8, bevel: 1 });
  c.up(B(20, 40, 9, 4, 1), 0.6, 0.8, M.accent);
  c.up(B(88, 40, 14, 4, 1), 0.6, 0.8, M.face);
});
const bay = (name, w, fn) =>
  panel(name, w, 32, M.face, (c) => {
    c.down(B(w / 2, 16, w / 2 - 3, 13, 2), 1.2, 1.2);
    fn(c);
  });
bay("bay-plain-a", 64, (c) => {
  c.groove(22, 4, 22, 28);
  c.groove(22, 16, 60, 16);
  c.up(B(12, 16, 6, 9, 1.5), 0.8, 0.8, M.accent);
  boltsRect(c, 8, 9, 16, 9, 2);
  boltsRect(c, 8, 23, 16, 23, 2);
  c.down(B(42, 9, 12, 3, 1), 0.8, 0.8, M.recess);
});
bay("bay-plain-b", 64, (c) => {
  plating(c, 11, { area: 500, minW: 6, depth: 0.5, step: 0.3, tint: 0.25 });
  c.up(B(50, 24, 7, 3, 1), 0.8, 0.8, M.trim);
});
bay("bay-vent", 64, (c) => {
  c.down(B(32, 16, 24, 10, 2), 1.5, 1.2, M.recess);
  for (let y = 9; y < 25; y += 3.4)
    c.up(B(32, y, 22, 1, 0.4), 1.6, 1.4, M.hull);
  boltsRect(c, 5, 5, 59, 5, 2);
  boltsRect(c, 5, 27, 59, 27, 2);
});
bay("bay-screen", 64, (c) => {
  c.down(B(32, 14, 24, 9, 1.5), 1, 1, M.black);
  c.p(B(32, 14, 22, 7.5, 1), { mat: M.glass, glow: 0.35 });
  for (let i = 0; i < 9; i++)
    c.glow(
      B(13 + i * 4.6, 18 - hash2(i, 3) * 6, 1.4, 2 + hash2(i, 3) * 6 * 0.5),
      M.energy,
      0.9,
      0.1,
    );
  c.glow(B(32, 8.6, 20, 0.6), M.light, 0.8, 0.1);
  for (let i = 0; i < 6; i++)
    c.up(
      B(12 + i * 8, 27, 2.6, 1.4, 0.5),
      0.6,
      0.6,
      i === 2 ? M.warn : M.trim,
      i === 2 ? { glow: 0.8 } : {},
    );
});
bay("bay-light", 64, (c) => {
  c.down(B(32, 16, 20, 5, 2), 1, 1, M.recess);
  c.glow(B(32, 16, 18, 3, 2), M.light, 1, 0.8);
  c.up(B(8, 16, 2.5, 9, 1), 0.8, 0.8, M.trim);
  c.up(B(56, 16, 2.5, 9, 1), 0.8, 0.8, M.trim);
});
bay("bay-conduit", 64, (c) => {
  for (const y of [8, 16, 24]) c.down(B(32, y, 30, 2.6, 1), 0.8, 0.8, M.recess);
  for (const x of [14, 50]) c.up(B(x, 16, 2.5, 13, 1), 1, 0.8, M.trim);
});
bay("bay-locker", 64, (c) => {
  for (let i = 0; i < 4; i++) {
    const x = 11 + i * 14;
    c.up(B(x, 16, 6, 11, 1), 0.9, 0.8, M.accent);
    c.down(B(x, 9, 4, 1, 0.5), 0.5, 0.5, M.recess);
    c.down(B(x, 12, 4, 1, 0.5), 0.5, 0.5, M.recess);
    c.up(B(x + 3.5, 18, 0.8, 2.5, 0.4), 0.5, 0.5, M.bare);
  }
});
bay("bay-wide-plain", 96, (c) => {
  plating(c, 23, { area: 900, minW: 8, depth: 0.5, step: 0.3, tint: 0.25 });
  c.up(B(18, 16, 8, 9, 1.5), 0.8, 0.8, M.accent);
  c.down(B(70, 22, 16, 3, 1), 0.8, 0.8, M.recess);
});
bay("bay-wide-light", 96, (c) => {
  c.down(B(48, 16, 34, 5, 2), 1, 1, M.recess);
  c.glow(B(48, 16, 32, 3, 2), M.light, 1, 0.8);
  for (const x of [8, 88]) c.up(B(x, 16, 2.5, 9, 1), 0.8, 0.8, M.trim);
});
panel("pilaster", 16, 32, M.trim, (c) => {
  frame(c, 1.5, 0.5);
  c.down(B(8, 16, 2, 9, 1), 0.8, 0.8, M.recess);
  c.glow(B(8, 16, 0.9, 7), M.energy, 0.55, 0.2);
});
panel("buttress", 32, 64, M.face, (c) => {
  frame(c, 2, 0.6, M.trim);
  c.up(B(16, 44, 9, 14, 2), 1, 1, M.accent);
  c.down(B(16, 14, 9, 6, 1.5), 1, 1, M.recess);
  for (let y = 10; y < 19; y += 3) c.up(B(16, y, 8, 0.8, 0.3), 1, 1, M.hull);
  boltsRect(c, 9, 33, 23, 33, 2);
  boltsRect(c, 9, 56, 23, 56, 2);
});
panel("cap", 32, 32, M.trim, (c) => {
  frame(c, 2, 0.5);
  c.down(B(16, 16, 8, 8, 2), 0.8, 1, M.recess);
  c.up(C(16, 16, 4.5), 1, 1.5, M.accent, { round: true });
});

// ================= TRIM STRIPS (tile every 128 along u) =================
const strip = (name, h, mat, fn) => panel(name, 128, h, mat, fn);
strip("trim", 8, M.trim, (c) => {
  for (const x of [0, 40, 88, 128]) c.groove(x, 0, x, 8, 0.4, 0.4);
  c.groove(-2, 6.4, 130, 6.4, 0.4, 0.3);
});
strip("trim-dark", 8, M.hull, (c) => {
  for (const x of [0, 56, 128]) c.groove(x, 0, x, 8, 0.4, 0.4);
  for (let x = 8; x < 128; x += 16) c.bolt(x, 4, 0.8);
});
strip("trim-face", 8, M.face, (c) => {
  for (const x of [0, 64, 128]) c.groove(x, 0, x, 8, 0.4, 0.4);
});
strip("trim-accent", 8, M.accent, (c) => {
  for (const x of [0, 32, 96, 128]) c.groove(x, 0, x, 8, 0.4, 0.4);
});
strip("pipe", 12, M.accent, (c) => {
  for (const x of [0, 64, 128]) {
    c.up(B(x, 6, 2.5, 7), 0.8, 0.8, M.trim);
  }
  for (const x of [30, 98]) c.groove(x, 0, x, 12, 0.4, 0.4);
});
strip("cable", 12, M.black, (c) => {
  for (const y of [2, 6, 10])
    c.up(B(64, y, 70, 1.6), 1.2, 1.6, undefined, { round: true });
  for (const x of [0, 43, 86, 128]) c.up(B(x, 6, 1.8, 7), 1.4, 0.6, M.trim);
});
strip("hazard", 8, M.hazard, (c) => {
  for (let x = -8; x < 136; x += 16)
    c.p(
      sd.poly([
        [x, 8],
        [x + 8, 0],
        [x + 16, 0],
        [x + 8, 8],
      ]),
      { mat: M.black },
    );
});
strip("rail", 8, M.trim, (c) => {
  c.down(B(64, 4, 70, 1.4), 0.8, 0.8, M.recess);
  for (let x = 8; x < 128; x += 16) c.bolt(x, 1.4, 0.7);
});
strip("grille-strip", 12, M.recess, (c) => {
  for (let x = 2; x < 128; x += 4) c.up(B(x, 6, 1, 5, 0.3), 1.2, 1, M.hull);
});
for (const [n, m] of [
  ["light", M.light],
  ["energy", M.energy],
  ["warn", M.warn],
  ["red", M.red],
  ["green", M.green],
]) {
  strip(`strip-${n}`, 6, M.recess, (c) => {
    c.glow(B(64, 3, 70, 1.6), m, 1, 0.5);
    for (const x of [0, 64, 128])
      c.up(B(x, 3, 1.5, 3.5), 0.6, 0.5, M.trim, { glow: 0 });
  });
}

// ================= HULL AND ARMOUR =================
panel("hull", 384, 256, M.hull, (c) => {
  plating(c, 5, {
    area: 5200,
    minW: 18,
    depth: 0.7,
    step: 0.8,
    tint: 0.6,
    seam: 0.9,
  });
  const r = rng(77);
  for (let i = 0; i < 22; i++) {
    const x = 24 + r() * 336,
      y = 24 + r() * 208,
      k = r();
    if (k < 0.35) {
      c.down(B(x, y, 7 + r() * 6, 4 + r() * 3, 1), 0.9, 0.9, M.recess);
      for (let s = -4; s <= 4; s += 2.6)
        c.up(B(x, y + s * 0.6, 6, 0.5, 0.2), 0.8, 0.6, M.hull);
    } else if (k < 0.7) {
      c.up(B(x, y, 6 + r() * 5, 6 + r() * 5, 1.5), 0.7, 0.8);
      c.bolt(x - 4, y - 4, 0.8);
      c.bolt(x + 4, y + 4, 0.8);
    } else {
      c.up(sd.ring(x, y, 6, 1.6), 0.6, 0.6, M.trim);
      c.down(C(x, y, 4.4), 0.6, 1, M.recess);
    }
  }
});
panel("armour", 128, 64, M.face, (c) => {
  for (const y of [0, 22, 44, 64]) c.groove(-2, y, 130, y, 0.9, 0.9);
  for (const [x, y] of [
    [34, 11],
    [90, 11],
    [14, 33],
    [62, 33],
    [110, 33],
    [40, 54],
    [96, 54],
  ])
    c.groove(x, y - 11, x, y + 11, 0.6, 0.6);
  for (let x = 6; x < 128; x += 14)
    for (const y of [3.5, 25.5, 47.5]) c.bolt(x, y, 1.1);
  c.up(B(64, 33, 18, 6, 1), 0.8, 0.8, M.accent);
});
panel("fin", 128, 64, M.trim, (c) => {
  for (let i = 0; i < 6; i++)
    c.groove(8 + i * 22, 4, 20 + i * 22, 60, 0.6, 0.6);
  c.down(B(64, 54, 58, 3, 1.5), 0.8, 1, M.recess);
  c.glow(B(64, 54, 56, 1.2), M.energy, 1, 0.4);
  c.up(B(64, 8, 60, 3, 1.5), 0.8, 1, M.accent);
});

// ================= PLAIN CUSHIONS =================
for (const [n, m] of [
  ["hull", M.hull],
  ["face", M.face],
  ["trim", M.trim],
  ["accent", M.accent],
  ["recess", M.recess],
  ["black", M.black],
  ["floor-light", M.floorL],
  ["floor-dark", M.floorD],
  ["inlay", M.inlay],
  ["bare", M.bare],
  ["white", M.white],
  ["hazard", M.hazard],
  ["glass", M.glass],
]) {
  panel(
    `c-${n}`,
    32,
    32,
    m,
    n === "glass" ? (c) => c.p(() => -1, { glow: 0.3 }) : null,
  );
}
for (const [n, m] of [
  ["light", M.light],
  ["energy", M.energy],
  ["warn", M.warn],
  ["red", M.red],
  ["green", M.green],
]) {
  panel(`g-${n}`, 16, 16, m, (c) => c.p(() => -1, { glow: 1 }));
  panel(`lens-${n}`, 16, 16, M.trim, (c) => {
    c.down(C(8, 8, 6), 0.6, 0.8, M.recess);
    c.glow(C(8, 8, 4.8), m, 1, 1.4);
  });
}

// ================= FLOOR PLATES (tile every 128) =================
panel("hex", 128, 128, M.floorD, (c) => {
  // 4 cells across: pointy-top lattice with r = 16 repeats every 32 in x and 55.4 in y. Two rows per 55.4, so scale y to fit 128.
  c.each((x, y, k) => {
    const hc = hexCell(x, (y * 110.85) / 128, 16);
    F.H[k] += clamp(hc.d / 1.4) * 0.9 - 0.9;
    F.T[k] =
      (hash2(((hc.i % 4) + 4) % 4, ((hc.j % 4) + 4) % 4, 5) - 0.5) * 0.35;
    if (hc.d > 5 && hc.d < 6.2) F.H[k] -= 0.25;
  });
});
panel("cobble", 128, 128, M.floorD, (c) => {
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 8; i++) {
      const a = (i + j) % 2 ? 0.6 : -0.6;
      c.up(
        sd.capsule(
          8 + i * 16 - a * 4,
          8 + j * 16 - 4 * (a > 0 ? 1 : -1) * 0.8,
          8 + i * 16 + a * 4,
          8 + j * 16 + 4 * (a > 0 ? 1 : -1) * 0.8,
          1.6,
        ),
        0.7,
        1.4,
        undefined,
        { round: true },
      );
    }
});
panel("grille", 128, 128, M.recess, (c) => {
  frame(c, 3, 1.2, M.hull);
  for (let j = 0; j < 5; j++)
    for (let i = 0; i < 12; i++)
      c.down(B(11.5 + i * 9.5, 17 + j * 23.5, 3, 9, 1.5), 1.6, 1.2, M.black);
  c.each((_x, _y, k) => {
    if (F.M[k] === M.recess) F.M[k] = M.hull;
  });
});
panel("grating", 128, 128, M.black, (c) => {
  c.each((x, y, k) => {
    const a = Math.abs((((x + y) / Math.SQRT2) % 8) - 4),
      b = Math.abs((((x - y + 512) / Math.SQRT2) % 8) - 4);
    const d = Math.min(a, b);
    if (d < 1.2) {
      F.H[k] += 1.2 * clamp((1.2 - d) / 0.8);
      F.M[k] = M.hull;
    }
  });
  frame(c, 3, 1.4, M.trim);
});
panel("slab", 128, 128, M.floorL, (c) => {
  plating(c, 31, {
    area: 4200,
    minW: 20,
    depth: 0.45,
    step: 0.15,
    tint: 0.3,
    seam: 0.8,
  });
});

// ================= MEDALLIONS AND SET PIECES =================
panel("med-a", 192, 192, M.floorL, (c) => {
  const o = 96;
  c.up(sd.ring(o, o, 90, 8), 1, 1.2, M.trim);
  c.down(sd.ring(o, o, 76, 14), 0.8, 1, M.inlay);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 6.2832;
    c.up(
      sd.capsule(
        o + Math.cos(a) * 70,
        o + Math.sin(a) * 70,
        o + Math.cos(a) * 82,
        o + Math.sin(a) * 82,
        1.6,
      ),
      1,
      1,
      M.trim,
    );
  }
  c.up(sd.ring(o, o, 64, 4), 0.8, 1, M.trim);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.2832 + 0.3927,
      a2 = a + 0.3;
    c.down(
      sd.poly([
        [o + Math.cos(a - 0.3) * 58, o + Math.sin(a - 0.3) * 58],
        [o + Math.cos(a2) * 58, o + Math.sin(a2) * 58],
        [o + Math.cos(a) * 26, o + Math.sin(a) * 26],
      ]),
      0.9,
      1,
      M.inlay,
    );
  }
  c.glow(sd.ring(o, o, 69, 1.4), M.energy, 1, 0.3);
  c.up(sd.ngon(o, o, 22, 8, 0.3927), 1.4, 1.6, M.trim);
  c.down(sd.ngon(o, o, 15, 8, 0.3927), 1, 1.2, M.inlay);
  c.glow(sd.ring(o, o, 8, 2), M.energy, 1, 0.4);
});
panel("med-b", 192, 192, M.floorL, (c) => {
  const o = 96;
  c.up(
    sd.sub(sd.ngon(o, o, 86, 8, 0.3927), sd.ngon(o, o, 78, 8, 0.3927)),
    1,
    1.2,
    M.trim,
  );
  c.down(sd.ngon(o, o, 76, 8, 0.3927), 0.8, 1.2, M.inlay);
  // our own glyph: a split arrowhead with two wings
  c.up(
    sd.poly([
      [o, o - 66],
      [o + 22, o - 8],
      [o + 6, o - 8],
      [o + 6, o + 40],
      [o - 6, o + 40],
      [o - 6, o - 8],
      [o - 22, o - 8],
    ]),
    1.4,
    1.4,
    M.trim,
  );
  for (const s of [-1, 1]) {
    c.up(
      sd.poly([
        [o + s * 30, o - 18],
        [o + s * 64, o + 14],
        [o + s * 64, o + 30],
        [o + s * 30, o + 4],
      ]),
      1.2,
      1.2,
      M.trim,
    );
    c.up(
      sd.poly([
        [o + s * 16, o + 20],
        [o + s * 54, o + 46],
        [o + s * 40, o + 58],
        [o + s * 16, o + 40],
      ]),
      1.2,
      1.2,
      M.accent,
    );
    c.glow(
      sd.capsule(o + s * 36, o - 6, o + s * 58, o + 16, 1),
      M.energy,
      1,
      0.3,
    );
  }
  c.glow(sd.capsule(o, o - 50, o, o + 34, 1.2), M.energy, 1, 0.3);
});
panel("ring-set", 256, 256, M.floorD, (c) => {
  // the round set piece: concentric rings, a light ring and radial wedge plates
  const o = 128;
  c.up(sd.ring(o, o, 122, 10), 1.2, 1.4, M.trim);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 6.2832;
    c.groove(
      o + Math.cos(a) * 118,
      o + Math.sin(a) * 118,
      o + Math.cos(a) * 126,
      o + Math.sin(a) * 126,
      0.5,
      0.5,
    );
  }
  c.p(sd.ring(o, o, 104, 24), { mat: M.floorL });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 6.2832 + 0.13;
    c.groove(
      o + Math.cos(a) * 93,
      o + Math.sin(a) * 93,
      o + Math.cos(a) * 115,
      o + Math.sin(a) * 115,
      0.7,
      0.7,
    );
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 6.2832 + 0.39;
    c.down(sd.arc(o, o, 104, 7, a - 0.09, a + 0.09), 0.8, 1, M.recess);
    c.glow(sd.arc(o, o, 104, 3, a - 0.06, a + 0.06), M.energy, 0.9, 0.3);
  }
  c.up(sd.ring(o, o, 88, 5), 1, 1, M.trim);
  c.down(sd.ring(o, o, 79, 7), 1, 1.2, M.recess);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * 6.2832 + 0.2;
    c.glow(sd.arc(o, o, 79, 3.2, a, a + 1.17), M.energy, 1, 0.5);
  }
  c.up(sd.ring(o, o, 70, 6), 1.2, 1.2, M.trim);
  c.p(C(o, o, 66), { mat: M.hull });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * 6.2832 + 0.2 + 1.37;
    c.up(
      sd.capsule(
        o + Math.cos(a) * 60,
        o + Math.sin(a) * 60,
        o + Math.cos(a) * 72,
        o + Math.sin(a) * 72,
        4,
      ),
      1.4,
      1.2,
      M.accent,
    );
  }
  for (const dx of [-30, -10, 10, 30])
    c.down(
      sd.capsule(
        o + dx - 14,
        o + 26 - Math.abs(dx) * 0.3,
        o + dx + 14,
        o - 26 + Math.abs(dx) * 0.3,
        2.4,
      ),
      1.2,
      1.4,
      M.recess,
    );
  c.groove(o - 46, o + 46, o + 46, o - 46, 0.7, 0.8);
});
panel("emblem", 96, 96, M.floorD, (c) => {
  // unit insignia as paint: a ring, three chevrons and a bar
  const o = 48;
  c.p(sd.ring(o, o, 42, 5), { mat: M.white });
  for (let i = 0; i < 3; i++) {
    const y = 26 + i * 13;
    c.p(
      sd.poly([
        [o - 26, y + 10],
        [o, y - 6],
        [o + 26, y + 10],
        [o + 26, y + 17],
        [o, y + 1],
        [o - 26, y + 17],
      ]),
      { mat: i === 0 ? M.hazard : M.white },
    );
  }
  c.p(B(o, 74, 20, 3), { mat: M.white });
});
panel("pad", 96, 96, M.floorD, (c) => {
  const o = 48;
  c.up(sd.ring(o, o, 44, 6), 1.2, 1.2, M.trim);
  c.down(sd.ring(o, o, 36, 4), 0.8, 1, M.recess);
  c.glow(sd.ring(o, o, 36, 1.6), M.energy, 1, 0.4);
  c.up(C(o, o, 30), 0.8, 1.4, M.hull);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * 6.2832;
    c.groove(
      o + Math.cos(a) * 10,
      o + Math.sin(a) * 10,
      o + Math.cos(a) * 29,
      o + Math.sin(a) * 29,
      0.6,
      0.6,
    );
  }
  c.up(C(o, o, 9), 0.8, 1.2, M.trim);
  c.glow(C(o, o, 4), M.energy, 1, 0.6);
});
panel("hatch", 96, 96, M.hull, (c) => {
  c.p(sd.sub(B(48, 48, 48, 48), B(48, 48, 40, 40, 2)), { mat: M.hazard });
  for (let i = -12; i < 12; i++) {
    const x = i * 16;
    c.p(
      sd.and(
        sd.sub(B(48, 48, 48, 48), B(48, 48, 40, 40, 2)),
        sd.poly([
          [x, 96],
          [x + 96, 0],
          [x + 104, 0],
          [x + 8, 96],
        ]),
      ),
      { mat: M.black },
    );
  }
  c.down(B(48, 48, 39, 39, 2), 1.4, 1.4);
  c.groove(48, 10, 48, 86, 0.9, 1);
  for (const s of [-1, 1]) {
    c.up(B(48 + s * 20, 48, 12, 30, 2), 0.8, 1);
    for (let y = 24; y < 76; y += 8)
      c.groove(48 + s * 12, y, 48 + s * 28, y, 0.5, 0.4);
    c.down(B(48 + s * 6, 48, 2, 6, 1), 0.8, 0.8, M.recess);
  }
  for (const [x, y] of [
    [13, 13],
    [83, 13],
    [13, 83],
    [83, 83],
  ])
    c.bolt(x, y, 1.6, M.trim);
});
panel("hatch-s", 48, 48, M.hull, (c) => {
  c.up(B(24, 24, 20, 20, 3), 1, 1, M.face);
  c.down(B(24, 24, 15, 15, 2), 0.8, 1);
  c.up(sd.ring(24, 24, 7, 2.4), 0.8, 0.8, M.trim);
  for (const [x, y] of [
    [8, 8],
    [40, 8],
    [8, 40],
    [40, 40],
  ])
    c.bolt(x, y, 1.2, M.trim);
});
panel("fan", 64, 64, M.hull, (c) => {
  c.up(sd.ring(32, 32, 28, 6), 1.2, 1.2, M.trim);
  c.down(C(32, 32, 25), 2.5, 2, M.black);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.2832;
    c.up(
      sd.capsule(
        32 + Math.cos(a) * 5,
        32 + Math.sin(a) * 5,
        32 + Math.cos(a + 0.5) * 22,
        32 + Math.sin(a + 0.5) * 22,
        2.6,
      ),
      1.6,
      2.4,
      M.recess,
    );
  }
  c.up(C(32, 32, 6), 2.4, 2, M.trim, { round: true });
});

// ================= DOORS =================
panel("door-blast", 128, 64, M.face, (c) => {
  frame(c, 3, 1, M.trim);
  for (let i = 0; i < 4; i++)
    c.up(
      sd.poly([
        [8 + i * 30, 10],
        [30 + i * 30, 10],
        [34 + i * 30, 32],
        [30 + i * 30, 54],
        [8 + i * 30, 54],
        [12 + i * 30, 32],
      ]),
      1.2,
      1.2,
      i % 2 ? M.face : M.accent,
    );
  c.p(B(64, 60, 60, 2.2), { mat: M.hazard });
  for (let x = 4; x < 124; x += 10)
    c.p(
      sd.and(
        B(64, 60, 60, 2.2),
        sd.poly([
          [x, 64],
          [x + 5, 56],
          [x + 10, 56],
          [x + 5, 64],
        ]),
      ),
      { mat: M.black },
    );
  for (let x = 12; x < 128; x += 20) c.bolt(x, 5.5, 1.2, M.bare);
});
panel("door-light", 96, 48, M.trim, (c) => {
  frame(c, 2.5, 0.8);
  c.down(B(48, 24, 40, 16, 3), 1, 1, M.face);
  c.down(B(48, 24, 14, 6, 2), 0.8, 0.8, M.glass, { glow: 0.3 });
  c.glow(B(48, 40, 30, 0.8), M.energy, 1, 0.2);
  c.groove(48, 3, 48, 45, 0.6, 0.8);
});

// ================= SCREENS, MACHINES, PROPS =================
panel("screen-a", 48, 24, M.black, (c) => {
  c.p(B(24, 12, 22, 10, 1), { mat: M.glass, glow: 0.35 });
  for (let i = 0; i < 5; i++)
    c.glow(
      B(8 + hash2(i, 1) * 8, 5 + i * 3.4, 4 + hash2(i, 2) * 9, 0.7),
      M.energy,
      0.9,
      0.05,
    );
  c.glow(sd.ring(36, 12, 5, 1.2), M.light, 0.9, 0.05);
  c.glow(sd.arc(36, 12, 5, 2.6, 0, 2), M.warn, 1, 0.05);
});
panel("screen-b", 48, 24, M.black, (c) => {
  c.p(B(24, 12, 22, 10, 1), { mat: M.glass, glow: 0.35 });
  let py = 14;
  for (let i = 0; i < 10; i++) {
    const ny = 6 + hash2(i, 9) * 12;
    c.glow(sd.capsule(4 + i * 4, py, 8 + i * 4, ny, 0.5), M.green, 1, 0.05);
    py = ny;
  }
  c.glow(B(24, 20.4, 20, 0.5), M.light, 0.7, 0.05);
});
panel("console-top", 48, 24, M.hull, (c) => {
  frame(c, 1.5, 0.6, M.trim);
  c.down(B(15, 12, 11, 8, 1), 0.6, 0.6, M.glass, { glow: 0.4 });
  for (let i = 0; i < 4; i++)
    c.glow(B(8 + i * 5, 9 + hash2(i, 4) * 6, 1.4, 1), M.energy, 0.9, 0.05);
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 5; i++) {
      const lit = hash2(i, j, 8) > 0.8;
      c.up(
        B(31 + i * 3.4, 6 + j * 4, 1.1, 1.3, 0.3),
        0.5,
        0.5,
        lit ? M.warn : M.trim,
        lit ? { glow: 0.9 } : {},
      );
    }
});
panel("machine-front", 64, 64, M.face, (c) => {
  frame(c, 2.5, 0.9, M.trim);
  c.down(B(32, 44, 24, 13, 2), 1.4, 1.2, M.recess);
  for (let y = 34; y < 56; y += 4)
    c.up(B(32, y, 22, 1.1, 0.4), 1.5, 1.2, M.hull);
  c.up(B(18, 17, 11, 9, 2), 1, 1, M.accent);
  c.down(B(18, 17, 8, 6, 1), 0.6, 0.6, M.glass, { glow: 0.35 });
  c.glow(B(18, 17, 6, 0.6), M.energy, 1, 0.05);
  c.glow(B(16, 14.5, 4, 0.6), M.energy, 1, 0.05);
  c.down(B(46, 17, 10, 9, 2), 0.8, 0.8);
  c.glow(C(41, 13, 1.6), M.green, 1, 0.5);
  c.glow(C(46, 13, 1.6), M.warn, 1, 0.5);
  c.glow(C(51, 13, 1.6), M.red, 1, 0.5);
  c.glow(B(46, 21, 7, 1), M.light, 1, 0.3);
});
panel("machine-top", 64, 48, M.hull, (c) => {
  plating(c, 41, {
    area: 700,
    minW: 8,
    depth: 0.5,
    step: 0.5,
    tint: 0.4,
    diag: 0.3,
  });
  c.down(B(44, 24, 12, 14, 2), 1.4, 1.2, M.recess);
  for (let y = 13; y < 37; y += 4)
    c.up(B(44, y, 10.5, 1.1, 0.4), 1.5, 1.2, M.hull);
  c.up(C(16, 16, 7), 1.2, 1.2, M.trim);
  c.down(C(16, 16, 4.5), 1, 1, M.recess);
  c.up(B(16, 36, 9, 4, 1), 0.8, 0.8, M.accent);
});
panel("window", 64, 48, M.trim, (c) => {
  frame(c, 3, 1, M.trim);
  c.down(B(32, 24, 27, 19, 3), 1.2, 1.2, M.glass, { glow: 0.3 });
  c.up(B(32, 24, 0.8, 19), 1.2, 0.8, M.trim, { glow: 0 });
  c.glow(B(32, 44.5, 22, 0.8), M.energy, 1, 0.2);
});
panel("glass", 64, 64, M.glass, (c) => {
  c.p(() => -1, { glow: 0.3 });
  for (const v of [0, 21.3, 42.6, 64]) {
    c.up(B(v, 32, 1, 34), 0.8, 0.8, M.trim, { glow: 0 });
  }
  c.up(B(32, 22, 34, 0.8), 0.8, 0.8, M.trim, { glow: 0 });
  c.up(B(32, 46, 34, 0.8), 0.8, 0.8, M.trim, { glow: 0 });
});
panel("tank", 32, 64, M.glass, (c) => {
  c.p(() => -1, { glow: 0.45 });
  c.p(B(16, 4, 18, 5), { mat: M.trim, glow: 0 });
  c.p(B(16, 60, 18, 5), { mat: M.trim, glow: 0 });
  c.glow(B(16, 9.6, 18, 0.8), M.energy, 1, 0.3);
  c.glow(B(16, 54.4, 18, 0.8), M.energy, 1, 0.3);
  for (let i = 0; i < 7; i++)
    c.glow(
      C(4 + hash2(i, 21) * 24, 14 + hash2(i, 22) * 36, 0.6 + hash2(i, 23)),
      M.light,
      0.8,
      0,
    );
});
panel("crate", 32, 32, M.accent, (c) => {
  frame(c, 2.5, 1, M.face);
  c.groove(4, 4, 28, 28, 0.8, 0.6);
  c.p(B(16, 8, 7, 2), { mat: M.white });
  for (const [x, y] of [
    [4, 4],
    [28, 4],
    [4, 28],
    [28, 28],
  ])
    c.bolt(x, y, 1, M.bare);
});
panel("ammo", 48, 32, M.recess, (c) => {
  frame(c, 2, 1, M.face);
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 5; i++) {
      c.up(C(8 + i * 8, 10 + j * 12, 3.2), 1.6, 3, M.bare, { round: true });
      c.p(C(8 + i * 8, 10 + j * 12, 1.2), { mat: j ? M.hazard : M.red });
    }
});
panel("nozzle", 96, 96, M.hull, (c) => {
  const o = 48;
  c.up(sd.ring(o, o, 43, 8), 1.6, 1.6, M.trim);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 6.2832;
    c.groove(
      o + Math.cos(a) * 39,
      o + Math.sin(a) * 39,
      o + Math.cos(a) * 47,
      o + Math.sin(a) * 47,
      0.6,
      0.6,
    );
  }
  c.down(C(o, o, 38), 3, 6, M.recess);
  c.each((x, y, k) => {
    const d = Math.hypot(x - o, y - o);
    if (d < 33) {
      F.M[k] = M.energy;
      F.G[k] = clamp(1.15 - d / 34);
    }
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.2832;
    c.up(
      sd.capsule(
        o + Math.cos(a) * 26,
        o + Math.sin(a) * 26,
        o + Math.cos(a) * 36,
        o + Math.sin(a) * 36,
        1.2,
      ),
      1.4,
      1,
      M.trim,
      { glow: 0 },
    );
  }
});
panel("plume", 32, 128, M.energy, (c) => {
  c.each((x, y, k) => {
    const t = y / 128,
      wd = 15 * (1 - t * 0.75);
    F.G[k] = clamp(1 - Math.abs(x - 16) / wd) ** 1.5 * (1 - t) ** 1.4;
  });
});
panel("barrier", 64, 32, M.energy, (c) => {
  c.each((x, y, k) => {
    F.G[k] =
      0.16 +
      0.1 * Math.sin(y * 2.2) +
      0.5 * clamp(1 - Math.min(y, 32 - y) / 3) +
      0.35 * sstep(0.8, 1, fbm(x * 0.2, y * 0.4, 3));
  });
});
panel("beam", 16, 64, M.energy, (c) => {
  c.each((x, _y, k) => {
    F.G[k] = clamp(1 - Math.abs(x - 8) / 7) ** 2;
  });
});
// stencil digits and arrows as paint on the dark floor material
const SEG = {
  0: "abcdef",
  1: "bc",
  2: "abged",
  3: "abgcd",
  4: "fgbc",
  5: "afgcd",
  6: "afgedc",
  7: "abc",
  8: "abcdefg",
  9: "abfgcd",
};
for (let n = 0; n < 10; n++)
  panel(`digit-${n}`, 24, 36, M.floorD, (c) => {
    const s = {
      a: [6, 5, 18, 5],
      b: [19, 7, 19, 16],
      c: [19, 20, 19, 29],
      d: [6, 31, 18, 31],
      e: [5, 20, 5, 29],
      f: [5, 7, 5, 16],
      g: [7, 18, 17, 18],
    };
    for (const ch of SEG[n]) c.p(sd.capsule(...s[ch], 1.9), { mat: M.white });
  });
panel("arrow", 48, 48, M.floorD, (c) => {
  c.p(
    sd.poly([
      [24, 4],
      [44, 26],
      [32, 26],
      [32, 44],
      [16, 44],
      [16, 26],
      [4, 26],
    ]),
    { mat: M.white },
  );
});
panel("chevrons", 64, 32, M.floorD, (c) => {
  for (let i = 0; i < 3; i++) {
    const x = 8 + i * 18;
    c.p(
      sd.poly([
        [x, 4],
        [x + 8, 4],
        [x + 18, 16],
        [x + 8, 28],
        [x, 28],
        [x + 10, 16],
      ]),
      { mat: M.hazard },
    );
  }
});

// ================= DERIVE =================
console.log(
  "painted",
  Object.keys(panels).length,
  "panels, used height",
  shelfY + shelfH,
  "of",
  EL,
);
const N = SZ * SZ,
  H = F.H;
const b1 = blur(H, SZ, SZ, Math.round(1.2 * PPE)),
  b2 = blur(H, SZ, SZ, Math.round(5 * PPE));
const normal = new Uint8Array(N * 3);
normalMap(H, SZ, SZ, PPE, normal, 3, 1);
writePNG(join(here, "../data/sheet-normal.png"), SZ, SZ, normal, 3);
const hg = new Uint8Array(N);
for (let k = 0; k < N; k++) hg[k] = clamp(128 + H[k] * 28, 0, 255);
writePNG(join(here, "../data/sheet-height.png"), SZ, SZ, hg, 1);

for (const [sname, S] of Object.entries(STYLES)) {
  const col = new Uint8Array(N * 3),
    mat = new Uint8Array(N * 3);
  const P = S.mats;
  for (let j = 0; j < SZ; j++)
    for (let i = 0; i < SZ; i++) {
      const k = j * SZ + i,
        m = P[F.M[k]] || P[0],
        x = i / PPE,
        y = j / PPE;
      const cav =
        clamp((b1[k] - H[k]) * 1.6, -1, 1) * 0.6 +
        clamp((b2[k] - H[k]) * 0.7, -1, 1) * 0.4; // + in hollows, - on edges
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
        // wear: paint goes to bare metal on convex edges, more where the noise says so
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
        // chamfer highlight and soft occlusion, both from height
        const hl = 1 + edge * S.edgeLight;
        r *= ao * hl;
        g *= ao * hl;
        b *= ao * hl;
        if (S.grime > 0) {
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
  writePNG(join(here, `../data/sheet-${sname}-color.png`), SZ, SZ, col, 3);
  writePNG(join(here, `../data/sheet-${sname}-mat.png`), SZ, SZ, mat, 3);
  console.log("wrote", sname);
}
writeFileSync(
  join(here, "../data/panels.json"),
  JSON.stringify({ elmos: EL, size: SZ, panels }, null, 0),
);
