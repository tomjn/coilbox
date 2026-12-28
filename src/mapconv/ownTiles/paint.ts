/** Paints temperate ground at one pixel an elmo, for coilbox's own tile set. */

import {
  blur,
  clamp,
  type Field,
  makeField,
  mix,
  rngOf,
  smooth,
} from "./field";
import {
  type Canvas,
  cells,
  directionOf,
  grains,
  grass,
  inside,
  pebbles,
  pixelAt,
  rockTone,
  scatter,
  sprig,
  tuft,
} from "./marks";
import { LOW, type Shape } from "./shape";

type Rgb = readonly [number, number, number];
export const GRASS = 0;
export const DRY = 1;
const EARTH = 2;
const ROCK = 3;
const SAND = 4;
const SEABED = 5;
/** Each material's colours from dark to light, as how many there are, how much they are
 *  dithered and the colours they go through. */
const MATERIALS: readonly (readonly [number, number, readonly Rgb[]])[] = [
  [
    12,
    0.9,
    [
      [26, 38, 20],
      [45, 66, 28],
      [70, 98, 38],
      [98, 126, 50],
      [140, 158, 78],
    ],
  ],
  [
    9,
    0.9,
    [
      [58, 52, 28],
      [104, 96, 50],
      [146, 134, 76],
      [188, 174, 114],
    ],
  ],
  [
    8,
    1.1,
    [
      [48, 37, 26],
      [84, 65, 45],
      [116, 91, 63],
      [150, 124, 90],
    ],
  ],
  [
    12,
    0.6,
    [
      [42, 38, 35],
      [84, 76, 67],
      [122, 111, 98],
      [156, 147, 134],
      [190, 184, 172],
    ],
  ],
  [
    9,
    1,
    [
      [120, 102, 72],
      [168, 147, 104],
      [204, 186, 140],
      [224, 210, 168],
    ],
  ],
  [
    12,
    1.1,
    [
      [28, 46, 50],
      [48, 70, 70],
      [78, 94, 82],
      [112, 116, 90],
      [146, 134, 98],
    ],
  ],
];
export const MATERIAL_COUNT = MATERIALS.length;
const RAMPS = MATERIALS.map(([count, dither, keys]) => ({
  dither,
  colours: Array.from({ length: count }, (_, i) => {
    const t = (i / (count - 1)) * (keys.length - 1);
    const k = Math.min(keys.length - 2, Math.floor(t));
    return keys[k].map((v, j) =>
      Math.round(v + (keys[k + 1][j] - v) * (t - k)),
    );
  }),
}));

/** The channel of a splat distribution that draws each material: red is rock, green
 *  pebbles, blue ground and alpha shore. */
const CHANNEL = [2, 2, 1, 0, 3, 3];
/** The side of the square of pixels that one pixel of a distribution covers. */
const BLOCK = 8;

/** The splat distribution of a piece of `size` pixels, RGBA with a pixel for each 8 elmos.
 *  The four of a pixel add up to 255, rounded by the largest remainder with whole numbers
 *  only, as `quantise` in the Rust `splat.rs` does. */
export function distribution(material: Uint8Array, size: number): Uint8Array {
  const across = size / BLOCK;
  const counts = new Uint16Array(across * across * 4);
  material.forEach((m, i) => {
    const x = Math.floor((i % size) / BLOCK);
    const z = Math.floor(i / size / BLOCK);
    counts[(z * across + x) * 4 + CHANNEL[m]]++;
  });
  const out = new Uint8Array(counts.length);
  const pixels = BLOCK * BLOCK;
  for (let at = 0; at < counts.length; at += 4) {
    const parts = [0, 1, 2, 3].map((c) => counts[at + c] * 255);
    for (let c = 0; c < 4; c++) out[at + c] = Math.floor(parts[c] / pixels);
    const missing = 255 - out[at] - out[at + 1] - out[at + 2] - out[at + 3];
    // The sort keeps the earlier of two equal channels first.
    const order = [0, 1, 2, 3].sort(
      (a, b) => (parts[b] % pixels) - (parts[a] % pixels),
    );
    for (const c of order.slice(0, missing)) out[at + c]++;
  }
  return out;
}

export interface Painted {
  rgb: Uint8Array;
  /** The material of each pixel. */
  material: Uint8Array;
}

export function paint(
  set: string,
  id: string,
  shape: Shape,
  patches: readonly number[],
): Painted {
  const n = shape.size;
  const grid = (at: (x: number, z: number) => number) => {
    const out = new Float32Array(n * n);
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) out[z * n + x] = at(x + 0.5, z + 0.5);
    return out;
  };
  // The rise over 4 elmos, from the heights of the tile and of 2 elmos round it.
  const wide = n + 4;
  const round = new Float64Array(wide * wide);
  for (let z = 0; z < wide; z++)
    for (let x = 0; x < wide; x++)
      round[z * wide + x] = shape.height(x - 1.5, z - 1.5);
  const rise = (step: number) =>
    Float32Array.from({ length: n * n }, (_, i) => {
      const at = (Math.floor(i / n) + 2) * wide + (i % n) + 2;
      return (round[at + step] - round[at - step]) / 4;
    });
  const east = rise(2);
  const south = rise(2 * wide);
  const height = Float32Array.from(
    { length: n * n },
    (_, i) => round[(Math.floor(i / n) + 2) * wide + (i % n) + 2],
  );
  const steep = east.map((v, i) => Math.sqrt(v * v + south[i] * south[i]));
  const c: Canvas = {
    set,
    id,
    n,
    sides: shape.sides,
    height,
    steep,
    east,
    south,
    material: new Uint8Array(n * n),
    tone: new Float32Array(n * n),
    rng: rngOf(`${set}/${id}/marks`),
    field: (name, cell, octaves, options) =>
      makeField(set, id, name, n, shape.sides, cell, octaves, options),
  };
  ground(c, shape, grid, patches);
  const g = rngOf(`${set}/${id}/grain`);
  const rgb = new Uint8Array(n * n * 3);
  for (let i = 0; i < n * n; i++) {
    const { colours, dither } = RAMPS[c.material[i]];
    rgb.set(
      colours[
        clamp(
          Math.floor(c.tone[i] * colours.length + (g() - 0.5) * dither),
          0,
          colours.length - 1,
        )
      ],
      i * 3,
    );
  }
  return { rgb, material: c.material };
}

/** The rock of a tile: over 0 in `inside`, and `edge` is how far a pixel is from it, in
 *  elmos. */
interface Band {
  inside: Field;
  edge: Field;
  low: Uint8Array;
}
function band(
  c: Canvas,
  rock: NonNullable<Shape["rock"]>,
  ramp: Field,
  grid: (at: (x: number, z: number) => number) => Field,
  rough: Field,
  slow: Field,
  calm: Field,
  cliff: Field,
): Band {
  const tongue = c.field("tongue", 34, 2);
  const spread = c.field("spread", 58, 2);
  const ledge = c.field("ledge", 40, 2);
  const chip = cells(c, "chip", 12, 1.4, rough, tongue, 2);
  const up = grid(rock.up);
  const half = grid(rock.half);
  const keep = grid(rock.keep);
  const edge = up.map((v, i) => {
    const d = v - 7 * slow[i];
    const wide = half[i];
    const loose = clamp(wide / 50, 0.45, 1) * (1 - 0.72 * cliff[i]);
    const cut =
      Math.max(0, (d > 0 ? tongue[i] : -tongue[i]) - 0.2) * 40 * loose;
    let far =
      Math.max(
        wide + calm[i] * loose * (d > 0 ? -spread[i] : spread[i]) - cut,
        Math.min(wide * 0.6, 14),
      ) - Math.abs(d);
    // Where there is less of the band it breaks up into islands.
    if (keep[i] < 1) far -= (1 - keep[i]) * Math.max(18, 62 - 34 * spread[i]);
    // A shelf of grass inside the wide parts, along the contours.
    const shelf = smooth((ledge[i] + 0.1) / 0.8) * smooth((wide - 42) / 10);
    if (shelf > 0 && cliff[i] < 0.5)
      far = Math.min(
        far,
        Math.abs(d + 9 * spread[i] - 6) - 9 * shelf + 60 * (1 - shelf),
      );
    far -= 260 * ramp[i];
    return cliff[i] > 0 && c.steep[i] > 0.8
      ? Math.max(
          far,
          (c.steep[i] - 0.85) * 80 + 4 * rough[i] - (1 - keep[i]) * 260,
        )
      : far;
  });
  // Each small slab is all rock or none, so the rock ends in the outlines of slabs and
  // leaves some lying loose.
  const within = edge.map((v, i) =>
    mix(
      edge[chip.seat[i]] +
        (chip.own[i] - 0.5) * 20 -
        (chip.crack[i] < 0.7 && v < 8 ? 30 : 0),
      v + (chip.own[i] - 0.5) * 15 + 2.5 * rough[i],
      smooth((cliff[i] - 0.3) / 0.4) * smooth((keep[i] - 0.55) / 0.35),
    ),
  );
  return {
    inside: within,
    edge: edge.map((v) => -v),
    low: Uint8Array.from(up, (v) => (v <= 0 ? 1 : 0)),
  };
}

/** Bare patches on level ground, each with small ones near it. Over 0 inside one. */
function bare(
  c: Canvas,
  rough: Field,
  fine: Field,
  sizes: readonly number[],
): Field {
  const g = rngOf(`${c.set}/${c.id}/bare`);
  const { n } = c;
  const out = new Float32Array(n * n).fill(-9);
  const put = (x: number, z: number, r: number) => {
    const at = pixelAt(c, x, z);
    if (
      !inside(c, x, z, r * 1.5) ||
      c.steep[at] > 0.02 ||
      c.height[at] < LOW - 0.2
    )
      return;
    const [ax, az] = directionOf(g);
    const long = 1 + 0.5 * g();
    for (
      let j = Math.max(0, Math.floor(z - r * 2.2));
      j <= Math.min(n - 1, z + r * 2.2);
      j++
    )
      for (
        let i = Math.max(0, Math.floor(x - r * 2.2));
        i <= Math.min(n - 1, x + r * 2.2);
        i++
      ) {
        const a = ((i - x) * ax + (j - z) * az) / long;
        const b = -(i - x) * az + (j - z) * ax;
        const q = j * n + i;
        out[q] = Math.max(
          out[q],
          1 - Math.sqrt(a * a + b * b) / r + 0.26 * rough[q] + 0.14 * fine[q],
        );
      }
  };
  for (const size of sizes) {
    const rim = size * 1.6 + 20;
    const x = rim + g() * (n - 2 * rim);
    const z = rim + g() * (n - 2 * rim);
    put(x, z, size);
    for (let k = 7 + Math.floor(g() * 7); k > 0; k--) {
      const [a, b] = directionOf(g);
      const d = size * 0.9 + 60 * g() * g() + 5;
      put(x + a * d, z + b * d, 2.5 + 5 * g() * g());
    }
  }
  for (let k = (n * n) / 26000; k > 0; k--)
    put(g() * n, g() * n, 2.5 + 3.5 * g());
  return out;
}

/** Ripples: the contours of a slow field, so they bend every way. They fade in places. */
function ripples(
  c: Canvas,
  rough: Field,
  patch: Field,
  grain: Int8Array,
): Field {
  return c.field("ripple", 90, 2).map((v, i) => {
    const w = v * 7.5 + 0.2 * rough[i];
    const u = w - Math.floor(w);
    const on = clamp(0.55 + 0.6 * patch[i] + 0.25 * rough[i], 0, 1);
    return (
      0.05 *
      on *
      (u < 0.22 && grain[i] < 2 ? -1 : u < 0.5 ? 0.55 : u > 0.85 ? -0.35 : 0)
    );
  });
}

function ground(
  c: Canvas,
  shape: Shape,
  grid: (at: (x: number, z: number) => number) => Field,
  patches: readonly number[],
) {
  const { n, rng: g, height, steep } = c;
  const count = n * n;
  const none = () => new Float32Array(count);
  const patch = c.field("patch", 46, 3, { flat: true });
  const rough = c.field("break", 13, 2);
  const tone = c.field("tone", 24, 2, { flat: true });
  const fine = c.field("fine", 5, 2, { reach: 8 });
  const lean: [Field, Field] = [c.field("wx", 22, 1), c.field("wz", 22, 1)];
  const slow = c.field("slow", 95, 1);
  const edge = c.field("edge", 30, 2);
  const grain = grains(c);
  const ramp = shape.ramp ? grid(shape.ramp) : none();
  const worn = shape.worn ? grid(shape.worn) : none();
  const stony = shape.stony ? grid(shape.stony) : none();
  const holes = bare(c, rough, fine, patches);
  const wetLand = shape.inland !== undefined;
  const inland = shape.inland
    ? grid(shape.inland).map((v, i) => v - 8 * slow[i] - 6 * edge[i])
    : none().fill(999);
  const rippled = wetLand ? ripples(c, rough, patch, grain) : none();
  const rock = shape.rock;
  const cliff = rock?.cliff ? grid(rock.cliff) : none();
  const flank = rock?.flank
    ? grid((x, z) => {
        const up = rock.up(x, z);
        // Its rim wanders, and it thins out over a good way.
        const i = Math.floor(z) * n + Math.floor(x);
        const far =
          (up > 0
            ? (rock.flank?.[1](x, z) ?? 0) - up
            : (rock.flank?.[0](x, z) ?? 0) + up) +
          13 * slow[i] +
          12 * edge[i];
        return clamp((far + 12) / 74, 0, 1);
      })
    : none();
  const slab =
    rock && cliff.some((v) => v < 1)
      ? rockTone(c, false, lean, tone, fine, rough)
      : none();
  const face = cliff.some((v) => v > 0)
    ? rockTone(c, true, lean, tone, fine, rough)
    : none();
  const sheer = cliff.map((v, i) =>
    v > 0.02 && v + 0.12 * rough[i] * (v < 1 ? 1 : 0) > 0.5 ? 1 : 0,
  );
  const stoneTone = slab.map((v, i) => (sheer[i] ? face[i] : v));
  const rocks = rock
    ? band(
        c,
        rock,
        ramp,
        grid,
        rough,
        slow,
        grid((x, z) =>
          rock.lip && shape.stony
            ? 18 - 12 * smooth(Math.min(x, z, n - x, n - z) / 110)
            : 18,
        ),
        cliff,
      )
    : null;
  // The foot of a rise is a little darker and its top a little lighter. All of it is
  // nothing where the ground is dead level at a tile's side, or a faint line shows there.
  const relief = none();
  if (rock?.reach) {
    const up = grid(rock.up);
    const reach = grid(rock.reach);
    for (let i = 0; i < count; i++) {
      const u = 0.5 + up[i] / (2 * reach[i]);
      relief[i] =
        (0.07 * smooth(1 - Math.abs(u - 0.8) / 0.2) -
          0.06 * smooth(1 - Math.abs(u - 0.2) / 0.2)) *
        (1 - 0.7 * ramp[i]);
    }
  } else {
    const wide = blur(height, n, 40);
    const bed = shape.sides.some((side) => side.kind === "bed") ? 1 : 0;
    for (let i = 0; i < count; i++)
      relief[i] =
        clamp((height[i] - wide[i]) * 0.013, -0.13, 0.13) *
        clamp(Math.abs(LOW - height[i]) * 2, 0, 1) *
        (bed ? clamp(Math.abs(height[i] + 48) * 2, 0, 1) : 1);
  }
  // Steep grass is thin and dry, and leans down the hill.
  const thinned = steep.map((v) =>
    wetLand ? 0 : clamp((v - 0.05) / 0.2, 0, 1.2),
  );
  for (let i = 0; i < count; i++) {
    lean[0][i] -= clamp(c.east[i], -0.5, 0.5) * 9;
    lean[1][i] -= clamp(c.south[i], -0.5, 0.5) * 9;
  }

  const base = c.material;
  for (let i = 0; i < count; i++) {
    const ragged = 5 * rough[i] + 3 * fine[i];
    const deep = patch[i] < -1.45 ? -1.45 + (patch[i] + 1.45) * 0.3 : patch[i];
    const p =
      deep + 0.5 * rough[i] + 0.3 * fine[i] - 0.5 * thinned[i] * (1 - ramp[i]);
    let m = holes[i] > 0 ? EARTH : p < -1.45 || holes[i] > -0.45 ? DRY : GRASS;
    if (worn[i] > 0) {
      const w = worn[i] * 2.5 + 0.4 * rough[i] + 0.4 * patch[i] + 0.3 * fine[i];
      if (w > 0.75 && m === GRASS) m = DRY;
      if (w > 1.35) m = EARTH;
    }
    if (flank[i] > 0) {
      const t = flank[i] + 0.17 * patch[i] + 0.13 * rough[i] + 0.08 * fine[i];
      if (t > 0.45 && ramp[i] < 0.5) {
        const q =
          0.75 * patch[i] + 0.55 * rough[i] + 0.4 * fine[i] + 0.3 * edge[i];
        m = q < -0.55 ? EARTH : q < 1.15 ? DRY : m;
      }
    }
    if (rocks && rock) {
      const low = rocks.low[i] === 1;
      const far = rocks.edge[i] + 1.1 * ragged - (low ? 12 : 4) * edge[i];
      if (rock.lip || low) {
        if (far < (low ? 54 : 20) && m === GRASS) m = DRY;
        if (far < (low ? 30 : 6)) m = EARTH;
      }
      if (rocks.inside[i] > 0 && !wetLand) m = ROCK;
    }
    if (wetLand) {
      const d = inland[i] + 0.8 * ragged;
      if (d < 40 && m === GRASS) m = DRY;
      if (d < 30) m = EARTH;
      if (d + 6 * grain[i] < 7)
        m = worn[i] > 0.4 && height[i] > 0 ? EARTH : SAND;
      if (height[i] + 0.5 * rough[i] < -0.6) m = SEABED;
      if (rocks && rocks.inside[i] > 0) m = ROCK;
    }
    base[i] = m;
    const wet = clamp((2.6 - height[i] - 0.8 * rough[i]) / 1.4, 0, 1);
    c.tone[i] =
      relief[i] +
      (m === GRASS
        ? 0.2
        : m === DRY
          ? 0.26
          : m === EARTH
            ? 0.5 +
              0.08 * fine[i] +
              0.05 * tone[i] +
              (wetLand ? 0.3 : holes[i] > 0 || worn[i] > 0 ? 0.08 : 0)
            : m === ROCK
              ? stoneTone[i]
              : m === SAND
                ? 0.64 +
                  0.035 * tone[i] +
                  0.03 * patch[i] +
                  0.05 * grain[i] -
                  0.3 * wet +
                  rippled[i] * (1 - wet) -
                  0.12 * smooth((inland[i] + 22) / 40)
                : 0.9 +
                  0.05 * patch[i] +
                  0.04 * tone[i] +
                  0.038 * grain[i] +
                  1.2 * rippled[i] +
                  height[i] * 0.0165);
  }
  // A cliff gets darker from its lip down to its foot.
  if (rock)
    for (let i = 0; i < count; i++)
      if (sheer[i] && base[i] === ROCK)
        c.tone[i] = Math.max(
          0.03,
          c.tone[i] -
            0.07 +
            0.15 *
              clamp(
                rocks
                  ? (rock.up((i % n) + 0.5, Math.floor(i / n) + 0.5) - 4) / 40
                  : 0,
                -1,
                1,
              ),
        );
  // A cliff has a dark line at its foot and a pale one at its lip.
  if (rocks && sheer.some((v) => v > 0)) {
    const near = blur(
      Float32Array.from(base, (m) => (m === ROCK ? 1 : 0)),
      n,
      2,
    );
    for (let i = 0; i < count; i++) {
      if (!sheer[i] || near[i] <= 0.02 || near[i] >= 0.98) continue;
      const low = rocks.low[i] === 1;
      if (base[i] !== ROCK) {
        if (low && near[i] > 0.12) {
          base[i] = EARTH;
          c.tone[i] = 0.06 + 0.1 * (1 - near[i]);
        }
      } else if (low) c.tone[i] *= 0.35 + 0.4 * near[i];
      else c.tone[i] = Math.max(c.tone[i], 0.4) + 0.2 * (1 - near[i]);
    }
  }
  const first = base.slice();
  const bedTone = c.tone.slice();

  // Crumbs of earth, scree under rock, and stones where the shape asks for them.
  pebbles(c, EARTH, {
    gap: 3.2,
    chance: (i) =>
      first[i] === EARTH
        ? 0.45
        : first[i] === SAND && inland[i] > -24
          ? 0.1
          : 0,
    from: 0.8,
    to: 1.9,
    tone: 0.64,
    shade: 0.35,
  });
  const scree = (i: number) => {
    if (first[i] === ROCK) return 0;
    const asked = stony[i] * clamp(0.75 + 0.35 * edge[i], 0, 1.2);
    if (!rocks) return asked;
    const far = rocks.edge[i];
    if (sheer[i] && rocks.low[i] && far < 9) return 0;
    return (
      Math.max(
        asked,
        rocks.low[i]
          ? clamp(1 - far / 58 + 0.22 * edge[i], 0, 1)
          : rock?.lip
            ? clamp(0.62 - far / 26 + 0.3 * edge[i], 0, 0.6)
            : 0,
      ) *
      (1 - 0.85 * worn[i] * ramp[i])
    );
  };
  if (rocks || shape.stony) {
    for (const [material, under] of [
      [ROCK, false],
      [SEABED, true],
    ] as const)
      for (const [gap, much, from, to] of [
        [8, 0.5, 2.5, 7.5],
        [3.8, 0.7, 0.9, 3.4],
      ])
        pebbles(c, material, {
          gap,
          chance: (i) =>
            (first[i] === SEABED) === under
              ? much * (under ? 0.45 : 1) * scree(i) * scree(i)
              : 0,
          from,
          to,
          tone: (i) => (under ? bedTone[i] + 0.08 : 0.59),
          shade: under ? 0.2 : 0.5,
        });
  }
  if (wetLand) {
    // Weed on the bed: short blades a little darker than what they stand on.
    const weed = (i: number) =>
      clamp((-0.75 - patch[i]) / 0.8, 0, 1) * clamp((-8 - height[i]) / 8, 0, 1);
    for (const pass of [0, 1])
      grass(
        c,
        2.6,
        (i) => first[i] === SEABED && g() < 0.75 * weed(i),
        lean,
        (i, a) => {
          const t = bedTone[i] - 0.05 - 0.09 * weed(i) + 0.05 * pass;
          return {
            material: SEABED,
            root: t - 0.05,
            tip: t + 0.05,
            length: 2 + 3 * a,
          };
        },
      );
  }

  // Blades thin out towards a beach, so single ones stand on the earth and the sand.
  const fringe = (i: number) => wetLand && inland[i] < 46;
  const live = (i: number) => {
    if (!fringe(i)) return first[i] === GRASS;
    const t = clamp((inland[i] + 2) / 48, 0, 1);
    return (
      first[i] !== SEABED &&
      inland[i] > -4 &&
      (worn[i] < 0.4 || g() < 0.3) &&
      g() < 0.03 + 0.75 * t * t * t
    );
  };
  const dry = (i: number) => {
    if (fringe(i)) {
      const t = clamp((inland[i] + 14) / 50, 0, 1);
      return first[i] !== SEABED && g() < 0.3 * t * t;
    }
    if (first[i] !== EARTH) return first[i] === DRY;
    return (
      (holes[i] > 0 && g() < 0.2) ||
      (worn[i] > 0.05 && g() < 0.05 + 0.3 * Math.max(0, 1 - worn[i])) ||
      (flank[i] > 0.2 && !(sheer[i] && c.tone[i] < 0.2) && g() < 0.13)
    );
  };
  for (const pass of [0, 1, 2]) {
    grass(c, 2.3, live, lean, (i, a, b) => {
      const t =
        0.3 +
        0.12 * pass +
        0.055 * tone[i] +
        (a - 0.5) * 0.2 +
        relief[i] -
        0.05 * thinned[i];
      return {
        material: b < 0.13 + 0.16 * thinned[i] ? DRY : GRASS,
        root: t - 0.2,
        tip: t + 0.12,
        length: 2 + 4 * a,
      };
    });
    grass(c, 2.6, dry, lean, (i, a, b) => {
      const t =
        0.3 + 0.12 * pass + 0.05 * tone[i] + (a - 0.5) * 0.24 + relief[i];
      return {
        material: b < 0.36 ? GRASS : DRY,
        root: t - 0.2,
        tip: t + 0.16,
        length: 2 + 4 * a,
      };
    });
  }
  // Tufts of grass break the larger bare patches.
  scatter(c, 7, (x, z) => {
    const i = pixelAt(c, x, z);
    if (
      (holes[i] > 0.12 || (worn[i] > 0.3 && !wetLand)) &&
      first[i] === EARTH &&
      g() < 0.3
    )
      sprig(c, x, z, 1.6 + 2 * g(), () => (g() < 0.45 ? DRY : GRASS));
  });
  if (rocks)
    scatter(c, 9, (x, z) => {
      const i = pixelAt(c, x, z);
      if (
        first[i] === ROCK &&
        !sheer[i] &&
        !wetLand &&
        stoneTone[i] < 0.3 &&
        g() < 0.3
      )
        tuft(c, x, z, 2 + 2 * g(), g() < 0.5 ? DRY : GRASS);
    });
  if (wetLand) {
    scatter(c, 8, (x, z) => {
      const i = pixelAt(c, x, z);
      const d = inland[i];
      if (
        d < -22 ||
        d > 26 ||
        first[i] === SEABED ||
        patch[i] > 0.9 ||
        g() > 0.3 * smooth((d + 22) / 30)
      )
        return;
      sprig(c, x, z, 2 + 2.6 * g(), () => (g() < 0.8 ? DRY : GRASS));
    });
    pebbles(c, ROCK, {
      gap: 7,
      chance: (i) => (first[i] === SAND ? 0.05 : 0),
      from: 0.9,
      to: 4,
      tone: 0.5,
      shade: 0.5,
    });
    // Stones on the bed are nearly as dark as the bed where it is deep.
    pebbles(c, SEABED, {
      gap: 7,
      chance: (i) => (first[i] === SEABED ? 0.04 : 0),
      from: 0.9,
      to: 4,
      tone: (i) => bedTone[i] + 0.05 + 0.1 * clamp(1 + height[i] / 30, 0, 1),
      shade: 0.35,
    });
  }
}
