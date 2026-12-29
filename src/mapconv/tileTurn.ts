/**
 * The ways a terrain tile can lie on the map (issue #6449). All that has to do with a
 * turned place is worked out here. `tile_turn.rs` has the same rules for Compile, and
 * `shared/tile-layouts.json` tests both.
 */

import type { MapPoint, PlacedTile } from "./mapDoc";
import type { NamedSymmetry } from "./symmetry";

/** How a tile lies: mirrored from west to east, if it is, and then turned. */
export interface TileWay {
  /** Quarter turns clockwise, seen from above with north up, from 0 to 3. A ring
   *  and a line turn what is not a tile by parts of one too. */
  turn: number;
  mirror: boolean;
}

/** As the tile is stored. */
export const UNTURNED: TileWay = { turn: 0, mirror: false };
export const CLOCKWISE: TileWay = { turn: 1, mirror: false };
export const HALF_TURN: TileWay = { turn: 2, mirror: false };
export const ANTICLOCKWISE: TileWay = { turn: 3, mirror: false };
export const WEST_TO_EAST: TileWay = { turn: 0, mirror: true };
export const NORTH_TO_SOUTH: TileWay = { turn: 2, mirror: true };

/** What each kind of symmetry does to a tile, for each copy that `copyFolds` makes and in
 *  the same order. Those of a ring or a line are its `anyAngleWays`. */
export const SYMMETRY_WAYS: Record<NamedSymmetry, readonly TileWay[]> = {
  none: [],
  eastWest: [WEST_TO_EAST],
  northSouth: [NORTH_TO_SOUTH],
  bothMirrors: [WEST_TO_EAST, NORTH_TO_SOUTH, HALF_TURN],
  diagonal: [{ turn: 3, mirror: true }],
  otherDiagonal: [{ turn: 1, mirror: true }],
  centre: [HALF_TURN],
  quarterTurn: [CLOCKWISE, HALF_TURN, ANTICLOCKWISE],
};

export const wayOf = ({ turn, mirror }: PlacedTile): TileWay => ({
  turn: turn ?? 0,
  mirror: mirror ?? false,
});

/** The fields of a placed tile that lies this way, left out where they say nothing. */
export const wayFields = ({ turn, mirror }: TileWay) => ({
  ...(turn !== 0 && { turn }),
  ...(mirror && { mirror }),
});

export const sameWay = (a: TileWay, b: TileWay) =>
  a.turn === b.turn && a.mirror === b.mirror;

/** Whether the light painted in a tile that lies this way comes from the wrong side. A
 *  mirror from north to south keeps it in the west. */
export const wrongLight = (
  tile: { paintedLight?: boolean } | undefined,
  way: TileWay,
): boolean =>
  !!tile?.paintedLight &&
  !sameWay(way, UNTURNED) &&
  !sameWay(way, NORTH_TO_SOUTH);

/** One way of lying and then another, as one. */
export const combined = (first: TileWay, next: TileWay): TileWay => ({
  turn: (next.turn + (next.mirror ? 4 - first.turn : first.turn)) % 4,
  mirror: first.mirror !== next.mirror,
});

/** What takes a tile that lies one way to another. */
export const between = (from: TileWay, to: TileWay): TileWay =>
  // Done twice, a way with a mirror in it is undone.
  combined(
    from.mirror ? from : { turn: (4 - from.turn) % 4, mirror: false },
    to,
  );

/** The sides of a tile as it lies from those of the stored one, or the other way round. */
export const sides = (
  { sizeX, sizeZ }: { sizeX: number; sizeZ: number },
  { turn }: TileWay,
) => (turn % 2 === 0 ? { sizeX, sizeZ } : { sizeX: sizeZ, sizeZ: sizeX });

/** The place on the tile as it lies of one on the stored tile. `last` is the last place of
 *  the stored one: its sides for places and height samples, and one less than that for
 *  pixels. */
export function placeOf(
  { x, z }: MapPoint,
  last: MapPoint,
  { turn, mirror }: TileWay,
): MapPoint {
  let at = { x: mirror ? last.x - x : x, z };
  let ends = last;
  for (let n = 0; n < turn; n++) {
    at = { x: ends.z - at.z, z: at.x };
    ends = { x: ends.z, z: ends.x };
  }
  return at;
}

/** The cosine and the sine of an angle in degrees, with those of a quarter turn exact. */
export function turnOf(angle: number): { cos: number; sin: number } {
  const turned = ((angle % 360) + 360) % 360;
  if (turned % 90 === 0) {
    const [cos, sin] = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][turned / 90];
    return { cos, sin };
  }
  const radians = (turned * Math.PI) / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
}

/** A place from another, such as a mark's from its feature. It turns and does not move. The
 *  turn can be any part of a whole one. */
export function offsetOf(from: MapPoint, way: TileWay): MapPoint {
  const { cos, sin } = turnOf(90 * way.turn);
  const x = way.mirror ? -from.x : from.x;
  // Adding 0 takes the sign off a negative zero.
  return { x: x * cos - from.z * sin + 0, z: x * sin + from.z * cos + 0 };
}

/** The heading in degrees of what had `rot` on the stored tile. */
export function headingOf(rot: number, way: TileWay): number {
  // A heading of 360 or more stays as it was written.
  if (sameWay(way, UNTURNED)) return rot;
  const heading = ((way.mirror ? -rot : rot) - 90 * way.turn) % 360;
  return (heading + 360) % 360;
}
