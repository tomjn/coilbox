/**
 * What the Tiles tool does to a map's terrain tiles (issue #6445).
 *
 * Every function takes the document and answers a new one, so an action is one change
 * and one undo step. All of them end in `withTiles`, which keeps the features that came
 * with the tiles in step: a feature of a tile is on the map while the ground under it
 * shows that tile. So one goes when its tile is deleted, covered or hung over the edge,
 * and comes back when it is not. One that the author has edited or deleted is theirs. It
 * is left alone, and `withAuthorsFeatures` keeps its number on the tile so that it does
 * not come back.
 */

import type { TileInfo } from "./bindings";
import {
  type MapDoc,
  type MapFeature,
  type MapPoint,
  markPath,
  type PlacedTile,
} from "./mapDoc";
import { NO_TILE, squareOwners, TILE_GRID, type TileArea } from "./tileGround";

/** A tile as a project has it. */
export interface OwnTile {
  tile: TileInfo;
  /** The pictures of its features' marks by name, as paths in the project. */
  markPictures: Record<string, string>;
}

/** What an edit needs beside the document. */
export interface TileWorld {
  /** The map's sides in elmos. */
  width: number;
  height: number;
  /** The project's copy of a tile, or undefined for one that cannot be read. */
  find: (set: string, tile: string) => OwnTile | undefined;
  /** What a placed tile covers, whether it can be read or not. */
  sizeOf: (tile: PlacedTile) => TileSize;
}

/** Closer than this in elmos, two features are in one place. Moving a tile adds up
 *  fractions in another order than placing it does. */
const SAME_PLACE = 0.01;

export interface TileSize {
  sizeX: number;
  sizeZ: number;
}

const tilesOf = (doc: MapDoc): PlacedTile[] => doc.tiles ?? [];

/** Which of `tiles` shows at a place on the map, by its number in the list. */
function shows(tiles: readonly PlacedTile[], world: TileWorld) {
  const across = world.width / TILE_GRID;
  const down = world.height / TILE_GRID;
  const areas = tiles.map((tile): TileArea => {
    const { sizeX, sizeZ } = world.sizeOf(tile);
    return { x: tile.x, z: tile.z, sizeX, sizeZ };
  });
  const { squares } = squareOwners(across, down, areas);
  return ({ x, z }: MapPoint) => {
    if (x < 0 || z < 0 || x > world.width || z > world.height) return NO_TILE;
    const column = Math.min(across - 1, Math.floor(x / TILE_GRID));
    const row = Math.min(down - 1, Math.floor(z / TILE_GRID));
    return squares[row * across + column];
  };
}

/** Where a feature of a tile goes on the map. */
function featurePlace(placed: PlacedTile, { x, z }: MapPoint): MapPoint {
  return { x: placed.x + x, z: placed.z + z };
}

const samePlace = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) < SAME_PLACE && Math.abs(a.z - b.z) < SAME_PLACE;

/** A feature without its tile, which makes it the author's. */
function asAuthors(feature: MapFeature): MapFeature {
  const { tile: _, tileFeature: __, ...own } = feature;
  return own;
}

/** The tiles with the features in `taken`, by tile id, no longer theirs to bring. */
function withTaken(
  tiles: PlacedTile[],
  taken: ReadonlyMap<string, readonly number[]>,
): PlacedTile[] {
  if (taken.size === 0) return tiles;
  return tiles.map((tile) => {
    const more = taken.get(tile.id);
    return more
      ? { ...tile, taken: [...new Set([...(tile.taken ?? []), ...more])] }
      : tile;
  });
}

/** Notes numbers by tile id. */
function noted() {
  const all = new Map<string, number[]>();
  const add = ({ tile, tileFeature }: MapFeature) => {
    if (tile === undefined || tileFeature === undefined) return;
    all.set(tile, [...(all.get(tile) ?? []), tileFeature]);
  };
  return { all, add };
}

/**
 * `next`, which the author made from `doc` with anything but the Tiles tool. A feature
 * of a tile that they changed or deleted is theirs from now on, and its tile has it as
 * taken.
 */
export function withAuthorsFeatures(doc: MapDoc, next: MapDoc): MapDoc {
  if (next.features === doc.features || !doc.tiles?.length) return next;
  const key = ({ tile, tileFeature }: MapFeature) => `${tile} ${tileFeature}`;
  const before = new Map<string, MapFeature>();
  for (const feature of doc.features)
    if (feature.tile !== undefined) before.set(key(feature), feature);
  const features = next.features.map((feature) => {
    if (feature.tile === undefined) return feature;
    const was = before.get(key(feature));
    const same =
      was === feature || JSON.stringify(was) === JSON.stringify(feature);
    if (!same) return asAuthors(feature);
    // Another with its number is a copy of it.
    before.delete(key(feature));
    return feature;
  });
  // What is left was changed or deleted.
  const taken = noted();
  for (const feature of before.values()) taken.add(feature);
  return {
    ...next,
    features,
    tiles: withTaken(next.tiles ?? [], taken.all),
  };
}

/** The number in its tile of a feature that has none written, or that has moved. */
function numberOf(
  feature: MapFeature,
  placed: PlacedTile,
  own: TileInfo,
  used: ReadonlySet<number>,
): number | undefined {
  const is = (number: number) => {
    const its = own.features[number];
    return (
      its?.name === feature.name &&
      its.rot === feature.rot &&
      samePlace(feature, featurePlace(placed, its))
    );
  };
  if (feature.tileFeature !== undefined)
    return is(feature.tileFeature) ? feature.tileFeature : undefined;
  const found = own.features.findIndex((_, at) => !used.has(at) && is(at));
  return found < 0 ? undefined : found;
}

/**
 * The document with `wanted` as its tiles, and their features to match: each that the
 * author has not taken is on the map where the ground shows its tile, and nowhere else.
 */
export function withTiles(
  doc: MapDoc,
  wanted: PlacedTile[],
  world: TileWorld,
): MapDoc {
  const was = new Map(tilesOf(doc).map((tile) => [tile.id, tile]));
  const is = new Map(wanted.map((tile, at) => [tile.id, at]));
  const shown = shows(wanted, world);
  // The numbers of the features that are dealt with, by tile.
  const done = new Map<string, Set<number>>();
  const taken = noted();

  let touched = false;
  const features: MapFeature[] = [];
  for (const feature of doc.features) {
    if (feature.tile === undefined) {
      features.push(feature);
      continue;
    }
    const from = was.get(feature.tile);
    const own = from && world.find(from.set, from.tile)?.tile;
    const used = done.get(feature.tile) ?? new Set();
    done.set(feature.tile, used);
    const number =
      from && own ? numberOf(feature, from, own, used) : feature.tileFeature;
    // Changed where nothing took note of it, as in a coilbox that has no tiles.
    if (!from || (own && number === undefined)) {
      touched = true;
      features.push(asAuthors(feature));
      taken.add(feature);
      continue;
    }
    const to = is.get(feature.tile);
    if (to === undefined) {
      touched = true;
      continue;
    }
    if (number !== undefined) used.add(number);
    const placed = wanted[to];
    // Where the tile cannot be read, all that is known is how far it moved.
    const its = number === undefined ? undefined : own?.features[number];
    const at = its
      ? featurePlace(placed, its)
      : {
          x: feature.x + placed.x - from.x,
          z: feature.z + placed.z - from.z,
        };
    if (shown(at) !== to) {
      touched = true;
      continue;
    }
    if (samePlace(at, feature) && number === feature.tileFeature) {
      features.push(feature);
      continue;
    }
    touched = true;
    features.push({
      ...feature,
      ...at,
      ...(number !== undefined && { tileFeature: number }),
    });
  }

  const next = withTaken(wanted, taken.all);
  let named = doc;
  next.forEach((placed, to) => {
    const own = world.find(placed.set, placed.tile);
    own?.tile.features.forEach(({ marks, ...feature }, number) => {
      if (placed.taken?.includes(number) || done.get(placed.id)?.has(number))
        return;
      const at = featurePlace(placed, feature);
      if (shown(at) !== to) return;
      touched = true;
      const added: MapFeature = {
        ...feature,
        ...at,
        tile: placed.id,
        tileFeature: number,
      };
      if (marks)
        added.marks = marks.map((mark) => {
          const [doc, picture] = nameMark(named, placed.set, mark.picture, own);
          named = doc;
          return { ...mark, picture };
        });
      features.push(added);
    });
  });
  return { ...named, tiles: next, ...(touched && { features }) };
}

/** The document with the picture that a tile's mark uses in it, and the name it has
 *  there. Two sets can have different pictures of one name. */
function nameMark(
  doc: MapDoc,
  set: string,
  name: string,
  own: OwnTile,
): [MapDoc, string] {
  const path = own.markPictures[name];
  if (path === undefined) return [doc, name];
  for (let count = 1; ; count++) {
    const tried =
      count === 1
        ? name
        : count === 2
          ? `${set}-${name}`
          : `${set}-${name}-${count}`;
    const there = markPath(doc, tried);
    if (there === path) return [doc, tried];
    if (there === undefined)
      return [
        { ...doc, markPictures: { ...doc.markPictures, [tried]: path } },
        tried,
      ];
  }
}

/** Gives ids that no tile has, and that no feature names. */
function newIds(doc: MapDoc): () => string {
  let last = 0;
  const count = (id: string | undefined) => {
    const number = /^t(\d+)$/.exec(id ?? "")?.[1];
    if (number) last = Math.max(last, Number(number));
  };
  for (const tile of tilesOf(doc)) count(tile.id);
  for (const feature of doc.features) count(feature.tile);
  return () => {
    last += 1;
    return `t${last}`;
  };
}

/** The corner that puts a tile's middle nearest `point`, on the grid and with a square
 *  or more on the map. */
export function snapTile(
  point: MapPoint,
  size: TileSize,
  world: Pick<TileWorld, "width" | "height">,
): MapPoint {
  const along = (middle: number, side: number, map: number) => {
    const at = Math.round((middle - side / 2) / TILE_GRID) * TILE_GRID;
    // Adding 0 takes the sign off a negative zero.
    return Math.min(map - TILE_GRID, Math.max(TILE_GRID - side, at)) + 0;
  };
  return {
    x: along(point.x, size.sizeX, world.width),
    z: along(point.z, size.sizeZ, world.height),
  };
}

/** The last tile in the list that covers a place, whether it can be read or not. */
export function tileAt(
  tiles: readonly PlacedTile[],
  sizeOf: (tile: PlacedTile) => TileSize,
  { x, z }: MapPoint,
): PlacedTile | undefined {
  return tiles.findLast((tile) => {
    const { sizeX, sizeZ } = sizeOf(tile);
    return (
      x >= tile.x && z >= tile.z && x < tile.x + sizeX && z < tile.z + sizeZ
    );
  });
}

/** Adds a tile on top of the others. */
export function placeTile(
  doc: MapDoc,
  { set, tile, at }: { set: string; tile: TileInfo; at: MapPoint },
  world: TileWorld,
): { doc: MapDoc; id: string } {
  const id = newIds(doc)();
  const placed: PlacedTile = {
    id,
    set,
    tile: tile.id,
    x: at.x,
    z: at.z,
    height: tile.baseHeight,
    sizeX: tile.sizeX,
    sizeZ: tile.sizeZ,
  };
  return { doc: withTiles(doc, [...tilesOf(doc), placed], world), id };
}

/** `by`, held so that every tile in `ids` keeps a square or more on the map. The tiles
 *  move together, so they keep their places beside each other. */
export function clampTileMove(
  tiles: readonly PlacedTile[],
  ids: ReadonlySet<string>,
  by: MapPoint,
  sizeOf: (tile: PlacedTile) => TileSize,
  world: Pick<TileWorld, "width" | "height">,
): MapPoint {
  let { x, z } = by;
  for (const tile of tiles) {
    if (!ids.has(tile.id)) continue;
    const { sizeX, sizeZ } = sizeOf(tile);
    x = Math.max(x, TILE_GRID - sizeX - tile.x);
    x = Math.min(x, world.width - TILE_GRID - tile.x);
    z = Math.max(z, TILE_GRID - sizeZ - tile.z);
    z = Math.min(z, world.height - TILE_GRID - tile.z);
  }
  return { x: x + 0, z: z + 0 };
}

/** A tile that the author has changed, which the next Fill leaves. */
function asOwn(tile: PlacedTile): PlacedTile {
  if (!tile.fill) return tile;
  const { fill: _, ...own } = tile;
  return own;
}

/** The document with each tile in `ids` changed. */
function editTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  world: TileWorld,
  change: (tile: PlacedTile) => PlacedTile,
): MapDoc {
  const tiles = tilesOf(doc);
  if (!tiles.some((tile) => ids.has(tile.id))) return doc;
  return withTiles(
    doc,
    tiles.map((tile) => {
      if (!ids.has(tile.id)) return tile;
      return asOwn(change(tile));
    }),
    world,
  );
}

/** Moves tiles by `by`, which is on the grid. */
export function moveTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  by: MapPoint,
  world: TileWorld,
): MapDoc {
  if (by.x === 0 && by.z === 0) return doc;
  return editTiles(doc, ids, world, (tile) => ({
    ...tile,
    x: tile.x + by.x,
    z: tile.z + by.z,
  }));
}

/** Stands the base of a tile `height` elmos above the water. */
export function setTileHeight(
  doc: MapDoc,
  id: string,
  height: number,
  world: TileWorld,
): MapDoc {
  return editTiles(doc, new Set([id]), world, (tile) => ({ ...tile, height }));
}

export function deleteTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  world: TileWorld,
): MapDoc {
  const tiles = tilesOf(doc);
  const kept = tiles.filter((tile) => !ids.has(tile.id));
  return kept.length === tiles.length ? doc : withTiles(doc, kept, world);
}

/** Puts tiles over or under all the others, in the order they were in. */
export function restackTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  to: "front" | "back",
  world: TileWorld,
): MapDoc {
  const tiles = tilesOf(doc);
  const moved = tiles.filter((tile) => ids.has(tile.id)).map(asOwn);
  const rest = tiles.filter((tile) => !ids.has(tile.id));
  const next = to === "front" ? [...rest, ...moved] : [...moved, ...rest];
  return next.every((tile, at) => tile === tiles[at])
    ? doc
    : withTiles(doc, next, world);
}

/**
 * Covers the map with a tile, under the tiles the author placed. What the last Fill put
 * down and nobody has moved since goes, or the new ground would lie hidden under it.
 */
export function fillMap(
  doc: MapDoc,
  { set, tile }: { set: string; tile: TileInfo },
  world: TileWorld,
): MapDoc {
  const id = newIds(doc);
  const ground: PlacedTile[] = [];
  for (let z = 0; z < world.height; z += tile.sizeZ)
    for (let x = 0; x < world.width; x += tile.sizeX)
      ground.push({
        id: id(),
        set,
        tile: tile.id,
        x,
        z,
        height: tile.baseHeight,
        sizeX: tile.sizeX,
        sizeZ: tile.sizeZ,
        fill: true,
      });
  const placed = tilesOf(doc).filter((one) => !one.fill);
  return withTiles(doc, [...ground, ...placed], world);
}

/** Raises every tile, as the Sea level control moves the author's own ground. */
export function raiseTiles(doc: MapDoc, by: number): MapDoc {
  const tiles = tilesOf(doc);
  if (tiles.length === 0 || by === 0) return doc;
  return {
    ...doc,
    tiles: tiles.map((tile) => ({
      ...tile,
      // Without the digits that adding fractions leaves behind.
      height: Math.round((tile.height + by) * 1000) / 1000,
    })),
  };
}

/** Whether a tile's edges are all at one height, so that copies of it join. */
export function hasLevelEdges(relief: {
  words: Uint16Array;
  columns: number;
}): boolean {
  const { words, columns } = relief;
  const rows = words.length / columns;
  for (let x = 0; x < columns; x++)
    if (words[x] !== words[0] || words[(rows - 1) * columns + x] !== words[0])
      return false;
  for (let z = 0; z < rows; z++)
    if (
      words[z * columns] !== words[0] ||
      words[z * columns + columns - 1] !== words[0]
    )
      return false;
  return true;
}
