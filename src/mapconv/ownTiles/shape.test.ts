import { describe, expect, it } from "vitest";
import {
  areas,
  heightsOf,
  type MoveClassSpec,
  maxSlopeValue,
  passableCells,
  slopeMap,
} from "../playability";
import { allOf, blendAmounts, heightEdge, type Near } from "../tileBlend";
import { PIECES, type Piece } from "./pieces";
import { heightSamples, LICENCE, shapeOfPiece, tileSet } from "./set";
import { HIGH, LOW, profile } from "./shape";
import { edges, sideKey, WAYS } from "./testSides";

const samples = new Map(
  PIECES.map((piece) => [piece.id, heightSamples(piece)]),
);
const heights = (id: string) => samples.get(id) as Uint16Array;
/** A stored sample as a height above the water. */
const asHeight = (sample: number) => sample / 256 - 64;
const across = (piece: Piece) => piece.size / 8 + 1;

/** A class that drives, as the Passable layer has them. */
const driver = (maxSlope: number): MoveClassSpec => ({
  name: "test",
  kind: "tank",
  footprint: 2,
  maxSlope,
  depth: 22,
});
const slopes = (piece: Piece) =>
  slopeMap(
    heightsOf(
      {
        words: heights(piece.id),
        width: across(piece),
        height: across(piece),
      },
      -64,
      192,
    ),
  );
/** Whether a class gets from one place on a piece to another. Places are in elmos. */
function reaches(
  piece: Piece,
  maxSlope: number,
  from: [number, number],
  to: [number, number],
) {
  const map = slopes(piece);
  const { labels } = areas(
    passableCells(map, driver(maxSlope)),
    map.cellsX,
    map.cellsZ,
  );
  const at = ([x, z]: [number, number]) =>
    labels[Math.floor(z / 16) * map.cellsX + Math.floor(x / 16)];
  return at(from) !== -1 && at(from) === at(to);
}
const piecesOf = (...ids: string[]) =>
  PIECES.filter(({ id }) => ids.some((start) => id.startsWith(start)));

describe("the shapes of coilbox's own tiles", () => {
  it("has the 49 pieces of the set, each with an id of its own", () => {
    expect(PIECES).toHaveLength(49);
    expect(new Set(PIECES.map(({ id }) => id)).size).toBe(49);
  });

  it.each(PIECES)("ends $id on the shared profiles", (piece) => {
    const { sides } = shapeOfPiece(piece);
    edges(heights(piece.id), across(piece)).forEach((edge, k) => {
      const { kind, flip } = sides[k];
      // Level ground at the top of a rise is as level, one storey up.
      const top = kind === "level" && asHeight(edge[0]) === HIGH;
      const want = Array.from(edge, (_, i) => {
        const s = i * 8;
        if (top) return (HIGH + 64) * 256;
        return Math.floor(
          (profile(kind, flip ? piece.size - s : s) + 64) * 256 + 0.5,
        );
      });
      expect([...edge], `side ${k}`).toEqual(want);
    });
  });

  it("leaves blending no heights to change, whichever way two pieces lie", () => {
    const large = PIECES.filter(({ size }) => size === 512);
    /** The square at the middle of a piece's east or west side, with the piece turned. */
    const square = (
      grid: Uint16Array,
      east: boolean,
      row: number,
      raised = 0,
    ) =>
      heightEdge(
        (x, z) =>
          asHeight(grid[(row * 16 + z) * 65 + (east ? 48 : 0) + x]) + raised,
        16,
      );
    const lying = ({ id }: Piece, way: number) => WAYS[way](heights(id), 65);
    // Every pair of pieces has the same heights at a side, so one of each kind of side is
    // enough to stand for the tile to the east.
    const first = new Map<string, [Piece, number]>();
    let pairs = 0;
    for (const piece of large)
      for (let way = 0; way < WAYS.length; way++) {
        const { sides } = shapeOfPiece(piece);
        const west = sideKey(sides, way, "west");
        if (!first.has(west)) first.set(west, [piece, way]);
      }
    for (const piece of large)
      for (let way = 0; way < WAYS.length; way++) {
        const { sides } = shapeOfPiece(piece);
        const other = first.get(sideKey(sides, way, "east"));
        if (!other) throw new Error(`nothing fits the east of ${piece.id}`);
        pairs++;
        const mine = lying(piece, way);
        const its = lying(...other);
        // An author raises the tile beside high ground by a storey.
        const raised = asHeight(mine[64]) - asHeight(its[0]);
        expect([0, HIGH - LOW, LOW - HIGH]).toContain(raised);
        for (let row = 1; row < 3; row++) {
          const around: Near[] = [-1, 0, 1].flatMap((down): Near[] => [
            { tile: 1, edge: square(mine, false, row + down) },
            { tile: 1, edge: square(mine, true, row + down) },
            { tile: 2, edge: square(its, false, row + down, raised) },
          ]);
          expect(
            blendAmounts(around, 32, allOf, [0, 8, 16]),
            `${piece.id} turned ${way}, beside ${other[0].id}`,
          ).toBeNull();
        }
      }
    expect(pairs).toBe(large.length * 8);
  });

  it("keeps every slope under 20 degrees, for the strictest classes", () => {
    // `maxslope` counts for one and a half times as much in the engine.
    const limit = maxSlopeValue(20 / 1.5);
    for (const piece of piecesOf("slope").filter(
      ({ id }) => id !== "slope-cliff",
    ))
      expect(Math.max(...slopes(piece).slope), piece.id).toBeLessThan(limit);
  });

  it("lets those classes up every ramp and over the ford", () => {
    const strict = 20 / 1.5;
    for (const piece of piecesOf("cliff-ramp"))
      expect(reaches(piece, strict, [256, 8], [256, 500]), piece.id).toBe(true);
    for (const piece of piecesOf("plateau"))
      expect(reaches(piece, strict, [512, 512], [532, 1016]), piece.id).toBe(
        true,
      );
    const [two] = piecesOf("plateau-2");
    expect(reaches(two, strict, [512, 512], [8, 482])).toBe(true);
    const [ford] = piecesOf("river-ford");
    expect(reaches(ford, strict, [8, 256], [500, 256])).toBe(true);
  });

  it("stops a class that climbs 39 degrees at every cliff", () => {
    const climber = 39 / 1.5;
    for (const piece of piecesOf("cliff-1", "cliff-2"))
      expect(reaches(piece, climber, [256, 8], [256, 500]), piece.id).toBe(
        false,
      );
    for (const piece of piecesOf("cliff-outer", "cliff-inner"))
      expect(reaches(piece, climber, [8, 8], [500, 500]), piece.id).toBe(false);
  });

  it("has dead level ground of 256 by 256 on top of a plateau", () => {
    for (const piece of piecesOf("plateau")) {
      const all = heights(piece.id);
      const w = across(piece);
      const top = Math.max(...all);
      const level = (x: number, z: number) => {
        for (let j = 0; j <= 32; j++)
          for (let i = 0; i <= 32; i++)
            if (all[(z + j) * w + x + i] !== top) return false;
        return true;
      };
      const found = Array.from({ length: (w - 32) ** 2 }, (_, i) => i).some(
        (i) => level(i % (w - 32), Math.floor(i / (w - 32))),
      );
      expect(found, piece.id).toBe(true);
    }
  });
});

describe("tileset.json", () => {
  const { tiles, ...set } = tileSet(PIECES);

  it("says who made the set and that no light or sea is painted in", () => {
    expect(set).toEqual({
      version: 1,
      id: "coilbox-temperate",
      name: "Temperate",
    });
    for (const tile of tiles) {
      expect(tile).toMatchObject({
        licence: LICENCE,
        source: "Made by coilbox",
      });
      expect(tile).not.toHaveProperty("paintedLight");
      expect(tile).not.toHaveProperty("sea");
    }
  });

  it("gives every tile the same range of heights, from its low ground", () => {
    for (const { id, baseHeight, lowest, highest } of tiles) {
      expect(baseHeight + lowest, id).toBe(-64);
      expect(baseHeight + highest, id).toBe(192 - 1 / 256);
      expect(baseHeight, id).toBe(id === "sea" ? -48 : LOW);
    }
  });
});
