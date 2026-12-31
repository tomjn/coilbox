#!/usr/bin/env bun
/**
 * Makes the texture sheet of the indoor LEGO library from the code in `src/lego/indoor/`
 * (issue #7492), in every style.
 *
 * It writes to `dist/indoor-sheet` and compares every panel and picture with the stored
 * hashes. It fails if one differs, after writing them, so that there is something to look at.
 *
 * - `--update` stores the new hashes
 * - `--bundle` also puts the pictures in `src-tauri/legoparts/packs/`, from where they ship,
 *   unless a hash differs. The military style is part of the library in `indoor/`. Each other
 *   style is an atlas pack for it, in a folder of its own
 * - `--kit` writes the same to `scripts/indoor-kit/data/` for the mockups, and compares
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
  packFolder,
  picturesOf,
  STYLE_NAMES,
  styleOf,
  stylePack,
} from "../src/lego/indoor/styles";
import { hash } from "../src/mapconv/ownTiles/measure";
import { png } from "../src/mapconv/ownTiles/set";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HASHES = join(ROOT, "src/lego/indoor/fixtures/hashes.txt");
const args = process.argv.slice(2);
const kit = args.includes("--kit");
const out = join(ROOT, kit ? "scripts/indoor-kit/data" : "dist/indoor-sheet");
const chosen = STYLE_NAMES.filter((name) => args.includes(name));
const styles = kit && chosen.length ? chosen : STYLE_NAMES;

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
  const military = styleOf("military");
  const panels = [...fields].map(([name, field]) =>
    panelLine(name, field, military),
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
      const packs = join(ROOT, "src-tauri/legoparts/packs");
      const library = join(packs, "indoor");
      cpSync(
        join(out, "indoor-normal.png"),
        join(library, "indoor-normal.png"),
      );
      for (const name of STYLE_NAMES) {
        const folder = join(packs, packFolder(name));
        mkdirSync(folder, { recursive: true });
        for (const picture of picturesOf(name))
          cpSync(join(out, picture), join(folder, picture));
        if (folder === library) continue;
        cpSync(join(library, "LICENCE.txt"), join(folder, "LICENCE.txt"));
        writeFileSync(
          join(folder, "pack.json"),
          `${JSON.stringify(stylePack(name), null, 2)}\n`,
        );
      }
      process.stdout.write(`The sheets are in ${packs}\n`);
    }
  }
}
