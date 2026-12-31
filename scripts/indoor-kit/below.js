// What is under the drops of a map: a haze that glows by itself, and for some styles other decks far down in it.
// Both take only what the engine's ground can hold: a height, a colour and a glow.
import { clamp, fbm, hash2, rng, sd, sstep } from "./field.mjs";
import { CELL, oct, rect, ST } from "./world.js";

// The haze is worked out on squares of this many elmos.
const STEP = 16;

// How open the drop is at a place, from 0 beside a deck to 1 far from any. It is the share of land and decks round the place, blurred, and not the distance to the nearest: that has creases where two decks are equally far.
export function openness(S, W, H) {
  const w = Math.ceil(W / STEP),
    h = Math.ceil(H / STEP),
    // Beside the map it goes on as at its edge.
    at = (v, n) => clamp(v, 0, n - 1);
  let a = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      a[j * w + i] =
        S[at(j * STEP + 8, H) * W + at(i * STEP + 8, W)] === ST.void ? 0 : 1;
  const R = 9;
  for (let pass = 0; pass < 6; pass++) {
    const b = new Float32Array(w * h),
      flat = pass % 2;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        let sum = 0;
        for (let r = -R; r <= R; r++)
          sum += flat ? a[j * w + at(i + r, w)] : a[at(j + r, h) * w + i];
        b[j * w + i] = sum / (2 * R + 1);
      }
    a = b;
  }
  return (x, z) => {
    const u = clamp(x / STEP - 0.5, 0, w - 1.001),
      v = clamp(z / STEP - 0.5, 0, h - 1.001),
      i = u | 0,
      j = v | 0,
      k = j * w + i;
    const near =
      (a[k] * (1 - u + i) + a[k + 1] * (u - i)) * (1 - v + j) +
      (a[k + w] * (1 - u + i) + a[k + w + 1] * (u - i)) * (v - j);
    // Slow swells, so that the haze is not one flat colour.
    const swell = 0.8 + 0.4 * fbm(x * 0.0016, z * 0.0016, 71, 3);
    // The mockup has the same haze beside the map, with no swells.
    const edge = sstep(0, 420, Math.min(x, z, W - x, H - z));
    return (1 - sstep(0.02, 0.62, near)) * (1 + (swell - 1) * edge);
  };
}

// How far down the lower decks are, as a share of the depth, and how wide the side of one is.
const LEVELS = [0.5, 0.7];
// The engine cuts each square of its ground along the same diagonal, so a steep side beside a cut corner gets teeth. This one is gentle enough to have none.
export const SIDE = 72;
// No lower deck is nearer to a deck of the map than this many squares, or to the edge of the map than one.
const CLEAR = 3;

// The lower decks: whole squares with cut corners, and bridges between those of one level. Each has the distance to its edge, below 0 inside.
export function lowerDecks(grid, seed) {
  const r = rng(seed + 90),
    isFree = (x0, z0, x1, z1) => {
      if (x0 < 1 || z0 < 1 || x1 > grid.W - 1 || z1 > grid.H - 1) return false;
      for (let z = z0 - CLEAR; z < z1 + CLEAR; z++)
        for (let x = x0 - CLEAR; x < x1 + CLEAR; x++) {
          if (x < 0 || z < 0 || x >= grid.W || z >= grid.H) continue;
          for (const [a, b] of [
            [0.5, 0.2],
            [0.8, 0.5],
            [0.5, 0.8],
            [0.2, 0.5],
          ])
            if (grid.stateAt((x + a) * CELL, (z + b) * CELL) !== ST.void)
              return false;
        }
      return true;
    };
  const decks = [];
  const meets = (x0, z0, x1, z1, by) =>
    decks.some(
      (d) =>
        x0 < d.x1 + by && x1 > d.x0 - by && z0 < d.z1 + by && z1 > d.z0 - by,
    );
  for (let tries = 0; tries < 1400; tries++) {
    // Large ones first, and small ones where those do not fit.
    const large = 1 - tries / 1400,
      w = 2 * (2 + Math.floor(r() * (1.4 + 2.6 * large))),
      d = 2 * (2 + Math.floor(r() * (1.2 + 1.8 * large))),
      x0 = Math.floor(r() * grid.W),
      z0 = Math.floor(r() * grid.H),
      cut = Math.min(w, d) > 5 && r() < 0.6 ? 2 : 1;
    if (!isFree(x0, z0, x0 + w, z0 + d) || meets(x0, z0, x0 + w, z0 + d, 2))
      continue;
    const shape = oct(x0 + w / 2, z0 + d / 2, w / 2, d / 2, cut);
    decks.push({
      ...{ x0, z0, x1: x0 + w, z1: z0 + d, level: r() < 0.62 ? 0 : 1 },
      shapes: [shape],
    });
  }
  const links = [];
  for (const [n, a] of decks.entries())
    for (const b of decks.slice(n + 1)) {
      if (a.level !== b.level) continue;
      for (const [p, q, along] of [
        [a, b, true],
        [b, a, true],
        [a, b, false],
        [b, a, false],
      ]) {
        const from = along ? p.x1 : p.z1,
          to = along ? q.x0 : q.z0,
          [lo, hi] = along
            ? [Math.max(p.z0, q.z0) + 1, Math.min(p.z1, q.z1) - 1]
            : [Math.max(p.x0, q.x0) + 1, Math.min(p.x1, q.x1) - 1];
        if (to - from < 1 || to - from > 6 || hi - lo < 2) continue;
        const mid = Math.floor((lo + hi) / 2) - 1,
          [x0, z0, x1, z1] = along
            ? [from, mid, to, mid + 2]
            : [mid, from, mid + 2, to];
        const others = decks.filter((d) => d !== a && d !== b);
        const crosses = others.some(
          (d) =>
            x0 < d.x1 + 1 && x1 > d.x0 - 1 && z0 < d.z1 + 1 && z1 > d.z0 - 1,
        );
        if (!isFree(x0, z0, x1, z1) || crosses) continue;
        if (r() < 0.35) break;
        links.push({
          ...{ x0, z0, x1, z1, level: a.level },
          shapes: [
            along ? rect(x0 - 1, z0, x1 + 1, z1) : rect(x0, z0 - 1, x1, z1 + 1),
          ],
        });
        break;
      }
    }
  return [...decks, ...links].map(({ shapes, level, ...box }) => ({
    ...{ box, level: LEVELS[level] },
    away: sd.poly(shapes[0].map((p) => p.map((v) => v * CELL))),
  }));
}

// For each elmo, how far it is from the nearest lower deck and how deep that is. Below 0 is on it.
export function lowerField(decks, W, H) {
  const away = new Float32Array(W * H).fill(1e3),
    level = new Float32Array(W * H),
    reach = SIDE + CELL * 1.5;
  for (const { box, level: own, away: from } of decks) {
    const x1 = Math.min(W, box.x1 * CELL + reach),
      z1 = Math.min(H, box.z1 * CELL + reach);
    for (let z = Math.max(0, box.z0 * CELL - reach) | 0; z < z1; z++)
      for (let x = Math.max(0, box.x0 * CELL - reach) | 0; x < x1; x++) {
        const k = z * W + x,
          v = from(x + 0.5, z + 0.5);
        if (v >= away[k]) continue;
        away[k] = v;
        level[k] = own;
      }
  }
  return { away, level };
}

// How bright the lamps on the edge of a lower deck make a place `d` elmos inside that edge, and whether a lamp is there.
export function lowerLamps(d, x, z) {
  const i = Math.floor(x / CELL),
    j = Math.floor(z / CELL),
    fx = x - (i + 0.5) * CELL,
    fz = z - (j + 0.5) * CELL;
  const rim = d > 6 ? Math.exp(-(d - 6) / 30) : 0;
  if (d < 22 || d > 60 || hash2(i, j, 81) > 0.45) return { rim, lamp: 0 };
  const far = Math.hypot(fx, fz);
  return { rim, lamp: 1 - sstep(2.5, 4.5, far) + 0.22 * Math.exp(-far / 9) };
}
