/**
 * The files of coilbox's own temperate tile set, as `docs/reference/terrain-tiles.md`
 * describes them. The PNGs and the zip are packed by fflate and not by the runtime's
 * zlib, because Bun's and Node's pack the same bytes differently.
 */

import { strToU8, zipSync, zlibSync } from "fflate";
import type { SideKind } from "./field";
import { distribution, type Painted, paint } from "./paint";
import { type Piece, SET_ID, SET_NAME } from "./pieces";
import { BED, LOW, type Shape, shapeOf } from "./shape";

export { SET_ID };
/** The file that makes a folder a tile set. */
export const SET_FILE = "tileset.json";
/** What the tray shows as the licence. `LICENCE.txt` beside this file has its text. */
export const LICENCE = "CC0 1.0";
/** The file in the set with the text of its licence. */
export const LICENCE_FILE = "LICENCE.txt";
/** What the noise of every piece starts from. Another word gives another set. */
const SEED = "coilbox-temperate";

/** A sample is a 256th of an elmo, so the levels of the ground are whole samples and a tile
 *  that is raised by a storey fits exactly. 0 is this height. */
const FLOOR = -64;
const STEP = 1 / 256;
const CEILING = FLOOR + 65535 * STEP;

export interface MadePiece {
  piece: Piece;
  shape: Shape;
  painted: Painted;
  /** The heights as they are stored, row by row from the north west. */
  samples: Uint16Array;
}

export const shapeOfPiece = ({ id, kind, size }: Piece) =>
  shapeOf(SEED, id, kind, size);

/** A sample for each 8 elmos of a piece, and one for its far edge. */
export function heightSamples(piece: Piece): Uint16Array {
  const { height } = shapeOfPiece(piece);
  const across = piece.size / 8 + 1;
  return Uint16Array.from({ length: across * across }, (_, i) => {
    const at = height((i % across) * 8, Math.floor(i / across) * 8);
    const sample = Math.floor((at - FLOOR) / STEP + 0.5);
    if (sample < 0 || sample > 65535)
      throw new Error(`${piece.id} has a height of ${at}`);
    return sample;
  });
}

export function makePiece(piece: Piece): MadePiece {
  const shape = shapeOfPiece(piece);
  const painted = paint(SEED, piece.id, shape, piece.patches);
  return { piece, shape, painted, samples: heightSamples(piece) };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function chunk(kind: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(strToU8(kind), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++)
    crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
  view.setUint32(data.length + 8, ~crc >>> 0);
  return out;
}

/** PNG's Paeth filter: each byte less the best guess from those to its left and above, which
 *  `bytes` has at `-step`, `-row` and `-row - step`. */
function paeth(
  bytes: Uint8Array,
  row: number,
  step: number,
  to: Uint8Array,
): void {
  for (let i = 0; i < bytes.length; i++) {
    const x = i % row;
    const left = x >= step ? bytes[i - step] : 0;
    const up = i >= row ? bytes[i - row] : 0;
    const corner = x >= step && i >= row ? bytes[i - row - step] : 0;
    const a = Math.abs(up - corner);
    const b = Math.abs(left - corner);
    const c = Math.abs(left + up - 2 * corner);
    const guess = a <= b && a <= c ? left : b <= c ? up : corner;
    if (x === 0) to[i + i / row] = 4;
    to[i + Math.floor(i / row) + 1] = bytes[i] - guess;
  }
}

/** An 8 bit RGB or RGBA PNG, or a 16 bit grey one. `smooth` is for an 8 bit picture with
 *  few speckles, which it makes smaller. */
export function png(
  width: number,
  height: number,
  pixels: Uint8Array | Uint16Array,
  smooth = false,
): Uint8Array {
  const grey = pixels instanceof Uint16Array;
  const channels = grey ? 1 : pixels.length / (width * height);
  const across = width * (grey ? 2 : channels);
  // Each row starts with a byte that names its filter. 0 is none, which is best for speckle.
  const rows = new Uint8Array((across + 1) * height);
  const view = new DataView(rows.buffer);
  if (smooth && !grey) paeth(pixels, across, channels, rows);
  for (let y = 0; y < height && (grey || !smooth); y++) {
    const at = y * (across + 1) + 1;
    if (grey)
      for (let x = 0; x < width; x++)
        view.setUint16(at + 2 * x, pixels[y * width + x]);
    else rows.set(pixels.subarray(y * across, (y + 1) * across), at);
  }
  const head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, width);
  new DataView(head.buffer).setUint32(4, height);
  // The kinds of PNG: 0 is grey, 2 RGB and 6 RGBA.
  head.set([grey ? 16 : 8, grey ? 0 : channels === 4 ? 6 : 2], 8);
  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk("IHDR", head),
    chunk("IDAT", zlibSync(rows, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The three pictures of a piece, by their names in the set. */
export function pieceFiles({
  piece,
  painted,
  samples,
}: MadePiece): Record<string, Uint8Array> {
  const across = piece.size / 8 + 1;
  const detail = piece.size / 8;
  return {
    [`${piece.id}.distribution.png`]: png(
      detail,
      detail,
      distribution(painted.material, piece.size),
    ),
    [`${piece.id}.png`]: png(piece.size, piece.size, painted.rgb),
    [`${piece.id}.height.png`]: png(across, across, samples),
  };
}

/** `tileset.json`. The set has no `settings`: no light and no sea are painted in, so it
 *  suits the light and the water of any map. */
export function tileSet(pieces: readonly Piece[]) {
  const wet = (kind: SideKind) => kind === "bed";
  return {
    version: 1,
    id: SET_ID,
    name: SET_NAME,
    tiles: pieces.map((piece) => {
      const { sides } = shapeOfPiece(piece);
      // Low ground, also for a piece with more high ground along its sides, so that tiles
      // at one height are one storey.
      const base = sides.every(({ kind }) => wet(kind)) ? BED : LOW;
      return {
        id: piece.id,
        name: piece.name,
        world: "Temperate",
        sizeX: piece.size,
        sizeZ: piece.size,
        heights: `${piece.id}.height.png`,
        picture: `${piece.id}.png`,
        distribution: `${piece.id}.distribution.png`,
        baseHeight: base,
        lowest: FLOOR - base,
        highest: CEILING - base,
        source: "Made by coilbox",
        licence: LICENCE,
        // They have level edges and nothing that stands out, so Fill can mix them.
        ...(piece.kind === "level" && { group: "level" }),
      };
    }),
  };
}

/** The zip of the set, which is the same bytes each time. `pictures` has the files of
 *  every piece, and `licence` is the text of the licence. */
export function zipSet(
  pieces: readonly Piece[],
  pictures: Record<string, Uint8Array>,
  licence: string,
): Uint8Array {
  return zipFiles({
    ...pictures,
    [LICENCE_FILE]: strToU8(licence),
    [SET_FILE]: strToU8(`${JSON.stringify(tileSet(pieces), null, 2)}\n`),
  });
}

/** The zip of a set that has these files. */
export function zipFiles(found: Record<string, Uint8Array>): Uint8Array {
  const { [SET_FILE]: json, ...rest } = found;
  const files: Record<string, Uint8Array> = { [SET_FILE]: json };
  for (const name of Object.keys(rest).sort()) files[name] = rest[name];
  // A zip holds the local time with no zone, so this is the same everywhere.
  return zipSync(files, { level: 9, mtime: new Date(2000, 0, 1), os: 3 });
}
