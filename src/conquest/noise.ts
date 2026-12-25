/**
 * The noise that generated land is made of. It has a file of its own, with no translated
 * text in what it imports, so that a script can load it without the lingui plugin.
 *
 * The rules at the top of `terrainGen.ts` hold here: only operations that give the same
 * number on every computer.
 */

/** A lattice point's value in [0, 1), from integer mixing alone. */
function lattice(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smoothed value noise at a point given in lattice cells, in [0, 1). */
function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = lattice(ix, iy, seed);
  const b = lattice(ix + 1, iy, seed);
  const c = lattice(ix, iy + 1, seed);
  const d = lattice(ix + 1, iy + 1, seed);
  const top = a + (b - a) * sx;
  return top + (c + (d - c) * sx - top) * sy;
}

/**
 * Octaves of value noise at a point given in lattice cells of the coarsest
 * octave, each finer octave at twice the frequency and half the weight. The
 * result is in [0, 1) and bunches around the middle.
 *
 * Value noise lines its features up with its lattice, which shows as straight
 * coasts running across and down the map. So every octave turns its lattice a
 * further step, by the angle of a 3, 4, 5 triangle, whose cosine and sine are
 * the plain fractions 0.8 and 0.6.
 */
export function fractalNoise(
  x: number,
  y: number,
  seed: number,
  octaves: number,
): number {
  let sum = 0;
  let total = 0;
  let weight = 1;
  let px = x;
  let py = y;
  for (let o = 0; o < octaves; o++) {
    const rx = 0.8 * px - 0.6 * py;
    const ry = 0.6 * px + 0.8 * py;
    sum += weight * valueNoise(rx, ry, seed + o * 7919);
    total += weight;
    weight /= 2;
    px = rx * 2;
    py = ry * 2;
  }
  return sum / total;
}
