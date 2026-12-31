// Builds what the engine's ground would hold for a layout: a height mesh sampled every 8 elmos, and
// colour, normal, specular and emission pictures at 1 pixel per elmo. Floors and mass tops are ground, not features.
import * as THREE from "three";
import { lowerDecks, lowerField, lowerLamps, openness, SIDE } from "./below.js";
import {
  clamp,
  fbm,
  hash2,
  hexCell,
  hex as hexc,
  makePlates,
  mix,
  normalMap,
  plateAt,
  sd,
  sstep,
} from "./field.mjs";
import { lightField } from "./lights.js";
import { MASS_H } from "./pieces.js";
import { CELL, rampOutline, ST } from "./world.js";

export const DEPTH = 380;

const LINEAR = Float32Array.from({ length: 256 }, (_, v) =>
  v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
);
// The sheen that the sky gives to water, seen from above.
const WATER = [0.0008, 0.0012, 0.002];
const bytes = (v) =>
  255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

// How far inside a puddle a place is, in elmos. Below 0 it is dry.
// A puddle is a long round shape. Two that touch flow into one, so no edge has a corner in it.
const APART = 208;
const puddle = (x, z) => {
  const wx = x + (fbm(x * 0.013, z * 0.013, 51, 2) - 0.5) * 64,
    wz = z + (fbm(x * 0.013, z * 0.013, 52, 2) - 0.5) * 64,
    ci = Math.floor(x / APART),
    cj = Math.floor(z / APART);
  const broad = 0.55 + 1.1 * fbm(x * 0.02, z * 0.02, 67, 2);
  let sum = 0;
  for (let j = cj - 1; j <= cj + 1; j++)
    for (let i = ci - 1; i <= ci + 1; i++) {
      if (hash2(i, j, 61) > 0.5) continue;
      const a = (Math.floor(hash2(i, j, 62) * 4) * Math.PI) / 4,
        half = 34 + 60 * hash2(i, j, 63),
        wide = 9 + 13 * hash2(i, j, 64);
      const dx = wx - (i + 0.2 + 0.6 * hash2(i, j, 65)) * APART,
        dz = wz - (j + 0.2 + 0.6 * hash2(i, j, 66)) * APART;
      const along = dx * Math.cos(a) + dz * Math.sin(a),
        t = clamp(along / half, -1, 1);
      const away = Math.hypot(
        along - t * half,
        dz * Math.cos(a) - dx * Math.sin(a),
      );
      sum += Math.exp((wide * broad * (1.15 - 0.3 * t * t) - away) / 9);
    }
  return sum ? 9 * Math.log(sum) : -99;
};

// Chevrons that point up a ramp, in the paint of the style.
function rampPaint(x, ramps, style) {
  for (const r of ramps) {
    x.save();
    x.translate(r.low[0] * CELL, r.low[1] * CELL);
    x.rotate(Math.atan2(r.dir[1], r.dir[0]));
    x.fillStyle = `rgb(${style.paint.yellow.join(",")})`;
    const half = Math.min(r.width * 0.26, 64),
      back = half * 0.6,
      thick = 13;
    for (const at of [0.28, 0.5, 0.72]) {
      const tip = r.length * at + half * 0.3;
      x.beginPath();
      for (const [u, v] of [
        [tip, 0],
        [tip - back, half],
        [tip - back - thick, half],
        [tip - thick, 0],
        [tip - back - thick, -half],
        [tip - back, -half],
      ])
        x.lineTo(u, v);
      x.fill();
    }
    x.restore();
  }
}

// lights come from lightsOf in lights.js. glow is how much the material multiplies the emission picture.
// look says how the ground helps to show the edge of a floor, see level-pieces.js.
export function buildGround(
  grid,
  layout,
  style,
  lights = [],
  glow = 1,
  look = {},
) {
  const W = grid.W * CELL,
    H = grid.H * CELL,
    N = W * H;
  const S = new Uint8Array(N);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) S[j * W + i] = grid.stateAt(i + 0.5, j + 0.5);
  if (layout.rock) {
    const rsd = sd.poly(layout.rock.map(([a, b]) => [a * CELL, b * CELL])),
      keep = (layout.rockKeep || []).map((p) =>
        p.map(([a, b]) => [a * CELL, b * CELL]),
      );
    const inK = (x, z) => keep.some((p) => sd.poly(p)(x, z) < 0);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        if (S[k] !== ST.void && S[k] !== ST.rock) continue;
        const v =
          rsd(i, j) +
          (fbm(i * 0.0035, j * 0.0035, 41, 3) - 0.5) * 260 +
          (fbm(i * 0.02, j * 0.02, 43, 2) - 0.5) * 44;
        S[k] = v < 0 || (S[k] === ST.rock && inK(i, j)) ? ST.rock : ST.void;
      }
  }
  // distance to the nearest boundary of each pixel's own region, and which state lies across it
  const Dt = new Float32Array(N).fill(1e6),
    Lb = new Uint8Array(N);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i,
        s = S[k];
      const o =
        i > 0 && S[k - 1] !== s
          ? S[k - 1]
          : i < W - 1 && S[k + 1] !== s
            ? S[k + 1]
            : j > 0 && S[k - W] !== s
              ? S[k - W]
              : j < H - 1 && S[k + W] !== s
                ? S[k + W]
                : -1;
      if (o >= 0) {
        Dt[k] = 0.5;
        Lb[k] = o;
      }
    }
  const relax = (k, n, c) => {
    if (Dt[n] + c < Dt[k]) {
      Dt[k] = Dt[n] + c;
      Lb[k] = Lb[n];
    }
  };
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (i > 0) relax(k, k - 1, 1);
      if (j > 0) {
        relax(k, k - W, 1);
        if (i > 0) relax(k, k - W - 1, Math.SQRT2);
        if (i < W - 1) relax(k, k - W + 1, Math.SQRT2);
      }
    }
  for (let j = H - 1; j >= 0; j--)
    for (let i = W - 1; i >= 0; i--) {
      const k = j * W + i;
      if (i < W - 1) relax(k, k + 1, 1);
      if (j < H - 1) {
        relax(k, k + W, 1);
        if (i < W - 1) relax(k, k + W + 1, Math.SQRT2);
        if (i > 0) relax(k, k + W - 1, Math.SQRT2);
      }
    }

  // How high the ground is, and how far each place on a floor is from the nearest edge of a level.
  // drop is how deep that edge is, above 0 on its high side.
  const Hp = new Float32Array(N),
    edge = new Float32Array(N).fill(1e6),
    drop = new Float32Array(N);
  if (layout.levels) {
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++)
        Hp[j * W + i] = grid.heightAt(i + 0.5, j + 0.5);
    const compare = (k, n) => {
      const d = Hp[k] - Hp[n];
      if (S[k] !== ST.floor || S[n] !== ST.floor || Math.abs(d) < 3) return;
      edge[k] = edge[n] = 0.5;
      drop[k] = d;
      drop[n] = -d;
    };
    const pass = (k, n, c) => {
      if (S[k] === ST.floor && edge[n] + c < edge[k]) {
        edge[k] = edge[n] + c;
        drop[k] = drop[n];
      }
    };
    const near = [
      [1, 1],
      [W, 1],
      [W + 1, Math.SQRT2],
      [W - 1, Math.SQRT2],
    ];
    for (let k = W; k < N; k++) {
      compare(k, k - 1);
      compare(k, k - W);
    }
    for (let k = W + 1; k < N; k++)
      for (const [n, c] of near) pass(k, k - n, c);
    for (let k = N - W - 2; k >= 0; k--)
      for (const [n, c] of near) pass(k, k + n, c);
  }
  // The height of a ramp at a place on it or on its side, for one that stands on the lower floor.
  const onRamp = (x, z) => {
    for (const r of grid.ramps) {
      const l = Math.hypot(...r.dir),
        dx = x - r.low[0] * CELL,
        dz = z - r.low[1] * CELL,
        up = (dx * r.dir[0] + dz * r.dir[1]) / l,
        across = (dz * r.dir[0] - dx * r.dir[1]) / l;
      if (
        !r.cut &&
        Math.abs(across) < r.width / 2 + 0.5 &&
        up > -0.5 &&
        up < r.length + 0.5
      )
        return r.from + ((r.to - r.from) * clamp(up, 0, r.length)) / r.length;
    }
    return null;
  };
  // how far up a ramp a place is, or below 0
  const upRamp = (x, z) => {
    const r = grid.ramps[grid.rampOf[grid.triAt(x, z)]];
    if (!r) return -1;
    return (
      ((x - r.low[0] * CELL) * r.dir[0] + (z - r.low[1] * CELL) * r.dir[1]) /
      Math.hypot(...r.dir)
    );
  };

  const mk = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    return c;
  };
  const draw = (fn, bg) => {
    const c = mk(),
      x = c.getContext("2d", { willReadFrequently: true });
    if (bg) {
      x.fillStyle = bg;
      x.fillRect(0, 0, W, H);
    }
    if (fn) fn(x);
    return x.getImageData(0, 0, W, H).data;
  };
  const G = style.ground,
    SC = style.scene,
    mode = SC.void;
  const pal = {};
  for (const k of ["floorL", "floorD", "hull", "trim", "alt", "inlay"])
    pal[k] = { c: hexc(G[k][0]), m: G[k][1], r: G[k][2] };
  const deep = hexc(G.deep),
    rock = hexc(G.rock || "#6d5f4e");
  const zone = draw((x) => {
    layout.zones?.(x);
    // a ramp is of the dark plate
    x.globalCompositeOperation = "source-over";
    x.globalAlpha = 1;
    x.fillStyle = "#ff0000";
    for (const r of grid.ramps) {
      x.beginPath();
      for (const [a, b] of rampOutline(r)) x.lineTo(a * CELL, b * CELL);
      x.fill();
    }
  }, "#000");
  const paint = draw((x) => {
    layout.paint?.(x, style);
    rampPaint(x, grid.ramps, style);
  });
  const pools = draw((x) => {
    x.globalCompositeOperation = "lighter";
    if (layout.pools) layout.pools(x, style);
  }, "#000");

  const at = (x, z) => clamp(z | 0, 0, H - 1) * W + clamp(x | 0, 0, W - 1);
  const lit = lightField(
      lights,
      W,
      H,
      (x, z, top) => {
        const k = at(x, z);
        return S[k] === ST.mass || Hp[k] > top;
      },
      Object.fromEntries(
        Object.entries(SC.lamps).map(([k, c]) => [
          k,
          hexc(c).map((v) => (LINEAR[v] * SC.lampK) / glow),
        ]),
      ),
      SC.lampFade,
      (x, z, top) => Hp[at(x, z)] > top,
    ),
    L = [0, 0, 0];

  const seed = layout.seed || 1;
  const floorTree = makePlates(seed + 1, 0, 0, W, H, {
    maxArea: layout.slab || 52000,
    minW: 90,
    diag: 0.6,
    snap: 16,
    steps: [0],
  });
  const massTree = makePlates(seed + 2, 0, 0, W, H, {
    maxArea: layout.plate || 30000,
    minW: 60,
    diag: 0.8,
    snap: 8,
  });
  const open = mode === "space" ? () => 0 : openness(S, W, H),
    lower = lowerField(mode === "decks" ? lowerDecks(grid, seed) : [], W, H),
    haze = hexc(SC.haze || "#000000").map((v) => LINEAR[v] / glow),
    lamp = hexc(SC.pool).map((v) => LINEAR[v] / glow);

  const col = new Uint8ClampedArray(N * 4),
    orm = new Uint8ClampedArray(N * 4),
    emi = new Uint8ClampedArray(N * 4),
    Hf = new Float32Array(N);
  const paintWear = style.wear * 0.8;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i,
        k4 = k * 4,
        s = S[k],
        d = Dt[k],
        lb = Lb[k],
        x = i + 0.5,
        z = j + 0.5;
      let r,
        g,
        b,
        h = 0,
        rg = 0.5,
        mt = 0,
        er = 0,
        eg = 0,
        eb = 0,
        poolK = 0.25,
        lampK = 0,
        wet = 0,
        painted = 0;
      if (s === ST.floor) {
        const zr = zone[k4] / 255,
          zg = zone[k4 + 1] / 255,
          zb = zone[k4 + 2];
        const p = plateAt(floorTree, x, z),
          tint = p.leaf.tint - 0.5;
        const A = pal.floorL,
          B = pal.floorD,
          C = pal.alt;
        r = mix(A.c[0], B.c[0], zr);
        g = mix(A.c[1], B.c[1], zr);
        b = mix(A.c[2], B.c[2], zr);
        mt = mix(A.m, B.m, zr);
        rg = mix(A.r, B.r, zr);
        if (zg > 0) {
          r = mix(r, C.c[0], zg);
          g = mix(g, C.c[1], zg);
          b = mix(b, C.c[2], zg);
          mt = mix(mt, C.m, zg);
          rg = mix(rg, C.r, zg);
        }
        h -= (1 - clamp(p.d / 1.3)) * 0.45 + zr * 0.7 + zg * 0.4;
        let f = 1 + tint * 0.06;
        rg += tint * 0.1;
        if (zb > 8) {
          const hc = hexCell(x, z, 18),
            cx = clamp(Math.round(hc.cx), 0, W - 1),
            cz = clamp(Math.round(hc.cy), 0, H - 1);
          const hr = hash2(hc.i, hc.j, 4);
          if (
            zone[(cz * W + cx) * 4 + 2] > 100 + hr * 110 &&
            S[cz * W + cx] === ST.floor
          ) {
            h -= (1 - clamp(hc.d / 1.5)) * 0.9 + 0.5;
            r = mix(r, C.c[0], 0.6);
            g = mix(g, C.c[1], 0.6);
            b = mix(b, C.c[2], 0.6);
            f *= 0.86 + hr * 0.2;
            rg += 0.06 + hr * 0.08;
            mt = mix(mt, C.m, 0.6);
          }
        }
        const n = fbm(x * 0.0045, z * 0.0045, 7, 3);
        rg += (n - 0.5) * 0.2 - sstep(50, 170, d) * 0.05;
        f *= 1 + (n - 0.5) * 0.06;
        if (lb === ST.mass || lb === ST.void) {
          if (d > 11 && d < 21) {
            const T = pal.trim;
            r = T.c[0];
            g = T.c[1];
            b = T.c[2];
            mt = T.m;
            rg = T.r;
            f = 1;
            h += 0.8 * Math.min(1, (d - 11) / 2.6, (21 - d) / 2.6) + zr * 0.7;
          } else if (d > 24 && d < 26.5) h -= 0.35;
          if (lb === ST.mass) f *= 0.66 + 0.34 * sstep(2, 54, d);
        }
        const up = upRamp(x, z);
        if (edge[k] < 80) {
          const e = edge[k],
            deep = clamp(Math.abs(drop[k]) / 32);
          if (drop[k] > 0 && look.plate && up < 0) {
            // a plate of trim behind the lip
            const T = pal.trim,
              on = sstep(18, 20, e) * sstep(31, 29, e);
            r = mix(r, T.c[0], on);
            g = mix(g, T.c[1], on);
            b = mix(b, T.c[2], on);
            mt = mix(mt, T.m, on);
            rg = mix(rg, T.r, on);
            f = mix(f, 1, on);
            h += (0.8 + zr * 0.7) * on;
          }
          if (drop[k] < 0 && look.shade)
            f *= 1 - deep * look.shade * (1 - sstep(4, look.wide || 46, e));
        }
        if (up >= 0) {
          // ribs across the way up, for grip
          const rib = up % 16;
          h += 1.1 * clamp(Math.min(rib - 5, 11 - rib) / 1.5);
        }
        if (look.tone) f *= 1 + clamp(Hp[k] / 32, -1, 1) * look.tone;
        lampK = 1;
        if (G.wet) {
          const water = puddle(x, z);
          wet = sstep(-2, 5, water) * (d > 24 ? 1 : 0);
          f *= 1 - 0.16 * sstep(-16, 0, water) - 0.34 * wet;
          h *= 1 - wet;
          rg = mix(rg, 0.3, wet);
          mt = mix(mt, 0, wet);
        }
        r *= f;
        g *= f;
        b *= f;
        poolK = 1;
      } else if (s === ST.mass) {
        const p = plateAt(massTree, x, z),
          A = pal.hull,
          t = p.leaf.tint - 0.5;
        const f = 1 + t * 0.5;
        r = A.c[0] * f;
        g = A.c[1] * f;
        b = A.c[2] * f;
        mt = A.m;
        rg = A.r + t * 0.2 + (fbm(x * 0.006, z * 0.006, 5, 3) - 0.5) * 0.16;
        if (d > 16) {
          h = p.leaf.step * 1.5 - (1 - clamp(p.d / 1.6)) * 1.0;
          if (d < 30) {
            const C = pal.alt;
            const e = Math.min(1, (d - 16) / 1.5, (30 - d) / 1.5);
            h += 1.2 * e;
            r = mix(r, C.c[0], 0.5 * e);
            g = mix(g, C.c[1], 0.5 * e);
            b = mix(b, C.c[2], 0.5 * e);
          }
        }
      } else if (s === ST.rock) {
        const n = fbm(x * 0.006, z * 0.006, 11, 4),
          n2 = fbm(x * 0.045, z * 0.045, 13, 3),
          rd = 1 - Math.abs(fbm(x * 0.018, z * 0.018, 15, 3) - 0.5) * 2;
        const f = 0.84 + 0.26 * n + (n2 - 0.5) * 0.1 + (rd - 0.5) * 0.06;
        r = rock[0] * f;
        g = rock[1] * f * (0.97 + 0.06 * n);
        b = rock[2] * f * (0.9 + 0.2 * n);
        rg = 0.9;
        mt = 0;
        h = n2 * 1.5 + n * 12;
        if (lb === ST.floor || lb === ST.mass) {
          const e = sstep(70, 8, d);
          r = mix(r, pal.alt.c[0], e * 0.7);
          g = mix(g, pal.alt.c[1], e * 0.7);
          b = mix(b, pal.alt.c[2], e * 0.7);
          h *= 1 - e;
          rg = mix(rg, 0.6, e);
        }
        poolK = 0.8;
        lampK = 1;
      } else {
        // The drop. The haze glows by itself, so it is the same by night and no shadow lies on it. The ground under it is nearly black.
        const isRock = lb === ST.rock,
          // The side of a deck is steep, so a few elmos here are all of its height.
          foot = isRock ? sstep(40, 190, d) : sstep(6, 46, d);
        const away = lower.away[k],
          on = away < 0 ? 1 : 1 - sstep(0, SIDE, away),
          // There is less haze over what is less deep.
          over = away < SIDE ? lower.level[k] : 1;
        let glowK = open(x, z) * foot;
        r = deep[0] * 0.15;
        g = deep[1] * 0.15;
        b = deep[2] * 0.15;
        if (isRock && d < 190) {
          const n = fbm(x * 0.03, z * 0.03, 17, 3),
            st = 0.8 + 0.2 * Math.sin(d * 0.22 + n * 6);
          r = mix(rock[0] * 0.62 * st, r, foot);
          g = mix(rock[1] * 0.6 * st, g, foot);
          b = mix(rock[2] * 0.58 * st, b, foot);
          h = n * 12 * (1 - foot);
        } else {
          r = mix(pal.hull.c[0] * 0.42, r, foot);
          g = mix(pal.hull.c[1] * 0.42, g, foot);
          b = mix(pal.hull.c[2] * 0.42, b, foot);
        }
        let lamps = 0;
        if (on > 0) {
          const C =
              away < -14 && away > -52
                ? pal.floorD.c
                : away < 0
                  ? pal.hull.c
                  : [0, 0, 0],
            solid = on ** 3 * (1 - over) * 0.75;
          r = mix(r, C[0], solid);
          g = mix(g, C[1], solid);
          b = mix(b, C[2], solid);
          glowK *= mix(1, over * 0.8, on);
          const { rim, lamp } = lowerLamps(-away, x, z);
          lamps = (0.05 * rim + 1.2 * lamp) * (1.35 - over);
        }
        // Less than a step of colour, or the slow gradient shows in bands.
        const grain = hash2(i, j, 83) - 0.5;
        er = bytes(haze[0] * glowK + lamp[0] * lamps) + grain;
        eg = bytes(haze[1] * glowK + lamp[1] * lamps) + grain;
        eb = bytes(haze[2] * glowK + lamp[2] * lamps) + grain;
        rg = 0.85;
        mt = 0;
        poolK = 0;
      }
      const pa =
        (paint[k4 + 3] / 255) * (s === ST.floor || s === ST.rock ? 1 : 0);
      if (pa > 0) {
        const wv =
          pa *
          (1 -
            paintWear *
              sstep(0.42, 0.7, fbm(x * 0.045, z * 0.045, 23, 3)) *
              0.85) *
          0.92;
        painted = wv;
        r = mix(r, paint[k4], wv);
        g = mix(g, paint[k4 + 1], wv);
        b = mix(b, paint[k4 + 2], wv);
        rg = mix(rg, 0.55, wv);
        mt = mix(mt, 0, wv);
      }
      col[k4] = r;
      col[k4 + 1] = g;
      col[k4 + 2] = b;
      col[k4 + 3] = 255;
      orm[k4] = 255;
      orm[k4 + 1] = clamp(rg, 0.04, 1) * 255;
      orm[k4 + 2] = clamp(mt) * 255;
      orm[k4 + 3] = 255;
      emi[k4] = Math.max(er, pools[k4] * poolK);
      emi[k4 + 1] = Math.max(eg, pools[k4 + 1] * poolK);
      emi[k4 + 2] = Math.max(eb, pools[k4 + 2] * poolK);
      if (lampK) {
        // Light times the floor's own colour, so that seams, zones and paint show in it. Water also throws back some of the light itself.
        lit(x, z, L);
        // White paint in red light would be as red as a red unit, so paint takes less of the light.
        const takes = (1 + 0.5 * wet) * (1 - 0.7 * painted);
        // Water throws back a lamp itself, but only close to it.
        const shine =
          (0.025 * wet * Math.max(L[0], L[1], L[2]) * glow) / SC.lampK;
        for (let c = 0; c < 3; c++)
          emi[k4 + c] = bytes(
            LINEAR[emi[k4 + c]] +
              (wet * WATER[c]) / glow +
              L[c] * (LINEAR[col[k4 + c]] * takes + shine),
          );
      }
      emi[k4 + 3] = 255;
      Hf[k] = h;
    }
  const nrm = new Uint8ClampedArray(N * 4);
  normalMap(Hf, W, H, 1, nrm, 4, 1.25);

  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(
      new Uint8Array(data.buffer),
      W,
      H,
      THREE.RGBAFormat,
    );
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.flipY = false;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };

  // the height mesh, one vertex every 8 elmos as the engine has it
  const STEP = 8,
    nx = W / STEP + 1,
    nz = H / STEP + 1;
  const pos = new Float32Array(nx * nz * 3),
    uv = new Float32Array(nx * nz * 2),
    keep = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const px = clamp(i * STEP, 0, W - 1),
        pz = clamp(j * STEP, 0, H - 1),
        k = pz * W + px,
        s = S[k],
        d = Dt[k],
        lb = Lb[k];
      let y = 0,
        ok = 1;
      if (layout.levels && s !== ST.void) {
        // The lowest of the floors that touch the point, so that the ground is low up to an edge and rises behind it.
        // The sides of a ramp slope outside it, so that units have all of its width.
        const ramp = s === ST.floor ? onRamp(i * STEP, j * STEP) : null;
        y = ramp ?? grid.heightAt(px + 0.5, pz + 0.5);
        for (let n = 0; n < 16 && ramp === null; n++) {
          const a = (n * Math.PI) / 8 + 0.01,
            qx = clamp(i * STEP + Math.cos(a), 0.5, W - 0.5),
            qz = clamp(j * STEP + Math.sin(a), 0.5, H - 0.5);
          if (grid.stateAt(qx, qz) === s && onRamp(qx, qz) === null)
            y = Math.min(y, grid.heightAt(qx, qz));
        }
      }
      if (s === ST.mass) y += MASS_H * sstep(5, 13, d);
      else if (s === ST.rock)
        y =
          (fbm(px * 0.006, pz * 0.006, 29, 3) - 0.45) *
          46 *
          sstep(30, 220, lb === ST.void ? 1e3 : d);
      else if (s === ST.void) {
        if (mode === "space") {
          ok = d < 10 ? 1 : 0;
          y = 0;
        } else if (lb === ST.rock)
          y = Math.max(
            -DEPTH,
            -DEPTH * sstep(0, 150, d) +
              (fbm(px * 0.02, pz * 0.02, 31, 3) - 0.5) *
                60 *
                sstep(10, 80, d) *
                sstep(260, 120, d),
          );
        else {
          const on = 1 - sstep(0, SIDE, lower.away[k]);
          y = -DEPTH * sstep(2, 26, d) * (1 - on * (1 - lower.level[k]));
        }
      }
      const v = j * nx + i;
      pos[v * 3] = i * STEP;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = j * STEP;
      uv[v * 2] = (i * STEP) / W;
      uv[v * 2 + 1] = (j * STEP) / H;
      keep[v] = ok;
    }
  const idx = [];
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i,
        b = a + 1,
        c = a + nx,
        e = c + 1;
      if (!(keep[a] && keep[b] && keep[c] && keep[e])) continue;
      idx.push(a, c, b, b, c, e);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  geo.computeVertexNormals();
  return {
    geo,
    maps: {
      color: tex(col, true),
      normal: tex(nrm),
      orm: tex(orm),
      emissive: tex(emi, true),
    },
    W,
    H,
    tris: idx.length / 3,
    S,
    Dt,
  };
}

// A small repeating micro normal, the engine's detail texture. Brushed and faintly pitted.
export function detailNormal() {
  const n = 256,
    Hd = new Float32Array(n * n),
    out = new Uint8Array(n * n * 4);
  const per = (x, y, s, f) => {
    // tileable value noise
    const xi = Math.floor(x * f),
      yi = Math.floor(y * f),
      fx = x * f - xi,
      fy = y * f - yi,
      w = (a, b) => hash2(((a % f) + f) % f, ((b % f) + f) % f, s);
    const sx = fx * fx * (3 - 2 * fx),
      sy = fy * fy * (3 - 2 * fy);
    return mix(
      mix(w(xi, yi), w(xi + 1, yi), sx),
      mix(w(xi, yi + 1), w(xi + 1, yi + 1), sx),
      sy,
    );
  };
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = i / n,
        y = j / n;
      Hd[j * n + i] =
        per(x, y, 1, 8) * 0.5 +
        per(x, y, 2, 24) * 0.3 +
        per(x, y * 0.25, 3, 64) * 0.22 +
        per(x, y, 4, 96) * 0.1;
    }
  // wrap-aware gradient
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const sx =
          (Hd[j * n + ((i + 1) % n)] - Hd[j * n + ((i + n - 1) % n)]) * 6,
        sy = (Hd[((j + 1) % n) * n + i] - Hd[((j + n - 1) % n) * n + i]) * 6;
      const l = 1 / Math.hypot(sx, sy, 1),
        k = (j * n + i) * 4;
      out[k] = 127.5 - sx * l * 127.5;
      out[k + 1] = 127.5 + sy * l * 127.5;
      out[k + 2] = 127.5 + l * 127.5;
      out[k + 3] = 255;
    }
  const t = new THREE.DataTexture(out, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
