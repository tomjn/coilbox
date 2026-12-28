/**
 * What the pictures of coilbox's own tiles are held to. `scripts/build-own-tiles.ts` measures
 * the whole set each time it makes it, and `paint.test.ts` a few pieces, because all of them
 * take too long for the test suite.
 */

import { strToU8 } from "fflate";
import type { SideKind } from "./field";
import { DRY, distribution, GRASS, MATERIAL_COUNT } from "./paint";
import type { Piece } from "./pieces";
import { type MadePiece, tileSet } from "./set";

export interface Measure {
  what: string;
  worst: number;
  /** `worst` has to be under this. */
  limit: number;
  /** Which pieces are the worst, where that is known. */
  where?: string;
}

type Rgb = [number, number, number];
const GRASSES = [GRASS, DRY];

const spread = (values: readonly number[]) =>
  Math.max(...values) - Math.min(...values);

/** How many colours the pictures have between them. */
function colours(made: readonly MadePiece[]): Measure {
  const seen = new Set<number>();
  for (const { painted } of made)
    for (let i = 0; i < painted.rgb.length; i += 3)
      seen.add(
        (painted.rgb[i] << 16) | (painted.rgb[i + 1] << 8) | painted.rgb[i + 2],
      );
  return { what: "colours in the set", worst: seen.size, limit: 65 };
}

interface Strip {
  id: string;
  means: Rgb[];
}

/** The colour along each side of each piece, 16 pixels at a time and 8 deep, read from the
 *  profile's first end. Turning or mirroring a tile only changes which end is read first, so
 *  a kind that is the same from both ends has each side twice. */
function strips(made: readonly MadePiece[]): Map<SideKind, Strip[]> {
  const out = new Map<SideKind, Strip[]>();
  for (const { piece, shape, painted } of made) {
    const n = piece.size;
    const at = [
      (s: number, d: number) => d * n + s,
      (s: number, d: number) => (n - 1 - d) * n + s,
      (s: number, d: number) => s * n + d,
      (s: number, d: number) => s * n + n - 1 - d,
    ];
    shape.sides.forEach(({ kind, flip }, k) => {
      const means = Array.from({ length: n / 16 }, (_, cell): Rgb => {
        const sum: Rgb = [0, 0, 0];
        for (let s = cell * 16; s < cell * 16 + 16; s++)
          for (let d = 0; d < 8; d++)
            for (let c = 0; c < 3; c++)
              sum[c] += painted.rgb[at[k](s, d) * 3 + c];
        return [sum[0] / 128, sum[1] / 128, sum[2] / 128];
      });
      const all = out.get(kind) ?? [];
      out.set(kind, all);
      const add = (part: Rgb[]) => all.push({ id: piece.id, means: part });
      if (flip) means.reverse();
      if (kind !== "level") {
        add(means);
        if (kind === "bed" || kind === "river") add([...means].reverse());
        return;
      }
      // A level side is the same every 256 elmos, so that a small tile fits a large one.
      for (let from = 0; from < means.length; from += 16) {
        const part = means.slice(from, from + 16);
        add(part);
        add([...part].reverse());
      }
    });
  }
  return out;
}

/** The worst difference in colour between two sides that fit, as `tileBlend.ts` measures a
 *  join but over 128 pixels at a time. */
function join(kind: SideKind, sides: readonly Strip[]): Measure {
  let worst = 0;
  let where = "";
  for (const [n, a] of sides.entries())
    for (const b of sides.slice(n + 1))
      for (let from = 0; from < a.means.length; from += 8) {
        let off = 0;
        for (let i = from; i < from + 8; i++)
          off +=
            Math.max(
              Math.abs(a.means[i][0] - b.means[i][0]),
              Math.abs(a.means[i][1] - b.means[i][1]),
              Math.abs(a.means[i][2] - b.means[i][2]),
            ) / 8;
        if (off > worst) {
          worst = off;
          where = `${a.id} and ${b.id}`;
        }
      }
  return { what: `colour across a ${kind} side`, worst, limit: 15, where };
}

/** The spread of the mean tone of the level sides. A relief that does not end at a side
 *  draws a line there, at the foot of a slope. */
function levelTone(sides: readonly Strip[]): Measure {
  const tones = sides.map(
    ({ means }) =>
      means.reduce((sum, [r, g, b]) => sum + (r + g + b) / 3, 0) / means.length,
  );
  // It was 5.2 when the set was made.
  return { what: "tone of the level sides", worst: spread(tones), limit: 6 };
}

/** The spread of the mean colour of grass. A level tile with darker grass than the others
 *  makes a chessboard of a field. */
function grass(made: readonly MadePiece[]): Measure {
  const means = made
    .filter(({ piece }) => piece.kind === "level")
    .map(({ painted: { rgb, material } }) => {
      const sum: Rgb = [0, 0, 0];
      let count = 0;
      material.forEach((m, i) => {
        if (!GRASSES.includes(m)) return;
        count++;
        for (let c = 0; c < 3; c++) sum[c] += rgb[i * 3 + c];
      });
      return sum.map((part) => part / count);
    });
  const worst = Math.max(
    ...[0, 1, 2].map((c) => spread(means.map((mean) => mean[c]))),
  );
  return { what: "grass of the level tiles", worst, limit: 2 };
}

/** How much brighter grass is that falls one way than grass that falls the other. A picture
 *  with light painted in cannot be turned. */
function light(made: readonly MadePiece[], step: "east" | "south"): Measure {
  // Pieces with ground that falls every way.
  const round = made.filter(({ piece: { id } }) =>
    /^(hill|ridge|crater|pond|plateau)/.test(id),
  );
  const [rising, falling] = [1, -1].map((way) => {
    const sum = new Array(MATERIAL_COUNT).fill(0);
    const count = new Array(MATERIAL_COUNT).fill(0);
    for (const { piece, painted, samples } of round) {
      const n = piece.size;
      const w = n / 8 + 1;
      painted.material.forEach((m, i) => {
        const at = Math.floor(i / n / 8) * w + Math.floor((i % n) / 8);
        const rise = samples[at + (step === "east" ? 1 : w)] - samples[at];
        // A rise of 0.08, in 256ths of an elmo over 8 elmos.
        if (rise * way < 164) return;
        count[m]++;
        for (let c = 0; c < 3; c++) sum[m] += painted.rgb[i * 3 + c] / 3;
      });
    }
    return sum.map((part, m) => part / count[m]);
  });
  const worst = Math.max(
    ...GRASSES.map((m) => Math.abs(rising[m] - falling[m])),
  );
  return { what: `light from the ${step}`, worst, limit: 2 };
}

/** Measures `made`, which can be some of the pieces. Light needs the whole set, because a few
 *  round pieces are not enough grass to tell. */
export function measure(made: readonly MadePiece[], whole: boolean): Measure[] {
  const sides = strips(made);
  return [
    colours(made),
    ...[...sides].map(([kind, all]) => join(kind, all)),
    levelTone(sides.get("level") ?? []),
    grass(made),
    ...(whole ? [light(made, "east"), light(made, "south")] : []),
  ];
}

/** FNV-1a over raw bytes. */
export function hash(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++)
    h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** A piece's line in `fixtures/hashes.txt`. */
export const hashLine = ({ piece, painted, samples }: MadePiece) =>
  `${piece.id} heights ${hash(new Uint8Array(samples.buffer))} pixels ${hash(painted.rgb)} distribution ${hash(distribution(painted.material, piece.size))}`;

/** The two pieces that a Rust test in `tile_set.rs` reads, as the files of a set of their
 *  own. `pictures` has the files of at least those two. */
export function smallSet(
  pieces: readonly Piece[],
  pictures: Record<string, Uint8Array>,
): Record<string, Uint8Array> {
  const two = pieces.filter(({ size }) => size === 256).slice(0, 2);
  const out: Record<string, Uint8Array> = {
    "tileset.json": strToU8(`${JSON.stringify(tileSet(two), null, 2)}\n`),
  };
  for (const { id } of two)
    for (const name of [
      `${id}.png`,
      `${id}.height.png`,
      `${id}.distribution.png`,
    ])
      out[name] = pictures[name];
  return out;
}
