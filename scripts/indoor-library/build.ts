#!/usr/bin/env bun
/**
 * Makes the library of indoor and starship parts (issue #7493) from the table in `parts.ts`:
 *
 *   bun run indoor:library
 *
 * It writes `pack.json` and `parts.bin.gz` to `src-tauri/legoparts/packs/indoor/`, beside the
 * pictures that `bun run indoor:sheet` draws. It stops if a part that `ids.lock.json` holds has
 * changed or gone. New parts are added to that file.
 *
 * - `--kit` writes the mockup's pieces, built from these parts, to `scripts/indoor-kit/data/` and
 *   nothing else. The mockups draw them with `&library=1` in the address
 * - `--unlock` writes the file again whatever has changed. Only for the time before the first
 *   release that has the library: units hold what is in it.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { COLOUR_SIZE } from "../../src/lego/indoor/sheet";
import { writePack } from "../legopack/writePack.mjs";
import {
  type BuiltPart,
  buildParts,
  lockOf,
  metaOf,
  roundPanels,
  swatches,
} from "./library";
import {
  cornersOf,
  kitName,
  MOCKUP_PIECES,
  matrixOf,
  placedPiece,
} from "./mockup";
import { CATEGORIES, COLOURWAYS } from "./parts";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCK = join(HERE, "ids.lock.json");
const OUT = join(HERE, "../../src-tauri/legoparts/packs/indoor");

const built = buildParts();
if (process.argv.includes("--kit")) {
  writeKit();
  process.exit(0);
}
const lock = lockOf(built);
const held = JSON.parse(readFileSync(LOCK, "utf8")) as Record<string, string>;
const broken = Object.keys(held).filter((id) => held[id] !== lock[id]);
if (broken.length > 0 && !process.argv.includes("--unlock")) {
  for (const id of broken)
    process.stderr.write(`${id}\n  was ${held[id]}\n  is  ${lock[id]}\n`);
  process.stderr.write(
    `FAIL  ${broken.length} parts that units may hold have changed. Give the changed part a new id.\n`,
  );
  process.exit(1);
}
writeFileSync(LOCK, `${JSON.stringify(lock, null, 2)}\n`);

const written = writePack({
  outDir: OUT,
  packId: "coilbox-indoor",
  name: "Indoor",
  version: "1",
  source: { script: "scripts/indoor-library/build.ts" },
  licence: "CC0-1.0",
  parts: built.map((made) => ({ mesh: made, meta: metaOf(made) })),
  atlas: { width: COLOUR_SIZE, height: COLOUR_SIZE },
  textures: {
    tex1: "indoor-military.png",
    tex2: "indoor-military-tex2.png",
    normal: "indoor-normal.png",
  },
  unit: 1,
  shapeSize: 16,
  categories: CATEGORIES,
  colourways: COLOURWAYS.map(({ id, label }) => ({ id, label })),
  swatches: swatches(),
  roundPanels: roundPanels(),
});
const triangles = built.reduce((sum, p) => sum + p.indices.length / 3, 0);
process.stdout.write(
  `${written.parts} parts, ${triangles} triangles. parts.bin.gz is ${written.gzippedBytes} bytes, pack.json ${written.manifestBytes}.\n`,
);

/** Each piece as one mesh, in the form of `scripts/indoor-kit/parts.js`. */
function writeKit(): void {
  const byId = new Map(built.map((made) => [made.part.id, made]));
  const pieces = Object.fromEntries(
    MOCKUP_PIECES.map((name) => {
      const v: number[] = [];
      const i: number[] = [];
      for (const placed of placedPiece(name, byId)) {
        const made = byId.get(placed.partId) as BuiltPart;
        const first = v.length / 8;
        const turn = new THREE.Matrix3().getNormalMatrix(matrixOf(placed));
        for (const [k, at] of cornersOf(made, placed).entries()) {
          const own = made.vertices.subarray(k * 8, k * 8 + 8);
          const normal = new THREE.Vector3(own[3], own[4], own[5])
            .applyMatrix3(turn)
            .normalize();
          v.push(...at.toArray(), ...normal.toArray(), own[6], own[7]);
        }
        // A mirror turns the triangles round.
        const [b, c] = placed.scale[0] * placed.scale[2] < 0 ? [2, 1] : [1, 2];
        for (let k = 0; k < made.indices.length; k += 3)
          for (const corner of [0, b, c])
            i.push(first + made.indices[k + corner]);
      }
      return [kitName(name), { v, i }];
    }),
  );
  const data = join(HERE, "../indoor-kit/data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "library-pieces.json"), JSON.stringify(pieces));
  process.stdout.write(
    `${Object.keys(pieces).length} pieces for the mockups\n`,
  );
}
