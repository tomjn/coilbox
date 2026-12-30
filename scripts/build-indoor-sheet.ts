#!/usr/bin/env bun
/**
 * Makes the texture sheet of the indoor LEGO library from the code in `src/lego/indoor/`
 * (issue #7492), in the military style.
 *
 * It writes to `dist/indoor-sheet` and compares every panel and picture with the stored
 * hashes. It fails if one differs, after writing them, so that there is something to look at.
 *
 * - `--update` stores the new hashes
 * - `--bundle` also puts the pictures in `src-tauri/legoparts/packs/indoor/`, from where they
 *   ship, unless a hash differs
 * - `--kit` writes every style to `scripts/indoor-kit/data/` for the mockups, and compares
 *   nothing. Styles after it are the only ones written
 */

import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import layout from "../src/lego/indoor/layout.json";
import {
  COLOUR_SIZE,
  drawAll,
  makeSheet,
  mipStrip,
  normalBytes,
  PLACES,
  panelLine,
  SMALL_SIZE,
  tex2Bytes,
  tex2Mips,
} from "../src/lego/indoor/sheet";
import {
  STYLE_NAMES,
  type StyleName,
  styleOf,
} from "../src/lego/indoor/styles";
import { hash } from "../src/mapconv/ownTiles/measure";
import { png } from "../src/mapconv/ownTiles/set";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HASHES = join(ROOT, "src/lego/indoor/fixtures/hashes.txt");
const args = process.argv.slice(2);
const kit = args.includes("--kit");
const out = join(ROOT, kit ? "scripts/indoor-kit/data" : "dist/indoor-sheet");
const chosen = STYLE_NAMES.filter((name) => args.includes(name));
const styles: StyleName[] = kit
  ? chosen.length
    ? chosen
    : STYLE_NAMES
  : ["military"];

mkdirSync(out, { recursive: true });
const lines: string[] = [];
function save(name: string, size: [number, number], pixels: Uint8Array): void {
  const file = png(...size, pixels, true);
  writeFileSync(join(out, name), file);
  lines.push(`${name} ${hash(file)}`);
  process.stdout.write(`${name}: ${size.join(" x ")}, ${file.length} bytes\n`);
}

const fields = drawAll();
for (const [n, name] of styles.entries()) {
  const { colour, surface } = makeSheet(fields, styleOf(name));
  const small: [number, number] = [SMALL_SIZE, SMALL_SIZE];
  if (n === 0) save("indoor-normal.png", small, normalBytes(surface));
  save(`indoor-${name}.png`, [COLOUR_SIZE, COLOUR_SIZE], colour);
  save(`indoor-${name}-tex2.png`, small, tex2Bytes(surface));
  const { width, height, rgba } = mipStrip(tex2Mips(surface));
  save(`indoor-${name}-tex2-mips.png`, [width, height], rgba);
}

if (kit)
  writeFileSync(
    join(out, "panels.json"),
    JSON.stringify({
      elmos: layout.elmos,
      panels: Object.fromEntries(
        Object.entries(PLACES).map(([name, [x, y, w, h]]) => [
          name,
          { x, y, w, h },
        ]),
      ),
    }),
  );
else {
  const style = styleOf("military");
  const panels = [...fields].map(([name, field]) =>
    panelLine(name, field, style),
  );
  const hashes = `${[...panels, ...lines].join("\n")}\n`;
  if (args.includes("--update")) writeFileSync(HASHES, hashes);
  if (readFileSync(HASHES, "utf8") !== hashes) {
    process.stdout.write(
      "FAIL  the sheet is not the stored one. If you meant to change it, run with --update.\n",
    );
    process.exitCode = 1;
  } else {
    process.stdout.write("pass  the sheet is the stored one\n");
    if (args.includes("--bundle")) {
      const shipped = join(ROOT, "src-tauri/legoparts/packs/indoor");
      mkdirSync(shipped, { recursive: true });
      for (const line of lines) {
        const [name] = line.split(" ");
        cpSync(join(out, name), join(shipped, name));
      }
      process.stdout.write(`The sheet is in ${shipped}\n`);
    }
  }
}
