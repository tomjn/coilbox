#!/usr/bin/env bun
/**
 * Makes coilbox's own terrain tiles, the temperate set, from the numbers in
 * `src/mapconv/ownTiles/` (issue #6450). Writes the set as a folder and as a zip that Mapping
 * tools can add, and `sheet.png`, a picture of
 * every piece at half size.
 *
 * It also measures the whole set and compares it with the stored hashes, which the test suite
 * does for a few pieces only. It fails if a limit is passed or a hash differs, after writing
 * the files, so that there is something to look at. `--update` stores the new hashes.
 * `--bundle` also puts the set in `src-tauri/tilesets/`, from where it ships, unless
 * something failed.
 *
 * Run with `bun run tiles:own`, or `bun run tiles:own <folder>` to write somewhere other than
 * `dist/own-tiles`.
 */

import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import {
  hash,
  hashLine,
  measure,
  smallSet,
} from "../src/mapconv/ownTiles/measure";
import { PIECES } from "../src/mapconv/ownTiles/pieces";
import {
  LICENCE_FILE,
  type MadePiece,
  makePiece,
  pieceFiles,
  png,
  SET_ID,
  zipSet,
} from "../src/mapconv/ownTiles/set";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const update = process.argv.includes("--update");
const bundle = process.argv.includes("--bundle");
const [to] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const OUT = resolve(to ?? join(ROOT, "dist/own-tiles"));

/** Every piece at half size, eight across, in the order of the list. */
function sheet(all: readonly MadePiece[]): Uint8Array {
  const [cell, gap, columns] = [256, 6, 8];
  const width = columns * (cell + gap);
  const height = Math.ceil(all.length / columns) * (cell + gap);
  const out = new Uint8Array(width * height * 3);
  all.forEach(({ piece: { size }, painted: { rgb } }, n) => {
    const left = (n % columns) * (cell + gap);
    const top = Math.floor(n / columns) * (cell + gap);
    // A large piece is shown smaller than the others, to fit.
    const step = Math.max(2, size / cell);
    const across = size / step;
    for (let z = 0; z < across; z++)
      for (let x = 0; x < across; x++)
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let dz = 0; dz < step; dz++)
            for (let dx = 0; dx < step; dx++)
              sum += rgb[((z * step + dz) * size + x * step + dx) * 3 + c];
          out[((top + z) * width + left + x) * 3 + c] = sum / (step * step);
        }
  });
  return png(width, height, out);
}

const made: MadePiece[] = [];
const pictures: Record<string, Uint8Array> = {};
for (const piece of PIECES) {
  const one = makePiece(piece);
  made.push(one);
  Object.assign(pictures, pieceFiles(one));
  process.stdout.write(`${piece.name}\n`);
}
const licence = readFileSync(
  join(ROOT, "src/mapconv/ownTiles", LICENCE_FILE),
  "utf8",
);
const zip = zipSet(PIECES, pictures, licence);

const folder = join(OUT, SET_ID);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (const [name, bytes] of Object.entries(unzipSync(zip)))
  writeFileSync(join(folder, name), bytes);
writeFileSync(join(OUT, `${SET_ID}.zip`), zip);
writeFileSync(join(OUT, "sheet.png"), sheet(made));
process.stdout.write(
  `${PIECES.length} pieces, ${zip.length} bytes, in ${OUT}\n`,
);

let failed = false;
for (const { what, worst, limit, where } of measure(made, true)) {
  const over = worst >= limit;
  failed ||= over;
  process.stdout.write(
    `${over ? "FAIL" : "pass"}  ${what}: ${worst.toFixed(1)}, has to be under ${limit}${where ? ` (${where})` : ""}\n`,
  );
}

const HASHES = join(ROOT, "src/mapconv/ownTiles/fixtures/hashes.txt");
const hashes = `${[...made.map(hashLine), `zip ${hash(zip)}`].join("\n")}\n`;
if (update) {
  writeFileSync(HASHES, hashes);
  const small = join(
    ROOT,
    "crates/tauri-plugin-coilbox-mapconv/fixtures",
    SET_ID,
  );
  mkdirSync(small, { recursive: true });
  for (const [name, bytes] of Object.entries(smallSet(PIECES, pictures)))
    writeFileSync(join(small, name), bytes);
}
const same = readFileSync(HASHES, "utf8") === hashes;
process.stdout.write(
  same
    ? "pass  the set is the stored one\n"
    : "FAIL  the set is not the stored one. If you meant to change it, run with --update.\n",
);
if (failed || !same) process.exitCode = 1;
else if (bundle) {
  const shipped = join(ROOT, "src-tauri/tilesets", SET_ID);
  rmSync(shipped, { recursive: true, force: true });
  cpSync(folder, shipped, { recursive: true });
  process.stdout.write(`The set is in ${shipped}\n`);
}
