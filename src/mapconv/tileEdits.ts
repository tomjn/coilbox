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
 *
 * Where the world has a symmetry, placing a tile adds its copies, and an edit changes the
 * copies of each tile with it. The document has no link between a tile and its copies.
 * They are found by where they are and how they lie, as `featureEdits.ts` finds those of
 * a feature.
 */

import type { TileEdges, TileInfo } from "./bindings";
import {
  type MapDoc,
  type MapFeature,
  type MapPoint,
  type Mark,
  markPath,
  type PlacedTile,
} from "./mapDoc";
import { clearCopies, copiedArea, symmetryCopies } from "./placedCopies";
import type { Symmetry } from "./symmetry";
import { fillTiles } from "./tileFill";
import { squareOwners, TILE_GRID, type TileArea, touching } from "./tileGround";
import {
  between,
  combined,
  headingOf,
  offsetOf,
  placeOf,
  sameWay,
  sides,
  type TileWay,
  UNTURNED,
  wayFields,
  wayOf,
} from "./tileTurn";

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
  /** What a placed tile covers as it lies, whether it can be read or not. */
  sizeOf: (tile: PlacedTile) => TileSize;
  /** What placing and editing keep both sides alike by. */
  symmetry?: Symmetry;
}

/** Closer than this in elmos, two features are in one place. Moving a tile adds up
 *  fractions in another order than placing it does. */
const SAME_PLACE = 0.01;

export interface TileSize {
  sizeX: number;
  sizeZ: number;
  /** Nothing says what the size is, so this is one that some tile could have. */
  guessed?: boolean;
}

const tilesOf = (doc: MapDoc): PlacedTile[] => doc.tiles ?? [];

const areaOf = (
  tile: PlacedTile,
  world: Pick<TileWorld, "sizeOf">,
): TileArea => {
  const { sizeX, sizeZ } = world.sizeOf(tile);
  return { x: tile.x, z: tile.z, sizeX, sizeZ };
};

/** Whether the tile with a number in the list shows at a place that is on it. On a line of
 *  the grid it does where any square beside the line shows it, so that a tile and its
 *  mirror image have the same features. */
function shows(tiles: readonly PlacedTile[], world: TileWorld) {
  const across = world.width / TILE_GRID;
  const down = world.height / TILE_GRID;
  const areas = tiles.map((tile) => areaOf(tile, world));
  const { squares } = squareOwners(across, down, areas);
  return ({ x, z }: MapPoint, tile: number) => {
    if (x < 0 || z < 0 || x > world.width || z > world.height) return false;
    const columns = touching(x / 8, across);
    return touching(z / 8, down).some((row) =>
      columns.some((column) => squares[row * across + column] === tile),
    );
  };
}

/** Notes which features stand where, to find another of the same name in one place. */
function standing() {
  const all = new Map<string, MapFeature[]>();
  const key = (name: string, x: number, z: number) =>
    `${name.toLowerCase()} ${Math.floor(x)} ${Math.floor(z)}`;
  return {
    add: (feature: MapFeature) => {
      const at = key(feature.name, feature.x, feature.z);
      all.set(at, [...(all.get(at) ?? []), feature]);
    },
    /** Whether one that is not of the same tile has the place. */
    has: ({ name, x, z, tile }: MapFeature) =>
      [-SAME_PLACE, SAME_PLACE].some((dx) =>
        [-SAME_PLACE, SAME_PLACE].some((dz) =>
          all
            .get(key(name, x + dx, z + dz))
            ?.some(
              (one) =>
                one.tile !== tile &&
                Math.abs(one.x - x) < SAME_PLACE &&
                Math.abs(one.z - z) < SAME_PLACE,
            ),
        ),
      ),
  };
}

type FeaturePlace = MapPoint & { rot: number };

/** Where a feature of a tile goes on the map, and which way it faces there. `size` is that
 *  of the tile before it is turned. */
function featurePlace(
  placed: PlacedTile,
  size: TileSize,
  feature: FeaturePlace,
): FeaturePlace {
  const way = wayOf(placed);
  const { x, z } = placeOf(feature, { x: size.sizeX, z: size.sizeZ }, way);
  return {
    x: placed.x + x,
    z: placed.z + z,
    rot: headingOf(feature.rot, way),
  };
}

/** The marks of a feature that is turned. Their pictures are not turned over. */
const turnedMarks = (marks: readonly Mark[], way: TileWay): Mark[] =>
  marks.map((mark) => ({ ...mark, ...offsetOf(mark, way) }));

const samePlace = (a: FeaturePlace, b: FeaturePlace) => {
  // Headings of 0 and 360 are one.
  const apart = Math.abs(a.rot - b.rot) % 360;
  return (
    Math.abs(a.x - b.x) < SAME_PLACE &&
    Math.abs(a.z - b.z) < SAME_PLACE &&
    Math.min(apart, 360 - apart) < SAME_PLACE
  );
};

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
      samePlace(feature, featurePlace(placed, own, its))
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
 * Where two tiles have the same feature in one place, as a tile and its copy can on the
 * axis, there is one.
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
  const there = standing();
  for (const feature of doc.features)
    if (feature.tile === undefined) there.add(feature);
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
      const own = asAuthors(feature);
      features.push(own);
      there.add(own);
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
    const its = number === undefined ? undefined : own?.features[number];
    const turn = between(wayOf(from), wayOf(placed));
    const at =
      own && its
        ? featurePlace(placed, own, its)
        : // Where the tile cannot be read, all that is known is how it moved and turned.
          featurePlace({ ...placed, ...turn }, world.sizeOf(from), {
            ...feature,
            x: feature.x - from.x,
            z: feature.z - from.z,
          });
    if (!shown(at, to) || there.has({ ...feature, ...at })) {
      touched = true;
      continue;
    }
    there.add({ ...feature, ...at });
    const turned = !sameWay(turn, UNTURNED);
    if (!turned && samePlace(at, feature) && number === feature.tileFeature) {
      features.push(feature);
      continue;
    }
    touched = true;
    features.push({
      ...feature,
      ...at,
      ...(turned &&
        feature.marks && { marks: turnedMarks(feature.marks, turn) }),
      ...(number !== undefined && { tileFeature: number }),
    });
  }

  const next = withTaken(wanted, taken.all);
  // Where two tiles have the same feature in one place, the author took it from both.
  const theirs = standing();
  next.forEach((placed, to) => {
    const own = world.find(placed.set, placed.tile)?.tile;
    for (const number of placed.taken ?? []) {
      const its = own?.features[number];
      if (!own || !its) continue;
      const at = featurePlace(placed, own, its);
      if (shown(at, to)) theirs.add({ ...its, ...at, tile: placed.id });
    }
  });
  let named = doc;
  next.forEach((placed, to) => {
    const own = world.find(placed.set, placed.tile);
    own?.tile.features.forEach(({ marks, ...feature }, number) => {
      if (placed.taken?.includes(number) || done.get(placed.id)?.has(number))
        return;
      const at = featurePlace(placed, own.tile, feature);
      const added: MapFeature = {
        ...feature,
        ...at,
        tile: placed.id,
        tileFeature: number,
      };
      if (!shown(at, to) || there.has(added) || theirs.has(added)) return;
      touched = true;
      there.add(added);
      if (marks)
        added.marks = turnedMarks(marks, wayOf(placed)).map((mark) => {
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
export function newIds(doc: MapDoc): () => string {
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

export const overlap = (a: TileArea, b: TileArea) =>
  a.x < b.x + b.sizeX &&
  b.x < a.x + a.sizeX &&
  a.z < b.z + b.sizeZ &&
  b.z < a.z + a.sizeZ;

/** Where a tile lies on the map, and which way. */
export type TilePlace = MapPoint & { way: TileWay };

/**
 * Where the symmetry puts the copies of a tile, in the order of `copyFolds`, without those
 * that `clearCopies` leaves out for a tile that reaches over an axis. `size` is that of the
 * tile as it lies.
 */
export function tileCopies(
  { x, z, way }: TilePlace,
  { sizeX, sizeZ, guessed }: TileSize,
  { symmetry = "none", width, height }: Omit<TileWorld, "find" | "sizeOf">,
): TilePlace[] {
  if (guessed) return [];
  const area = { x, z, sizeX, sizeZ };
  const copies = symmetryCopies(symmetry, width, height).map((copy) => ({
    area: copiedArea(area, copy),
    way: combined(way, copy.way),
  }));
  return clearCopies({ area, way }, copies, symmetry, (a, b) =>
    overlap(a.area, b.area),
  ).map(({ area, way }) => ({ x: area.x, z: area.z, way }));
}

const copiesOf = (tile: PlacedTile, world: Omit<TileWorld, "find">) =>
  tileCopies(
    { x: tile.x, z: tile.z, way: wayOf(tile) },
    world.sizeOf(tile),
    world,
  );

/** A tile put somewhere else. */
export function laid(tile: PlacedTile, { x, z, way }: TilePlace): PlacedTile {
  const { turn: _, mirror: __, ...rest } = tile;
  return { ...rest, x, z, ...wayFields(way) };
}

/** What two tiles have in common when one is the other in the same place. */
const sameKey = (tile: PlacedTile) => {
  const { turn, mirror } = wayOf(tile);
  const { set, tile: id, x, z, height } = tile;
  return JSON.stringify([set, id, x, z, turn, mirror, height]);
};

/** The tile that is the same as this one in the same place, with nothing over it. */
function showing(
  tile: PlacedTile,
  others: readonly PlacedTile[],
  world: TileWorld,
): PlacedTile | undefined {
  const area = areaOf(tile, world);
  const top = others.findLast((one) => overlap(areaOf(one, world), area));
  return top && sameKey(top) === sameKey(tile) ? top : undefined;
}

/** New copies of a tile, but for one that lies there already with nothing over it. */
function newCopies(
  tile: PlacedTile,
  others: readonly PlacedTile[],
  id: () => string,
  world: TileWorld,
): PlacedTile[] {
  return copiesOf(tile, world).flatMap((place) => {
    const copy = laid(tile, place);
    return showing(copy, others, world) ? [] : [{ ...copy, id: id() }];
  });
}

/** What lies where a tile has a copy. */
interface Found {
  /** The ids of the tiles that change with it. */
  copies: string[];
  /** The ids of the copies that another tile keeps, one that is the same in the same place.
   *  This tile needs one of its own then. */
  kept: string[];
}

/** What a tile's copies are, one for each of `copiesOf`. */
interface FoundCopies {
  at: Found[];
  /** Whether a tile that is the same in the same place stays there, over this one. */
  under: boolean;
  /** Whether a copy of it is in `ids` too. The author has said what changes on both sides
   *  then, so nothing is added for it. */
  both: boolean;
}

const idsOf = ({ at }: FoundCopies): string[] =>
  at.flatMap(({ copies }) => copies);

/**
 * The copies of each tile in `ids`, in the order of `copyFolds`. A tile is the copy of one
 * other at most, and one in `ids` is never a copy.
 *
 * A project can have a tile twice in one place, on one side alone. Where all that are the
 * same in a place are in `ids`, all the copies there change with them. Otherwise the top
 * copy is that of the top tile, and so on down. Where there are fewer copies than tiles,
 * those that are not in `ids` have them first, so that a change to one tile takes no copy
 * from another.
 */
function foundCopies(
  tiles: readonly PlacedTile[],
  ids: ReadonlySet<string>,
  world: Omit<TileWorld, "find">,
): Map<string, FoundCopies> {
  const stacks = new Map<string, string[]>();
  if (world.symmetry && world.symmetry !== "none")
    for (const tile of tiles) {
      const key = sameKey(tile);
      const same = stacks.get(key);
      if (same) same.push(tile.id);
      else stacks.set(key, [tile.id]);
    }
  const taken = new Set<string>();
  /** Those of `all` that are no other tile's, which this one takes. */
  const take = (all: string[]) => {
    const free = all.filter((id) => !ids.has(id) && !taken.has(id));
    for (const id of free) taken.add(id);
    return free;
  };
  const copiesIn = (tile: PlacedTile): FoundCopies => {
    const own = stacks.get(sameKey(tile)) ?? [];
    const staying = own.filter((id) => !ids.has(id));
    const there = copiesOf(tile, world).map(
      (place) => stacks.get(sameKey(laid(tile, place))) ?? [],
    );
    const both = there.some((all) => all.some((id) => ids.has(id)));
    if (staying.length === 0) {
      const at = there.map((all) => ({ copies: take(all), kept: [] }));
      return { at, under: false, both };
    }
    const first = [
      ...staying.toReversed(),
      ...own.filter((id) => ids.has(id)).toReversed(),
    ];
    const at = there.map((all): Found => {
      const having = new Set(first.slice(0, all.length));
      if (!having.has(tile.id))
        return { copies: [], kept: both || all.length === 0 ? [] : all };
      const fromTop = own.filter((id) => having.has(id)).toReversed();
      const id = all.toReversed()[fromTop.indexOf(tile.id)];
      return { copies: take([id]), kept: [] };
    });
    const under = own.lastIndexOf(staying[staying.length - 1]);
    return { at, under: under > own.indexOf(tile.id), both };
  };
  return new Map(
    tiles
      .filter((tile) => ids.has(tile.id))
      .map((tile) => [tile.id, copiesIn(tile)]),
  );
}

/** The ids of the copies that change with a tile. */
export function copiesWith(
  doc: MapDoc,
  id: string,
  world: Omit<TileWorld, "find">,
): string[] {
  const found = foundCopies(tilesOf(doc), new Set([id]), world).get(id);
  return found ? idsOf(found) : [];
}

/**
 * `changed`, which is the document's tiles with those in `ids` changed, with their copies
 * changed to match. A tile that comes to reach over an axis loses the copies that it cannot
 * have there, and one that no longer does gets them. One that shared its copies with another
 * tile leaves them to it and gets its own.
 */
function withCopies(
  doc: MapDoc,
  changed: PlacedTile[],
  ids: ReadonlySet<string>,
  world: TileWorld,
): PlacedTile[] {
  const found = foundCopies(tilesOf(doc), ids, world);
  const moved = new Map<string, TilePlace & { height: number }>();
  const gone = new Set<string>();
  const wanting: {
    tile: PlacedTile;
    its: FoundCopies;
    places?: TilePlace[];
  }[] = [];
  for (const tile of changed) {
    const its = found.get(tile.id);
    if (!its) continue;
    const places = copiesOf(tile, world);
    if (its.at.length === places.length) {
      its.at.forEach(({ copies }, n) => {
        for (const id of copies)
          moved.set(id, { ...places[n], height: tile.height });
      });
      const own = places.filter((_, n) => its.at[n].kept.length > 0);
      if (own.length > 0) wanting.push({ tile, its, places: own });
    } else {
      for (const id of idsOf(its)) gone.add(id);
      if (!its.both || places.length > its.at.length)
        wanting.push({ tile, its });
    }
  }
  if (moved.size + gone.size + wanting.length === 0) return changed;
  const next = changed
    .filter((tile) => !gone.has(tile.id))
    .map((tile) => {
      const to = moved.get(tile.id);
      return to ? { ...laid(asOwn(tile), to), height: to.height } : tile;
    });
  const id = newIds(doc);
  for (const { tile, its, places } of wanting) {
    const made = places
      ? places.map((place) => ({ ...laid(tile, place), id: id() }))
      : newCopies(tile, next, id, world);
    // With this one, over or under the copies that another tile keeps, as this one is to that
    // tile. It can be moved to their side, so it is over or under them too.
    const beside = new Set([tile.id, ...its.at.flatMap(({ kept }) => kept)]);
    const isBeside = ({ id }: PlacedTile) => beside.has(id);
    const at = its.under
      ? next.findIndex(isBeside)
      : next.findLastIndex(isBeside);
    next.splice(next.indexOf(tile), 1);
    next.splice(at, 0, tile, ...made);
  }
  return next;
}

/** Adds a tile on top of the others, with its copies at the same height. That is the one
 *  stored in its set unless `height` is another. Where the same tile lies there already with
 *  nothing over it, that one is the answer and nothing is added. */
export function placeTile(
  doc: MapDoc,
  {
    set,
    tile,
    at,
    way = UNTURNED,
    height = tile.baseHeight,
  }: {
    set: string;
    tile: TileInfo;
    at: MapPoint;
    way?: TileWay;
    height?: number;
  },
  world: TileWorld,
): { doc: MapDoc; id: string } {
  const id = newIds(doc);
  const placed: PlacedTile = {
    id: id(),
    set,
    tile: tile.id,
    x: at.x,
    z: at.z,
    height,
    sizeX: tile.sizeX,
    sizeZ: tile.sizeZ,
    ...wayFields(way),
  };
  const tiles = tilesOf(doc);
  const there = showing(placed, tiles, world);
  if (there) return { doc, id: there.id };
  const copies = newCopies(placed, tiles, id, world);
  return {
    doc: withTiles(doc, [...tiles, placed, ...copies], world),
    id: placed.id,
  };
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

/** The document with each tile in `ids` changed, and their copies. */
function editTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  world: TileWorld,
  change: (tile: PlacedTile) => PlacedTile,
): MapDoc {
  const tiles = tilesOf(doc);
  if (!tiles.some((tile) => ids.has(tile.id))) return doc;
  const changed = tiles.map((tile) =>
    ids.has(tile.id) ? asOwn(change(tile)) : tile,
  );
  return withTiles(doc, withCopies(doc, changed, ids, world), world);
}

const movedBy = (tile: PlacedTile, by: MapPoint): PlacedTile => ({
  ...tile,
  x: tile.x + by.x,
  z: tile.z + by.z,
});

/** The tiles in `ids` and their copies as they are once moved by `by`, those in `ids`
 *  first. */
export function draggedTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  by: MapPoint,
  world: TileWorld,
): PlacedTile[] {
  const tiles = tilesOf(doc);
  const changed = tiles.map((tile) =>
    ids.has(tile.id) ? movedBy(tile, by) : tile,
  );
  const before = new Set(tiles);
  const after = withCopies(doc, changed, ids, world).filter(
    (tile) => !before.has(tile),
  );
  return [
    ...after.filter((tile) => ids.has(tile.id)),
    ...after.filter((tile) => !ids.has(tile.id)),
  ];
}

/** Moves tiles by `by`, which is on the grid. */
export function moveTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  by: MapPoint,
  world: TileWorld,
): MapDoc {
  if (by.x === 0 && by.z === 0) return doc;
  return editTiles(doc, ids, world, (tile) => movedBy(tile, by));
}

/**
 * The tiles with those in `ids` turned as one piece round the middle of the area they
 * cover together, so that tiles that fit go on fitting. Null where that cannot be done: the
 * size of one is not known, or they would not all keep a square on the map.
 */
export function turnedTiles(
  tiles: readonly PlacedTile[],
  ids: ReadonlySet<string>,
  way: TileWay,
  world: Pick<TileWorld, "width" | "height" | "sizeOf">,
): PlacedTile[] | null {
  const { sizeOf } = world;
  const chosen = tiles.filter((tile) => ids.has(tile.id));
  if (chosen.length === 0) return null;
  if (chosen.some((tile) => sizeOf(tile).guessed)) return null;
  const edges = chosen.map((tile) => {
    const { sizeX, sizeZ } = sizeOf(tile);
    return { ...tile, east: tile.x + sizeX, south: tile.z + sizeZ };
  });
  const west = Math.min(...edges.map((tile) => tile.x));
  const north = Math.min(...edges.map((tile) => tile.z));
  const area = {
    x: Math.max(...edges.map((tile) => tile.east)) - west,
    z: Math.max(...edges.map((tile) => tile.south)) - north,
  };
  // The middle can be between two lines of the grid. Cut towards zero, four turns end where
  // they began.
  const across = way.turn % 2 === 0 ? 0 : area.x - area.z;
  const by = Math.trunc(across / 2 / TILE_GRID) * TILE_GRID;
  const corners = new Map(
    edges.map(({ id, x, z, east, south }) => {
      const a = placeOf({ x: x - west, z: z - north }, area, way);
      const b = placeOf({ x: east - west, z: south - north }, area, way);
      return [
        id,
        {
          x: west + by + Math.min(a.x, b.x),
          z: north - by + Math.min(a.z, b.z),
        },
      ];
    }),
  );
  const turned = tiles.map((tile) => {
    const at = corners.get(tile.id);
    if (!at) return tile;
    const { turn: _, mirror: __, ...rest } = asOwn(tile);
    return { ...rest, ...at, ...wayFields(combined(wayOf(tile), way)) };
  });
  const back = clampTileMove(turned, ids, { x: 0, z: 0 }, sizeOf, world);
  const held = turned.map((tile) =>
    ids.has(tile.id)
      ? { ...tile, x: tile.x + back.x, z: tile.z + back.z }
      : tile,
  );
  const onMap = (tile: PlacedTile) => {
    const { sizeX, sizeZ } = sizeOf(tile);
    return (
      Math.min(world.width, tile.x + sizeX) > Math.max(0, tile.x) &&
      Math.min(world.height, tile.z + sizeZ) > Math.max(0, tile.z)
    );
  };
  return held.every((tile) => !ids.has(tile.id) || onMap(tile)) ? held : null;
}

/** Turns or mirrors tiles together, with their features. */
export function turnTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  way: TileWay,
  world: TileWorld,
): MapDoc {
  const turned = turnedTiles(tilesOf(doc), ids, way, world);
  return turned
    ? withTiles(doc, withCopies(doc, turned, ids, world), world)
    : doc;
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

/** Raises or lowers each of these tiles. */
export function raiseSome(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  by: number,
  world: TileWorld,
): MapDoc {
  return by === 0
    ? doc
    : editTiles(doc, ids, world, (tile) => raised(tile, by));
}

export function deleteTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  world: TileWorld,
): MapDoc {
  const tiles = tilesOf(doc);
  const copies = [...foundCopies(tiles, ids, world).values()].flatMap(idsOf);
  const gone = new Set([...ids, ...copies]);
  const kept = tiles.filter((tile) => !gone.has(tile.id));
  return kept.length === tiles.length ? doc : withTiles(doc, kept, world);
}

/** Puts tiles over or under all the others, in the order they were in. Each has its copies
 *  beside it, so that tiles cover each other alike on both sides. */
export function restackTiles(
  doc: MapDoc,
  ids: ReadonlySet<string>,
  to: "front" | "back",
  world: TileWorld,
): MapDoc {
  const tiles = tilesOf(doc);
  const found = foundCopies(tiles, ids, world);
  // The tile that each belongs with.
  const first = new Map<string, string>();
  for (const [id, its] of found)
    for (const one of [id, ...idsOf(its)]) first.set(one, id);
  const rest = tiles.filter((tile) => !first.has(tile.id));
  const groups = new Map<string, PlacedTile[]>();
  for (const tile of tiles) {
    const of = first.get(tile.id);
    if (of) groups.set(of, [...(groups.get(of) ?? []), asOwn(tile)]);
  }
  const stacked = (moved: PlacedTile[]) =>
    to === "front" ? [...rest, ...moved] : [...moved, ...rest];
  const same = stacked([...groups.values()].flat());
  if (same.every((tile, at) => tile === tiles[at])) return doc;
  // One that shared its copies leaves them where they are, and gets its own.
  const newId = newIds(doc);
  const moved = [...groups].flatMap(([id, group]) => {
    const tile = group.find((one) => one.id === id);
    if (!tile) return group;
    const own = copiesOf(tile, world)
      .filter((_, n) => found.get(id)?.at[n].kept.length)
      .map((place) => ({ ...laid(tile, place), id: newId() }));
    return [...group, ...own];
  });
  return withTiles(doc, stacked(moved), world);
}

/**
 * Covers the map with tiles of one size, under the tiles the author placed. What the last
 * Fill put down and nobody has moved since goes, or the new ground would lie hidden under
 * it. `tiles` stand for each other, as `groupOf` finds them. `edges` are those of a tile
 * that has no group.
 */
export function fillMap(
  doc: MapDoc,
  {
    set,
    tiles,
    way = UNTURNED,
    edges,
  }: {
    set: string;
    tiles: readonly TileInfo[];
    way?: TileWay;
    edges?: TileEdges;
  },
  world: TileWorld,
): MapDoc {
  if (tiles.length === 0) return doc;
  const id = newIds(doc);
  const { sizeX, sizeZ } = sides(tiles[0], way);
  const columns = Math.ceil(world.width / sizeX);
  const rows = Math.ceil(world.height / sizeZ);
  const ground = fillTiles(tiles, way, columns, rows, edges).map(
    ({ tile, way }, n): PlacedTile => ({
      id: id(),
      set,
      tile: tile.id,
      x: (n % columns) * sizeX,
      z: Math.floor(n / columns) * sizeZ,
      height: tile.baseHeight,
      sizeX: tile.sizeX,
      sizeZ: tile.sizeZ,
      ...wayFields(way),
      fill: true,
    }),
  );
  const placed = tilesOf(doc).filter((one) => !one.fill);
  return withTiles(doc, [...ground, ...placed], world);
}

const raised = (tile: PlacedTile, by: number): PlacedTile => ({
  ...tile,
  // Without the digits that adding fractions leaves behind.
  height: Math.round((tile.height + by) * 1000) / 1000,
});

/** Raises every tile, as the Sea level control moves the author's own ground. */
export function raiseTiles(doc: MapDoc, by: number): MapDoc {
  const tiles = tilesOf(doc);
  if (tiles.length === 0 || by === 0) return doc;
  return { ...doc, tiles: tiles.map((tile) => raised(tile, by)) };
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
