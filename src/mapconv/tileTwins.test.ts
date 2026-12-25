/**
 * Changes to maps that have the same tile twice in one place on either side of a symmetry
 * (issue #6694), drawn at random from a fixed seed.
 */
import { describe, expect, it } from "vitest";
import { mulberry32 } from "@/conquest/rng";
import type { TileInfo } from "./bindings";
import { emptyMapDoc, type MapDoc, type PlacedTile } from "./mapDoc";
import { copyFolds, SYMMETRIES, type Symmetry } from "./symmetry";
import {
  deleteTiles,
  laid,
  moveTiles,
  overlap,
  placeTile,
  raiseSome,
  restackTiles,
  type TileWorld,
  tileCopies,
  turnTiles,
} from "./tileEdits";
import { CLOCKWISE, sides, WEST_TO_EAST, wayOf } from "./tileTurn";

const MAP = 2048;
const GRID = 128;
const KINDS = SYMMETRIES.filter((kind) => kind !== "none");

const all = [
  { id: "small", sizeX: 128, sizeZ: 128 },
  { id: "long", sizeX: 384, sizeZ: 128 },
  { id: "large", sizeX: 384, sizeZ: 256 },
].map(
  (tile): TileInfo => ({
    ...{ ...tile, name: tile.id, world: "Demo", features: [] },
    ...{ baseHeight: 5, lowest: 0, highest: 40, source: "", licence: "" },
  }),
);
const world = (symmetry: Symmetry): TileWorld => ({
  ...{ width: MAP, height: MAP, symmetry },
  find: (_, id) => {
    const tile = all.find((one) => one.id === id);
    return tile && { tile, markPictures: {} };
  },
  sizeOf: (placed) =>
    sides(all.find((one) => one.id === placed.tile) ?? all[0], wayOf(placed)),
});

/** What a tile puts on the map, and where. */
const look = (tile: PlacedTile) => {
  const { turn, mirror } = wayOf(tile);
  return [tile.tile, tile.x, tile.z, tile.height, turn, mirror].join(" ");
};
/** A tile as each of its copies is to be. */
const copiesOf = (tile: PlacedTile, on: TileWorld) =>
  tileCopies(
    { x: tile.x, z: tile.z, way: wayOf(tile) },
    on.sizeOf(tile),
    on,
  ).map((place) => laid(tile, place));

const tilesOf = (doc: MapDoc) => doc.tiles ?? [];
const area = (tile: PlacedTile, on: TileWorld) => ({
  ...{ x: tile.x, z: tile.z },
  ...on.sizeOf(tile),
});

/** What is in view on each square of the map that has a tile. */
function view(tiles: readonly PlacedTile[], on: TileWorld) {
  const seen = new Map<string, PlacedTile>();
  for (const tile of tiles) {
    const { x, z, sizeX, sizeZ } = area(tile, on);
    for (let west = x; west < x + sizeX; west += GRID)
      for (let north = z; north < z + sizeZ; north += GRID)
        seen.set(`${west} ${north}`, tile);
  }
  return seen;
}

/** The squares of the map whose image does not show the copy of what they show. */
function unlike(tiles: readonly PlacedTile[], on: TileWorld): string[] {
  const seen = view(tiles, on);
  const square = { sizeX: GRID, sizeZ: GRID };
  return [...seen].flatMap(([at, tile]) => {
    const [x, z] = at.split(" ").map(Number);
    if (x < 0 || z < 0 || x >= MAP || z >= MAP) return [];
    const images = tileCopies({ x, z, way: wayOf(tile) }, square, on);
    return copiesOf(tile, on).flatMap((copy, n) => {
      const image = seen.get(`${images[n]?.x} ${images[n]?.z}`);
      return image && look(image) === look(copy) ? [] : [at];
    });
  });
}

/** The tiles that have no copy where they should have one. */
const lonely = (tiles: readonly PlacedTile[], on: TileWorld) => {
  const looks = new Set(tiles.map(look));
  return tiles.filter((tile) =>
    copiesOf(tile, on).some((copy) => !looks.has(look(copy))),
  );
};

/** A map, some of its tiles, and a change to them. */
function drawn(kind: Symmetry, random: () => number) {
  const on = world(kind);
  const below = (n: number) => Math.floor(random() * n);
  const full = copyFolds(kind, MAP, MAP).length;
  let doc = emptyMapDoc();
  for (let left = 1 + below(5); left > 0; ) {
    const tile = all[below(all.length)];
    const way = { turn: below(4), mirror: below(2) === 1 };
    const at = { x: below(14) * GRID, z: below(14) * GRID };
    // One over an axis does not look alike on its own two halves.
    if (tileCopies({ ...at, way }, sides(tile, way), on).length < full)
      continue;
    doc = placeTile(doc, { set: "demo", tile, at, way }, on).doc;
    left--;
  }
  // The same tile again, over it and its copies, as a second click in one place put it.
  for (let n = 1 + below(3); n > 0; n--) {
    const tiles = tilesOf(doc);
    const one = tiles[below(tiles.length)];
    const looks = new Set([one, ...copiesOf(one, on)].map(look));
    const last = tiles.findLastIndex((tile) => looks.has(look(tile)));
    const twin = { ...one, id: `twin${n}` };
    doc = { ...doc, tiles: tiles.toSpliced(last + 1, 0, twin) };
  }

  const tiles = tilesOf(doc);
  const chosen = new Set<string>();
  const how = below(3);
  if (how === 2) {
    // A tile with all that is in the same place on every side.
    const one = tiles[below(tiles.length)];
    const looks = new Set([one, ...copiesOf(one, on)].map(look));
    for (const tile of tiles) if (looks.has(look(tile))) chosen.add(tile.id);
  } else
    for (let n = how === 0 ? 1 : 2 + below(3); n > 0; n--)
      chosen.add(tiles[below(tiles.length)].id);

  const by = { x: (below(5) - 2) * GRID, z: (below(5) - 2) * GRID };
  const changes = {
    move: () => moveTiles(doc, chosen, by, on),
    raise: () => raiseSome(doc, chosen, 8, on),
    turn: () => turnTiles(doc, chosen, by.x < 0 ? CLOCKWISE : WEST_TO_EAST, on),
    delete: () => deleteTiles(doc, chosen, on),
    front: () => restackTiles(doc, chosen, "front", on),
    back: () => restackTiles(doc, chosen, "back", on),
  };
  const names = Object.keys(changes) as (keyof typeof changes)[];
  const change = names[below(names.length)];
  return { on, tiles, chosen, change, by, after: tilesOf(changes[change]()) };
}

describe("a change to a map with the same tile twice in a place", () => {
  it.each(KINDS)("keeps both sides alike, %s", (kind) => {
    const random = mulberry32(6694);
    const cases = new Set<string>();
    const seen = { oneSide: 0, bothSides: 0, compared: 0 };
    for (let n = 0; n < 400; n++) {
      const { on, tiles, chosen, change, by, after } = drawn(kind, random);
      const wrong = { tiles, chosen: [...chosen], change, by, after };
      expect(unlike(tiles, on), "drawn").toEqual([]);
      expect(lonely(tiles, on), "drawn").toEqual([]);
      cases.add(JSON.stringify([tiles, [...chosen], change, by]));

      const picked = tiles.filter(({ id }) => chosen.has(id));
      const looks = new Set(picked.map(look));
      const both = picked.map((tile) =>
        copiesOf(tile, on).some((copy) => looks.has(look(copy))),
      );
      if (both.every(Boolean)) {
        seen.bothSides++;
        const old = new Set(tiles.map(({ id }) => id));
        const added = after.filter(({ id }) => !old.has(id));
        expect({ ...wrong, added }).toEqual({ ...wrong, added: [] });
      } else if (!both.some(Boolean)) {
        seen.oneSide++;
        const without = lonely(after, on);
        expect({ ...wrong, without }).toEqual({ ...wrong, without: [] });
        // One that has come to lie over an axis is not alike on its own two halves.
        const full = copyFolds(kind, MAP, MAP).length;
        if (after.some((tile) => copiesOf(tile, on).length < full)) continue;
        seen.compared++;
        const apart = unlike(after, on);
        expect({ ...wrong, apart }).toEqual({ ...wrong, apart: [] });
      }
    }
    expect(cases.size).toBeGreaterThan(390);
    expect(seen.oneSide).toBeGreaterThan(150);
    expect(seen.bothSides).toBeGreaterThan(80);
    expect(seen.compared).toBeGreaterThan(100);
  });

  it("is drawn with tiles that cover each other in part", () => {
    const random = mulberry32(6694);
    const covering = Array.from({ length: 200 }, () =>
      drawn("eastWest", random),
    ).filter(({ on, after }) =>
      after.some((a) =>
        after.some(
          (b) => look(a) !== look(b) && overlap(area(a, on), area(b, on)),
        ),
      ),
    );
    expect(covering.length).toBeGreaterThan(30);
  });
});
