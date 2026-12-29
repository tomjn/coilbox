import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TileEdges } from "../bindings";
import { fillTiles, groupOf } from "../tileFill";
import { EAST, NORTH, poorJoins, SOUTH, sidesOf, WEST } from "../tileFit";
import { squareOwners, TILE_GRID } from "../tileGround";
import { UNTURNED } from "../tileTurn";
import { hash, hashLine, measure, smallSet } from "./measure";
import { distribution } from "./paint";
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

// Grass, dry grass, earth, rock, sand and seabed, as `paint.ts` numbers them.
const [GRASS_, , EARTH, ROCK, SAND] = [0, 1, 2, 3, 4, 5];

/** 8 by 8 pixels, which are one pixel of a distribution. */
const block = (...counts: [number, number][]) =>
  Uint8Array.from(
    counts.flatMap(([material, n]) => Array<number>(n).fill(material)),
  );

describe("a distribution from materials", () => {
  it("rounds to 255 by the largest remainder", () => {
    const made = block([ROCK, 10], [EARTH, 6], [GRASS_, 48]);
    expect([...distribution(made, 8)]).toEqual([40, 24, 191, 0]);
  });

  it("gives equal remainders to the earlier channels", () => {
    const made = block([SAND, 16], [GRASS_, 16], [EARTH, 16], [ROCK, 16]);
    expect([...distribution(made, 8)]).toEqual([64, 64, 64, 63]);
  });

  it("takes rows from the north and pixels from the west", () => {
    const made = Uint8Array.from({ length: 256 }, (_, i) =>
      i % 16 >= 8 && i < 128 ? ROCK : GRASS_,
    );
    expect([...distribution(made, 16)].filter((_, i) => i % 4 === 0)).toEqual([
      0, 255, 0, 0,
    ]);
  });
});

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

  it("gives every pixel of a distribution 255 between the four channels", () => {
    for (const { piece, painted } of made) {
      const out = distribution(painted.material, piece.size);
      expect(out).toHaveLength((piece.size / 8) ** 2 * 4);
      for (let i = 0; i < out.length; i += 4)
        expect(out[i] + out[i + 1] + out[i + 2] + out[i + 3]).toBe(255);
    }
  });

  it.each([
    ["sea", [0, 0, 0, 1]],
    ["level-small-1", [0, 0, 1, 0]],
  ])("draws %s as what its ground is", (id, share) => {
    const [piece] = PIECES.filter((one) => one.id === id);
    const out = distribution(makePiece(piece).painted.material, piece.size);
    const sums = [0, 1, 2, 3].map((c) =>
      out.reduce((sum, v, i) => (i % 4 === c ? sum + v : sum), 0),
    );
    const most = share.indexOf(1);
    expect(sums[most] / (out.length / 4) / 255).toBeGreaterThan(
      id === "sea" ? 0.999 : 0.9,
    );
  });

  it("packs the same files into the same zip", () => {
    const zip = () => hash(zipSet(pieces, files, TEXT));
    expect(zip()).toBe(zip());
  });
});
