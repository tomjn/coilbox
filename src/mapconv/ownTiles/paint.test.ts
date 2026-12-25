import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hash, hashLine, measure, smallSet } from "./measure";
import { PIECES } from "./pieces";
import { makePiece, pieceFiles, SET_ID, zipSet } from "./set";

/**
 * Paints a few pieces of coilbox's own tile set (issue #6450), one of each material and most
 * kinds of side. All of them take about 40 seconds, so `bun run tiles:own` measures and
 * checks the whole set.
 *
 * `fixtures/hashes.txt` pins every piece and the zip. `scripts/vitest-v8.sh` runs this file
 * under V8 too, so the set is the same bytes on both engines. After an intended change, look
 * at the pictures, then store the new hashes with `bun run tiles:own --update`.
 */

const SOME = [
  "level-small-1",
  "level-small-2",
  "slope-2",
  "cliff-ramp-2",
  "coast-1",
  "river-ford",
];
const HASHES = readFileSync(join(__dirname, "fixtures/hashes.txt"), "utf8");
const SMALL = join(
  __dirname,
  "../../../crates/tauri-plugin-coilbox-mapconv/fixtures",
  SET_ID,
);

describe("coilbox's own tiles, painted", () => {
  const pieces = PIECES.filter(({ id }) => SOME.includes(id));
  const made = pieces.map(makePiece);
  const files = Object.assign({}, ...made.map(pieceFiles));

  it("makes the same pieces as it always has", () => {
    expect(made).toHaveLength(SOME.length);
    for (const one of made) expect(HASHES.split("\n")).toContain(hashLine(one));
  });

  it.each(measure(made, false))("keeps $what under $limit", (found) => {
    expect(found.worst, found.where).toBeLessThan(found.limit);
  });

  it("has made the small set that the Rust test reads", () => {
    for (const [name, bytes] of Object.entries(smallSet(PIECES, files)))
      expect(hash(readFileSync(join(SMALL, name))), name).toBe(hash(bytes));
  });

  it("packs the same files into the same zip", () => {
    const zip = () => hash(zipSet(pieces, files, "CC0"));
    expect(zip()).toBe(zip());
  });
});
