/**
 * What Fill covers a map with (issue #6450). One tile over a whole map shows as a pattern,
 * so each copy is one of the tiles that stand for each other, and lies a way of its own.
 */

import { hashString, mulberry32, pick } from "../conquest/rng";
import type { TileEdges, TileInfo } from "./bindings";
import { EAST, NORTH, SOUTH, sideFit, sidesOf, WEST } from "./tileFit";
import { TILE_GRID } from "./tileGround";
import { combined, placeOf, sameWay, sides, type TileWay } from "./tileTurn";

export interface FillTile {
  tile: TileInfo;
  way: TileWay;
}

const WAYS: readonly TileWay[] = [0, 1, 2, 3].flatMap((turn) =>
  [false, true].map((mirror) => ({ turn, mirror })),
);

/** Whether a tile names a group. A set can come from anybody, so it can be anything. */
const isGrouped = ({ group }: TileInfo) =>
  typeof group === "string" && group !== "";

/** The tiles of a set that a Fill with `tile` uses: those of its group that have its size
 *  and its base, or `tile` alone. */
export function groupOf(
  tile: TileInfo,
  set: readonly TileInfo[],
): readonly TileInfo[] {
  if (!isGrouped(tile)) return [tile];
  const found = set.filter(
    (one) =>
      one.group === tile.group &&
      one.sizeX === tile.sizeX &&
      one.sizeZ === tile.sizeZ &&
      one.baseHeight === tile.baseHeight,
  );
  return found.length > 0 ? found : [tile];
}

/** The ways that keep the sides of `tile` as long as they are in `way`. */
const waysLike = ({ sizeX, sizeZ }: TileInfo, way: TileWay) =>
  WAYS.filter(({ turn }) => sizeX === sizeZ || turn % 2 === way.turn % 2);

/** Whether copies of a tile fit side by side whichever way each lies. */
function fitsEveryWay(tile: TileInfo, edges: TileEdges, way: TileWay): boolean {
  const { sizeX, sizeZ } = sides(edges, way);
  const [across, down] = [sizeX / TILE_GRID, sizeZ / TILE_GRID];
  const height = tile.baseHeight;
  const all = waysLike(tile, way).map((way) => sidesOf(edges, way));
  return all.every((a) =>
    all.every((b) => {
      const meets = (mine: number, side: number, its: number, other: number) =>
        sideFit(
          { side: a[mine * 4 + side], height },
          { side: b[its * 4 + other], height },
        ).fit === "fits";
      for (let row = 0; row < down; row++)
        if (!meets((row + 1) * across - 1, EAST, row * across, WEST))
          return false;
      for (let column = 0; column < across; column++)
        if (!meets((down - 1) * across + column, SOUTH, column, NORTH))
          return false;
      return true;
    }),
  );
}

/** Whether a Fill needs the edges of `tile` to know if its copies can be turned. The set
 *  says so for a tile with a group, and one with painted light is never turned. */
export const fillNeedsEdges = (tile: TileInfo) =>
  !tile.paintedLight && !isGrouped(tile);

/** The ways that a copy of `tile` can lie in a Fill, where the author chose `way`. */
function waysOf(
  tile: TileInfo,
  way: TileWay,
  edges: TileEdges | undefined,
): readonly TileWay[] {
  const turns = fillNeedsEdges(tile)
    ? edges !== undefined && fitsEveryWay(tile, edges, way)
    : !tile.paintedLight;
  return turns ? waysLike(tile, way) : [way];
}

/** Which side of the stored tile is along each side of one that lies some way, and from
 *  which end. */
function sidesAsStored(way: TileWay) {
  const stored = new Map<string, string>();
  for (const x of [0, 1])
    for (const z of [0, 1]) {
      const at = placeOf({ x, z }, { x: 1, z: 1 }, way);
      stored.set(`${at.x}${at.z}`, `${x}${z}`);
    }
  const side = (from: string, to: string) =>
    `${stored.get(from)} ${stored.get(to)}`;
  return {
    west: side("00", "01"),
    east: side("10", "11"),
    north: side("00", "10"),
    south: side("01", "11"),
  };
}

const STORED_SIDES = WAYS.map((way) => ({ way, sides: sidesAsStored(way) }));
const storedSides = (way: TileWay) =>
  (STORED_SIDES.find((one) => sameWay(one.way, way)) ?? STORED_SIDES[0]).sides;

/** Whether two that are side by side show as a pattern. `b` is east or south of `a`. */
function alike(a: FillTile, b: FillTile, side: "east" | "south"): boolean {
  if (a.tile !== b.tile) return false;
  if (sameWay(a.way, b.way)) return true;
  const [mine, its] = [storedSides(a.way), storedSides(b.way)];
  return side === "east" ? mine.east === its.west : mine.south === its.north;
}

/** What makes the sides of a Fill alike. Places are counted row by row. */
export interface FillSymmetry {
  /** Whether a place is on the side that the others are copies of. */
  isKept: (place: number) => boolean;
  /** The places of its copies, and how those lie. */
  copiesOf: (place: number) => { at: number; way: TileWay }[];
}

const NO_SYMMETRY: FillSymmetry = { isKept: () => true, copiesOf: () => [] };

/**
 * The tiles of a Fill, row by row from the north west. `tiles` stand for each other, and
 * `way` is how the author has the chosen one. `edges` are those of a tile that has no group:
 * without them, or where its sides do not all fit each other, every copy lies in `way`.
 *
 * Two copies of a tile that lie the same way are never side by side, and neither are a copy
 * and its own mirror image, which make a shape like a butterfly. Only a tile that can lie
 * one way alone has to break that, and one beside the axis of a mirror, which is next to its
 * own image. The choice goes by the place, so that a map is filled the same way each time.
 */
export function fillTiles(
  tiles: readonly TileInfo[],
  way: TileWay,
  columns: number,
  rows: number,
  edges?: TileEdges,
  { isKept, copiesOf }: FillSymmetry = NO_SYMMETRY,
): FillTile[] {
  const all = [...tiles]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap((tile) =>
      waysOf(tile, way, edges).map((way): FillTile => ({ tile, way })),
    );
  const out: FillTile[] = new Array(columns * rows);
  // Each row goes away from the axis. The other way, the last one would have to go with a
  // tile on both sides of it, and there can be none that does.
  const places = Array.from({ length: rows }, (_, row) => {
    const all = Array.from({ length: columns }, (_, n) => row * columns + n);
    return isKept(all[columns - 1]) ? all : all.reverse();
  });
  for (const place of places.flat()) {
    if (!isKept(place)) continue;
    const column = place % columns;
    const row = Math.floor(place / columns);
    const copies = copiesOf(place).filter(({ at }) => at !== place);
    /** One and its copies, by their places. */
    const withCopies = ({ tile, way }: FillTile) =>
      new Map<number, FillTile>([
        [place, { tile, way }],
        ...copies.map((copy): [number, FillTile] => [
          copy.at,
          { tile, way: combined(way, copy.way) },
        ]),
      ]);
    /** Whether any of them shows a pattern with one of `there` beside it. */
    const clashes = (
      placed: ReadonlyMap<number, FillTile>,
      there: (at: number) => FillTile | undefined,
    ) =>
      [...placed].some(([at, one]) => {
        const across = at % columns;
        const west = across > 0 ? there(at - 1) : undefined;
        const east = across < columns - 1 ? there(at + 1) : undefined;
        const north = there(at - columns);
        const south = there(at + columns);
        return (
          (west && alike(west, one, "east")) ||
          (east && alike(one, east, "east")) ||
          (north && alike(north, one, "south")) ||
          (south && alike(one, south, "south"))
        );
      });
    const options = all.map(withCopies);
    const free = options.filter((placed) => !clashes(placed, (at) => out[at]));
    const best = free.filter(
      (placed) => !clashes(placed, (at) => placed.get(at)),
    );
    const from = best.length > 0 ? best : free.length > 0 ? free : options;
    const random = mulberry32(hashString(`${column},${row}`));
    for (const [at, one] of pick(random, from)) out[at] = one;
  }
  return out;
}
