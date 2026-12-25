/**
 * Draws the two pictures that Compile and the 3D view paint a sea floor with (issue #6687),
 * from noise alone. Both repeat, and one pixel is one elmo.
 *
 * - `lava-floor.png` is a mottle from dark red to orange. Its mean is the colour of
 *   Barathrum's sea in `worlds.ts`. How much its brightness varies at 1, 4, 16 and 64
 *   pixels is close to the 0.29, 0.18, 0.11 and 0.06 of Total Annihilation's lava.
 * - `sea-speckle.png` is grey, with every value from 1 to 255 as likely as the others.
 *
 * Run: node scripts/build-sea-floor.mjs
 */

import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const OUT = new URL("../shared/sea-floor/", import.meta.url);
const LAVA = [178, 28, 0];

let seed = 6687;
/** From 0 to 1, the same each time. */
function random() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}

function png(name, side, pixels, palette) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(data.length, 0);
    ends.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, palette ? 3 : 0], 8);
  const rows = Buffer.alloc(side * (side + 1));
  for (let y = 0; y < side; y++)
    rows.set(pixels.subarray(y * side, (y + 1) * side), y * (side + 1) + 1);
  const file = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    ...(palette ? [chunk("PLTE", Buffer.from(palette.flat()))] : []),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  writeFileSync(new URL(name, OUT), file);
  console.log(name, file.length, "bytes");
}

/** Smooth noise of `cells` by `cells`, whose edges meet, with a mean of 0 and a spread of 1. */
function noise(side, cells) {
  const grid = Float64Array.from({ length: cells * cells }, random);
  const cubic = (p, t) =>
    p[1] +
    0.5 *
      t *
      (p[2] -
        p[0] +
        t *
          (2 * p[0] -
            5 * p[1] +
            4 * p[2] -
            p[3] +
            t * (3 * (p[1] - p[2]) + p[3] - p[0])));
  const out = new Float64Array(side * side);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const [u, v] = [(x * cells) / side, (y * cells) / side];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const rows = [-1, 0, 1, 2].map((down) => {
        const row = ((j + down + cells) % cells) * cells;
        const near = [-1, 0, 1, 2].map(
          (n) => grid[row + ((i + n + cells) % cells)],
        );
        return cubic(near, u - i);
      });
      out[y * side + x] = cubic(rows, v - j);
    }
  const mean = out.reduce((a, b) => a + b, 0) / out.length;
  const spread = Math.sqrt(
    out.reduce((a, b) => a + (b - mean) ** 2, 0) / out.length,
  );
  return out.map((value) => (value - mean) / spread);
}

{
  const side = 512;
  const parts = [
    [9, 0.034],
    [16, 0.042],
    [37, 0.07],
    [64, 0.066],
    [128, 0.085],
    [170, 0.075],
    [512, 0.165],
  ].map(([cells, much]) => [noise(side, cells), much]);
  const heat = Float64Array.from({ length: side * side }, (_, at) =>
    parts.reduce((sum, [part, much]) => sum + part[at] * much, 0),
  );
  // From the darkest to the brightest that is drawn.
  const [low, high] = [-0.75, 0.75];
  const pixels = Uint8Array.from(heat, (value) =>
    Math.round(
      ((Math.min(high, Math.max(low, value)) - low) / (high - low)) * 255,
    ),
  );
  const count = new Array(256).fill(0);
  for (const value of pixels) count[value]++;
  const ramp = [
    [-0.75, [62, 3, 0]],
    [-0.25, [130, 11, 0]],
    [0, [182, 21, 0]],
    [0.3, [226, 50, 0]],
    [0.75, [252, 112, 0]],
  ];
  const at = (value) => {
    const next = Math.max(
      1,
      ramp.findIndex(([to]) => value <= to),
    );
    const [[a, from], [b, to]] = [ramp[next - 1], ramp[next]];
    return from.map(
      (part, c) => part + ((to[c] - part) * (value - a)) / (b - a),
    );
  };
  let palette = count.map((_, n) => at(low + (n / 255) * (high - low)));
  // The mean is brought to that of the world.
  for (let round = 0; round < 50; round++) {
    const mean = [0, 1, 2].map(
      (c) =>
        palette.reduce((sum, colour, n) => sum + colour[c] * count[n], 0) /
        pixels.length,
    );
    palette = palette.map((colour) =>
      colour.map((part, c) =>
        Math.min(255, Math.max(0, part * (mean[c] ? LAVA[c] / mean[c] : 1))),
      ),
    );
  }
  palette = palette.map((colour) => colour.map(Math.round));
  png("lava-floor.png", side, pixels, palette);
}

{
  const side = 128;
  // Shuffled, so that each value is there as often as the others.
  const pixels = Uint8Array.from(
    { length: side * side },
    (_, n) => 1 + Math.floor((n * 255) / side ** 2),
  );
  for (let n = pixels.length - 1; n > 0; n--) {
    const other = Math.floor(random() * (n + 1));
    [pixels[n], pixels[other]] = [pixels[other], pixels[n]];
  }
  png("sea-speckle.png", side, pixels);
}
