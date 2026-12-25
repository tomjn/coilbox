import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TileEdges } from "../bindings";
import { fillTiles, groupOf } from "../tileFill";
import { EAST, NORTH, poorJoins, SOUTH, sidesOf, WEST } from "../tileFit";
import { squareOwners, TILE_GRID } from "../tileGround";
import { UNTURNED } from "../tileTurn";
import { hash, hashLine, measure, smallSet } from "./measure";
import { PIECES } from "./pieces";
import {
  type MadePiece,
  makePiece,
  pieceFiles,
  SET_ID,
  tileSet,
  zipSet,
} from "./set";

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
const TEXT = readFileSync(join(__dirname, "LICENCE.txt"), "utf8");
const HASHES = readFileSync(join(__dirname, "fixtures/hashes.txt"), "utf8");
const SMALL = join(
  __dirname,
  "../../../crates/tauri-plugin-coilbox-mapconv/fixtures",
  SET_ID,
);

/** What `tile_edges.rs` reads of a piece with level sides. */
function edgesOf({ piece: { size }, painted: { rgb } }: MadePiece): TileEdges {
  const heights: number[] = [];
  const colours: number[] = [];
  for (let north = 0; north < size; north += TILE_GRID)
    for (let west = 0; west < size; west += TILE_GRID)
      for (const side of [WEST, EAST, NORTH, SOUTH]) {
        heights.push(...Array(17 * 2).fill(0));
        const far = side % 2 === 1 ? TILE_GRID - 8 : 0;
        for (let cell = 0; cell < TILE_GRID; cell += 16)
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let along = cell; along < cell + 16; along++)
              for (let deep = far; deep < far + 8; deep++) {
                const [x, z] = side < NORTH ? [deep, along] : [along, deep];
                sum += rgb[((north + z) * size + west + x) * 3 + c];
              }
            colours.push(sum / 128);
          }
      }
  return { sizeX: size, sizeZ: size, heights, colours };
}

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

  it("fills a map with no join that does not fit", () => {
    const level = made.filter(({ piece }) => piece.kind === "level");
    const tiles = level.map(({ piece }) => ({
      ...tileSet([piece]).tiles[0],
      features: [],
    }));
    const edges = new Map(level.map((one) => [one.piece.id, edgesOf(one)]));
    const [across, size] = [16, 256];
    const filled = fillTiles(
      groupOf(tiles[0], tiles),
      UNTURNED,
      across,
      across,
    );
    expect(new Set(filled.map(({ tile }) => tile.id)).size).toBe(2);
    const laid = filled.map(({ tile, way }, n) => ({
      x: (n % across) * size,
      z: Math.floor(n / across) * size,
      sizeX: size,
      sizeZ: size,
      height: tile.baseHeight,
      baseHeight: tile.baseHeight,
      set: "own",
      sides: sidesOf(edges.get(tile.id) as TileEdges, way),
    }));
    const squares = (across * size) / TILE_GRID;
    expect(poorJoins(squareOwners(squares, squares, laid), laid)).toEqual([]);
  });

  it("packs the same files into the same zip", () => {
    const zip = () => hash(zipSet(pieces, files, TEXT));
    expect(zip()).toBe(zip());
  });
});
