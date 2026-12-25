/**
 * What Fill covers a map with (issue #6450). One tile over a whole map shows as a pattern,
 * so each copy is one of the tiles that stand for each other, and lies a way of its own.
 */

import { hashString, mulberry32, pick } from "../conquest/rng";
import type { TileInfo } from "./bindings";
import { placeOf, sameWay, type TileWay } from "./tileTurn";

export interface FillTile {
  tile: TileInfo;
  way: TileWay;
}

const WAYS: readonly TileWay[] = [0, 1, 2, 3].flatMap((turn) =>
  [false, true].map((mirror) => ({ turn, mirror })),
);

/** The tiles of a set that a Fill with `tile` uses: those of its group that have its size,
 *  or `tile` alone. */
export function groupOf(
  tile: TileInfo,
  set: readonly TileInfo[],
): readonly TileInfo[] {
  const { group, sizeX, sizeZ } = tile;
  // A set can come from anybody, so this can be anything.
  if (typeof group !== "string" || group === "") return [tile];
  const found = set.filter(
    (one) => one.group === group && one.sizeX === sizeX && one.sizeZ === sizeZ,
  );
  return found.length > 0 ? found : [tile];
}

/** The ways that a copy of `tile` can lie in a Fill, where the author chose `way`. */
function waysOf(
  { paintedLight, sizeX, sizeZ }: TileInfo,
  way: TileWay,
): readonly TileWay[] {
  if (paintedLight) return [way];
  return WAYS.filter(
    ({ turn }) => sizeX === sizeZ || turn % 2 === way.turn % 2,
  );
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

/**
 * The tiles of a Fill, row by row from the north west. `tiles` stand for each other, and
 * `way` is how the author has the chosen one.
 *
 * Two copies of a tile that lie the same way are never side by side, and neither are a copy
 * and its own mirror image, which make a shape like a butterfly. Only a tile that can lie
 * one way alone has to break that. The choice goes by the place, so that a map is filled the
 * same way each time.
 */
export function fillTiles(
  tiles: readonly TileInfo[],
  way: TileWay,
  columns: number,
  rows: number,
): FillTile[] {
  const all = [...tiles]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap((tile) =>
      waysOf(tile, way).map((way) => ({
        tile,
        way,
        sides: sidesAsStored(way),
      })),
    );
  const out: typeof all = [];
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const west = column > 0 ? out[out.length - 1] : undefined;
      const north = row > 0 ? out[out.length - columns] : undefined;
      const free = all.filter(
        (one) =>
          !(
            one.tile === west?.tile &&
            (sameWay(one.way, west.way) || one.sides.west === west.sides.east)
          ) &&
          !(
            one.tile === north?.tile &&
            (sameWay(one.way, north.way) ||
              one.sides.north === north.sides.south)
          ),
      );
      const random = mulberry32(hashString(`${column},${row}`));
      out.push(pick(random, free.length > 0 ? free : all));
    }
  return out;
}
