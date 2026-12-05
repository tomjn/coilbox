/**
 * Compares the package in out/ with an earlier one at REF, such as a clone of
 * coilbox-town-assets: PNGs by their pixels, so a change of deflate level
 * passes, and every other file byte for byte. ONLY limits it to one model's
 * folder and its Recoil files. Writes what differs to compare.txt.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { OUT } from "./townkit";

const PACKAGE = `${OUT}coilbox-town-models/`;

/** A PNG's size, channels and unfiltered pixels, as `png` in townkit.ts writes them. */
function pixels(path: string): Buffer {
  const b = readFileSync(path);
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const ch = b[25] === 6 ? 4 : 3;
  const idat: Buffer[] = [];
  for (let o = 8; o < b.length; ) {
    const len = b.readUInt32BE(o);
    if (b.toString("ascii", o + 4, o + 8) === "IDAT")
      idat.push(b.subarray(o + 8, o + 8 + len));
    o += len + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  for (let y = 0; y < h; y++)
    if (raw[y * (w * ch + 1)] !== 0)
      throw new Error(`${path} uses a PNG filter, which png() never writes`);
  return Buffer.concat([b.subarray(16, 26), raw]);
}

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name !== ".DS_Store")
    .map((d) => `${d.parentPath}/${d.name}`.slice(dir.length))
    .filter((f) => !f.startsWith(".git/"));

test("compare package", () => {
  const ref = process.env.REF;
  if (!ref) throw new Error("set REF to the folder to compare with");
  const root = ref.endsWith("/") ? ref : `${ref}/`;
  const only = process.env.ONLY;
  // The model's Recoil files are named after its folder, itself and each colourway.
  const recoil = new Set<string>();
  if (only)
    for (const folder of readdirSync(root))
      if (existsSync(`${root}${folder}/${only}/colourways`))
        for (const f of readdirSync(`${root}${folder}/${only}/colourways`)) {
          if (!f.endsWith(".obj")) continue;
          const name = `${folder}-${f.slice(0, -4)}`;
          recoil.add(`recoil/objects3d/${name}.s3o`);
          recoil.add(`recoil/unittextures/${name}.png`);
          recoil.add(`recoil/unittextures/${name}_2.png`);
        }
  const mine = (f: string) =>
    !only || f.split("/")[1] === only || recoil.has(f);
  const ours = filesUnder(PACKAGE).filter(mine);
  const theirs = filesUnder(root).filter(mine);
  const problems: string[] = [];
  const have = new Set(ours);
  for (const f of theirs) if (!have.has(f)) problems.push(`missing ${f}`);
  for (const f of ours) {
    if (!existsSync(`${root}${f}`)) {
      problems.push(`extra ${f}`);
      continue;
    }
    const same = f.endsWith(".png")
      ? pixels(`${PACKAGE}${f}`).equals(pixels(`${root}${f}`))
      : readFileSync(`${PACKAGE}${f}`).equals(readFileSync(`${root}${f}`));
    if (!same) problems.push(`differs ${f}`);
  }
  writeFileSync(
    `${OUT}compare.txt`,
    `compared ${ours.length} files with ${theirs.length}\n${problems.join("\n")}\n`,
  );
  expect(ours.length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});
