/**
 * Cutting a terrain tile out of a map (issue #6447): the piece that a drag covers, and what
 * the drawer starts its fields at. The piece itself is made in `tile_cut.rs`.
 */

import type { MapinfoRead, TileCut } from "./bindings";
import type { MapPoint } from "./mapDoc";
import type { TerrainRow } from "./mapinfoForm";
import { TILE_GRID, type TileArea } from "./tileGround";
import { canCross } from "./tileLook";

/** The seas that a tile's picture can show. */
export const SEA_KINDS = ["water", "acid", "lava", "cloud"] as const;
export type SeaKind = (typeof SEA_KINDS)[number];

/** The choice of a tile whose picture shows the ground itself under the water. */
export const NO_SEA = "none";

/** The map as it was when a piece was chosen. */
export interface CutMap {
  source: Omit<TileCut, "area">;
  name: string;
  author: string;
  /** What its water does to a unit in it. */
  damage: number;
  /** The sea that only aircraft can cross, by the map's terrain types. */
  deadly: SeaKind | null;
}

/** The squares of the grid from the one under `from` to the one under `to`, both with. A
 *  place past the edge of the map counts as one on it. */
export function cutArea(
  from: MapPoint,
  to: MapPoint,
  world: { width: number; height: number },
): TileArea {
  const along = (a: number, b: number, side: number) => {
    const last = Math.max(0, Math.floor(side / TILE_GRID) - 1);
    const square = (at: number) =>
      Math.min(last, Math.max(0, Math.floor(at / TILE_GRID)));
    const first = square(Math.min(a, b));
    const count = square(Math.max(a, b)) - first + 1;
    return [first * TILE_GRID, count * TILE_GRID];
  };
  const [x, sizeX] = along(from.x, to.x, world.width);
  const [z, sizeZ] = along(from.z, to.z, world.height);
  return { x, z, sizeX, sizeZ };
}

/** Whether a tile set is the author's to add to. Making the tiles of Total Annihilation
 *  again, or a newer coilbox, would replace the others and every tile added to them. */
export const canCutInto = (set: string): boolean =>
  !/^(ta|ta-.*|pack-.*|coilbox-.*)$/i.test(set);

/** Lava or cloud, where the map has a terrain type of that name that only aircraft can
 *  cross. An import gives its lava one. `rows` are the form's, over those in the file. */
export function deadlyKind(
  rows: readonly TerrainRow[] | null,
  file: MapinfoRead["terrainTypes"],
): SeaKind | null {
  const named = [
    ...(rows ?? []).map(({ index, name }) => ({ index: Number(index), name })),
    ...(file ?? []).filter(
      ({ index }) => !rows?.some((row) => row.index.trim() === String(index)),
    ),
  ];
  const deadly = named.filter(({ index }) => !canCross(index, rows, file));
  const names = deadly.map(({ name }) => name?.trim().toLowerCase());
  return (
    (["lava", "cloud"] as const).find((one) => names.includes(one)) ?? null
  );
}

/** What the sea in a piece starts as. `own` is the sea of a tile that is in it. */
export function seaKind(
  own: string | null,
  { deadly, damage }: Pick<CutMap, "deadly" | "damage">,
): SeaKind {
  const known = SEA_KINDS.find((one) => one === own);
  return known ?? deadly ?? (damage > 0 ? "acid" : "water");
}
