/**
 * Fill the map (issue #6450). On a map with a symmetry the ground of one side lies as Fill
 * chose it, and that of the others is its mirror image or its turned copy (issue #6643).
 */

import type { TileEdges, TileInfo } from "./bindings";
import type { MapDoc, PlacedTile } from "./mapDoc";
import {
  type KeepRule,
  keptSide,
  mirroredTiles,
  sidesOf,
} from "./mirrorPlaced";
import { copiedArea, symmetryCopies } from "./placedCopies";
import { copiesTiles, isLine, isRing, type Symmetry } from "./symmetry";
import { isWithin, newIds, type TileWorld, withTiles } from "./tileEdits";
import { fillTiles } from "./tileFill";
import { sides, type TileWay, UNTURNED, wayFields } from "./tileTurn";

/** How many tiles of `size` cover a side of the map, and where the first one begins. An even
 *  number that hangs over both ends alike has none that reaches over the middle. */
function along(side: number, size: number, even: boolean) {
  const least = Math.ceil(side / size);
  if (!even) return { count: least, from: 0 };
  const count = least + (least % 2);
  return { count, from: (side - count * size) / 2 };
}

/** The symmetry of a Fill. A tile has no copies in a ring or across a line that is not at a
 *  multiple of 45 degrees. A line along the map is one of the two plain mirrors. */
function ofFill(symmetry: Symmetry) {
  if (isRing(symmetry) || !copiesTiles(symmetry)) return "none";
  if (symmetry === "line0") return "eastWest";
  return symmetry === "line90" ? "northSouth" : symmetry;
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
  const { width, height } = world;
  const symmetry = ofFill(world.symmetry ?? "none");
  const { sizeX, sizeZ } = sides(tiles[0], way);
  const copies = symmetryCopies(symmetry, width, height);
  const isEven = copies.length > 0;
  const across = along(width, sizeX, isEven && symmetry !== "northSouth");
  const down = along(height, sizeZ, isEven && symmetry !== "eastWest");
  const areaOf = (n: number) => ({
    x: across.from + (n % across.count) * sizeX,
    z: down.from + Math.floor(n / across.count) * sizeZ,
    sizeX,
    sizeZ,
  });
  const map = { worldWidth: width, worldHeight: height };
  const rule: KeepRule = isLine(symmetry)
    ? { symmetry, side: 0, ...map }
    : { symmetry, keep: sidesOf(symmetry)[0], ...map };
  /** Whether an area is one of the places of the Fill, which can hang over the edge. */
  const isPlace = ({ x, z }: { x: number; z: number }) =>
    isWithin(
      { x: x - across.from, z: z - down.from, sizeX, sizeZ },
      across.count * sizeX,
      down.count * sizeZ,
    );
  // A tile that is not square does not fit the same rows once it has a quarter turn.
  const fits =
    sizeX === sizeZ || copies.every((copy) => copy.way.turn % 2 === 0);
  const chosen = fillTiles(tiles, way, across.count, down.count, edges, {
    isKept: (n) => {
      if (copies.length === 0 || !fits) return true;
      const area = areaOf(n);
      const { x, z } = area;
      return (
        keptSide({ x: x + sizeX / 2, z: z + sizeZ / 2 }, rule) ||
        // Past the end of a diagonal line, nothing comes from the other side.
        !copies.some((copy) => isPlace(copiedArea(area, copy)))
      );
    },
    copiesOf: (n) =>
      fits
        ? copies.flatMap((copy) => {
            const area = copiedArea(areaOf(n), copy);
            if (!isPlace(area)) return [];
            const column = (area.x - across.from) / sizeX;
            const row = (area.z - down.from) / sizeZ;
            return [{ at: row * across.count + column, way: copy.way }];
          })
        : [],
  });
  const ground = chosen.map(({ tile, way }, n): PlacedTile => {
    const { x, z } = areaOf(n);
    return {
      id: id(),
      set,
      tile: tile.id,
      x,
      z,
      height: tile.baseHeight,
      sizeX: tile.sizeX,
      sizeZ: tile.sizeZ,
      ...wayFields(way),
      fill: true,
    };
  });
  const even = fits
    ? ground
    : mirroredTiles(ground, rule, world.sizeOf, id).tiles;
  const placed = (doc.tiles ?? []).filter((one) => !one.fill);
  return withTiles(doc, [...even, ...placed], world);
}
