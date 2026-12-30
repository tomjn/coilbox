/**
 * The shapes of the brush that sculpts the ground (issue #7355). Each is a square of amounts
 * from 0 to 1, over twice the radius each way. The crest of a ridge and the like run from west
 * to east, which is along the drag when a shape follows that.
 *
 * An author loads further shapes from pictures. One of those is named by its `id`, and its
 * amounts are here once its picture has been read, which `useBrushShapes.ts` does.
 */

import { fractalNoise } from "@/conquest/noise";

/** The amounts along a side of a shape, the first and the last on its edges. */
export const SHAPE_SIDE = 256;

export const SHAPES = [
  "round",
  "mesa",
  "crater",
  "ridge",
  "terraces",
  "dunes",
  "channels",
  "rock",
] as const;
export type BuiltInShape = (typeof SHAPES)[number];
/** With the one that sets flat ground at once (issue #7467), which `deckBrush.ts` works out. It
 *  only sculpts. */
export const SCULPT_SHAPES = [...SHAPES, "deck"] as const;
/** One of coilbox's own, or the `id` of a loaded one. */
export type ShapeName = (typeof SCULPT_SHAPES)[number] | (string & {});

/** The shapes of a brush that paints. Disc has a hard edge. */
export const PAINT_SHAPES = ["disc", ...SHAPES] as const;
export type BuiltInPaintShape = (typeof PAINT_SHAPES)[number];
export type PaintShape = BuiltInPaintShape | "deck" | (string & {});

/** Whether a name is that of a loaded shape. */
export const isLoaded = (name: string) => /^[0-9a-f]{32,64}$/.test(name);

/**
 * The shape that a saved name stands for: one of these, or a loaded one. A loaded one is kept
 * while the list of them is not there. Any other name is the first of these.
 */
export const asShapeOf = <T extends string>(
  shapes: readonly [T, ...T[]],
  name: string,
  list: readonly { id: string }[] | null = null,
): T | (string & {}) =>
  shapes.find((one) => one === name) ??
  (isLoaded(name) && (list === null || list.some(({ id }) => id === name))
    ? name
    : shapes[0]);

export const asShape = (
  name: string,
  list: readonly { id: string }[] | null = null,
): ShapeName => asShapeOf(SCULPT_SHAPES, name, list);

/** Whether a brush is the same all round, so that it has no angle and is not put down as
 *  stamps. */
export const isRound = (shape: PaintShape): shape is "disc" | "round" =>
  shape === "disc" || shape === "round";

/** Whether a brush is put down as stamps, each at an angle. */
export const isStamped = (shape: PaintShape) =>
  !isRound(shape) && shape !== "deck";

/** From 0 at `from` to 1 at `to`, level at both. */
function smooth(from: number, to: number, at: number) {
  const t = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Noise from about -1 to 1. */
const noise = (x: number, y: number, seed: number, octaves = 3) =>
  2 * fractalNoise(x, y, seed, octaves) - 1;

/** The amount at a place from -1 to 1 each way, and how far that is from the middle. */
type Formula = (u: number, v: number, away: number) => number;

const mesa: Formula = (u, v, away) => {
  const out = away * (1 + 0.45 * noise(u * 2.5, v * 2.5, 11));
  const cliff = 1 - smooth(0.6, 0.72, out);
  // What fell off the cliff lies at its foot.
  const foot = 1 - smooth(0.55, 0.95, out);
  return 0.72 * cliff + 0.28 * foot;
};

const crater: Formula = (u, v, away) => {
  const rim = 0.6;
  const out = away * (1 + 0.12 * noise(u * 2, v * 2, 23));
  const top = 0.92 + 0.16 * noise(u * 3, v * 3, 29);
  if (out < rim) return 0.1 + (top - 0.1) * smooth(0.25, rim, out);
  const down = Math.max(0, (1 - out) / (1 - rim));
  return top * down * down;
};

const ridge: Formula = (u, v) => {
  // Ridges that lie half a radius on from each other add up to one of an even height.
  const along = 1 - Math.sin(Math.max(0, Math.abs(u) - 0.5) * Math.PI) ** 2;
  const crest = 0.05 * Math.sin(u * Math.PI * 2) + 0.06 * noise(u * 5, 3, 31);
  const side = v - crest;
  // The spurs run down from the crest on both sides.
  const spur = noise(u * 4 + (side > 0 ? 9 : 0), side * 1.5, 37, 1);
  const width = 0.5 + 0.13 * spur;
  const down = Math.max(0, 1 - Math.abs(side) / width);
  return along * down ** 1.4 * (1 + 0.12 * noise(u * 5, v * 3, 41, 2));
};

const terraces: Formula = (u, v, away) => {
  const steps = 4;
  const out = Math.hypot(u - 0.14, v + 0.08);
  const up = 1.32 - out * (1.55 + 0.4 * noise(u * 2, v * 2, 43, 2));
  const at = steps * Math.min(1, Math.max(0, Math.min(up, 5 * (1 - away))));
  const step = Math.min(steps - 1, Math.floor(at));
  // A tread that rises a little, and then a steep riser.
  const part = at - step;
  return (step + 0.12 * part + 0.88 * smooth(0.6, 1, part)) / steps;
};

const dunes: Formula = (u, v) => {
  const bend = 0.09 * Math.sin(v * 3.4 + 0.6) + 0.13 * noise(1, v * 3, 53, 2);
  const waves = (u + bend) * 2.2 + 10;
  const wave = waves - Math.floor(waves);
  // The wind blows sand up the long side, and it slides down the short one.
  const rise = wave < 0.72 ? wave / 0.72 : (1 - wave) / 0.28;
  const crest = 0.72 + 0.35 * noise(Math.floor(waves) * 7, v * 2.5, 59, 2);
  return 0.12 + 0.88 * smooth(0, 1, rise) * crest;
};

const channels: Formula = (u, v) => {
  // Two bends to a radius, so that shapes half a radius apart have one bed.
  const mainAt = (at: number) => 0.07 * Math.sin(at * Math.PI * 4);
  let apart = Math.abs(v - mainAt(u)) / 0.1;
  for (const [from, slope, width] of [
    [0.5, 0.9, 0.07],
    [0.05, -0.95, 0.075],
    [-0.4, 0.85, 0.06],
  ]) {
    // Each runs into the main one at `from`.
    const back = Math.max(0, from - u);
    const bed = mainAt(from) + slope * back + 0.05 * Math.sin(back * 9);
    // A slanted bed is nearer than it is far up and down.
    const near = Math.abs(v - bed) * Math.SQRT1_2;
    apart = Math.min(apart, Math.hypot(near, Math.max(0, u - from)) / width);
  }
  return (0.9 + 0.12 * noise(u * 3, v * 3, 61)) * smooth(0.35, 1.9, apart);
};

/** The blocks of Rock from its middle to its edge. */
const CELLS = 2.4;
const rock: Formula = (u, v) => {
  // Turned, or its rows of blocks would lie along the edges of the shape.
  const x = CELLS * (0.8 * u - 0.6 * v) + 0.25 * noise(u * 2, v * 2, 89, 2);
  const y = CELLS * (0.6 * u + 0.8 * v) + 0.25 * noise(u * 2, v * 2, 97, 2);
  let [first, second] = [9, 9];
  let height = 0;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++)
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const any = (seed: number) => fractalNoise(i, j, seed, 1);
      const dx = x - (i + any(67));
      const dy = y - (j + any(71));
      const far = Math.hypot(dx, dy);
      if (far >= first) {
        second = Math.min(second, far);
        continue;
      }
      [first, second] = [far, first];
      // Each block ends at a height of its own and leans its own way.
      const out = Math.hypot(x - dx, y - dy) / CELLS;
      height =
        (1 - 0.7 * out) * (0.45 + 0.55 * any(73)) +
        0.35 * (dx * (any(79) - 0.5) + dy * (any(83) - 0.5));
    }
  const crack = smooth(0.02, 0.17, second - first);
  return Math.max(0.15, height) * (0.6 + 0.4 * crack);
};

/** Each with where it starts to fade out towards the edge. */
const FORMULAS: Record<Exclude<BuiltInShape, "round">, [Formula, number]> = {
  mesa: [mesa, 0.85],
  crater: [crater, 0.85],
  ridge: [ridge, 0.85],
  terraces: [terraces, 0.95],
  dunes: [dunes, 0.55],
  channels: [channels, 0.6],
  rock: [rock, 0.8],
};

/** What Round is of its middle at a share of the radius, squared. */
export const roundAmount = (awaySquared: number) => {
  const share = 1 - awaySquared;
  return share * share;
};

function make(name: PaintShape): Float32Array {
  const amounts = new Float32Array(SHAPE_SIDE * SHAPE_SIDE);
  if (name === "deck") return amounts.fill(1);
  const place = (n: number) => (2 * n) / (SHAPE_SIDE - 1) - 1;
  let most = 0;
  for (let z = 0; z < SHAPE_SIDE; z++)
    for (let x = 0; x < SHAPE_SIDE; x++) {
      const [u, v] = [place(x), place(z)];
      const away = Math.hypot(u, v);
      if (away >= 1) continue;
      let amount = roundAmount(away * away);
      if (name === "disc") amount = 1;
      else if (name !== "round") {
        const [formula, fades] = FORMULAS[name as keyof typeof FORMULAS];
        amount = formula(u, v, away) * (1 - smooth(fades, 1, away));
      }
      amounts[z * SHAPE_SIDE + x] = Math.max(0, amount);
      most = Math.max(most, amounts[z * SHAPE_SIDE + x]);
    }
  return amounts.map((amount) => amount / most);
}

const made = new Map<PaintShape, Float32Array>();
const outlines = new Map<PaintShape, number[]>();

/** Takes the amounts of a loaded shape, which its picture was read for. */
export function keepShape(id: string, amounts: Float32Array) {
  made.set(id, amounts);
  outlines.delete(id);
}

/** Whether the amounts of a shape are there, so that a stroke can start with it. */
export const isRead = (name: PaintShape) => !isLoaded(name) || made.has(name);

/** The amounts of a shape, row by row from the north. A loaded one that has not been read
 *  answers those of Round. */
export function amountsOf(name: PaintShape): Float32Array {
  const amounts = made.get(name);
  if (amounts) return amounts;
  if (isLoaded(name)) return amountsOf("round");
  const own = make(name);
  made.set(name, own);
  return own;
}

/** The amount at a place from -1 to 1 each way, between the four nearest. */
export function amountAt(amounts: Float32Array, u: number, v: number): number {
  const x = ((u + 1) / 2) * (SHAPE_SIDE - 1);
  const z = ((v + 1) / 2) * (SHAPE_SIDE - 1);
  if (!(x >= 0 && z >= 0 && x <= SHAPE_SIDE - 1 && z <= SHAPE_SIDE - 1))
    return 0;
  const west = Math.min(SHAPE_SIDE - 2, Math.floor(x));
  const north = Math.min(SHAPE_SIDE - 2, Math.floor(z));
  const first = north * SHAPE_SIDE + west;
  const along = (from: number) =>
    amounts[from] + (amounts[from + 1] - amounts[from]) * (x - west);
  const top = along(first);
  return top + (along(first + SHAPE_SIDE) - top) * (z - north);
}

/** The amount at the line that shows where a shape is. */
const OUTLINE = 0.05;
/** The squares along a side that the line is worked out in. */
const OUTLINE_SQUARES = 48;

/**
 * The line round what a shape works on, as pieces of two places each: x and z of one end and
 * then of the other, from -1 to 1.
 */
function outline(amounts: Float32Array): number[] {
  const pieces: number[] = [];
  const place = (n: number) => (2 * n) / OUTLINE_SQUARES - 1;
  const over = (x: number, z: number) =>
    amountAt(amounts, place(x), place(z)) - OUTLINE;
  for (let z = 0; z < OUTLINE_SQUARES; z++)
    for (let x = 0; x < OUTLINE_SQUARES; x++) {
      const corners = [
        [x, z],
        [x + 1, z],
        [x + 1, z + 1],
        [x, z + 1],
      ].map(([x, z]) => ({ x: place(x), z: place(z), over: over(x, z) }));
      const crossings: number[][] = [];
      for (const [n, a] of corners.entries()) {
        const b = corners[(n + 1) % 4];
        if (a.over > 0 === b.over > 0) continue;
        const share = a.over / (a.over - b.over);
        crossings.push([a.x + (b.x - a.x) * share, a.z + (b.z - a.z) * share]);
      }
      // Two, or four where only opposite corners are over it.
      for (let n = 0; n < crossings.length; n += 2)
        pieces.push(...crossings[n], ...crossings[n + 1]);
    }
  // A picture can be over it right at its edge, where the line has no other place to run.
  const last = OUTLINE_SQUARES;
  for (const [x, z, dx, dz] of [
    [0, 0, 1, 0],
    [last, 0, 0, 1],
    [last, last, -1, 0],
    [0, last, 0, -1],
  ])
    for (let n = 0; n < last; n++) {
      const a = over(x + dx * n, z + dz * n);
      const b = over(x + dx * (n + 1), z + dz * (n + 1));
      if (a <= 0 && b <= 0) continue;
      const from = a > 0 ? 0 : a / (a - b);
      const to = b > 0 ? 1 : a / (a - b);
      for (const share of [n + from, n + to])
        pieces.push(place(x + dx * share), place(z + dz * share));
    }
  return pieces;
}

/** The {@link outline} of a shape, worked out once. */
export function outlineOf(name: PaintShape): number[] {
  if (!isRead(name)) return outlineOf("round");
  const pieces = outlines.get(name) ?? outline(amountsOf(name));
  outlines.set(name, pieces);
  return pieces;
}
