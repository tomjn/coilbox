/**
 * How much of a place on the map is of some materials (issue #7426), by the order in "What lies
 * on top of what" of `docs/developers/mapping-tools.md`. The 3D view works out the same in its
 * shader (`materialShader.ts`) and Compile in Rust, each for the colours of the ground.
 */

import type { MaterialKind } from "./bindings";
import {
  PAINT_SQUARE,
  PAINT_STEP,
  type Painted,
  type PaintSquares,
  PLANE,
} from "./groundPaint";
import {
  type AutoGround,
  type MapPatch,
  type MapPoint,
  type Material,
  OWN_GROUND,
  RULES,
} from "./mapDoc";
import { fadeShare } from "./patchArt";
import type { Heights } from "./playability";
import { roughShore, roughSlope } from "./roughGround";
import { shoreNear, smooth } from "./shore";
import { heightOn } from "./strokeHeights";
import { NO_TILE, type SquareOwners, TILE_GRID } from "./tileGround";
import { turnOf } from "./tileTurn";

/** What says how the edge of a material goes in and out. */
export type RoughEdge = Pick<Material, "id" | "rough" | "gaps">;

/** What the ground of a map is made of. */
export interface GroundParts {
  heights: Heights;
  /** The id of the material that covers the author's own ground picture. */
  cover?: string;
  /** Those of `workingRules`. */
  rules?: AutoGround;
  /** The materials whose edges `roughGround.ts` breaks. */
  rough?: readonly RoughEdge[];
  /** Where those are kept off. */
  rulesOff: Painted["squares"];
  /** Which terrain tile is where, or null without any. */
  tiles: SquareOwners | null;
  /** Whether Paint the sea floor covers the ground under water. */
  floorIsPainted: boolean;
  patches: readonly MapPatch[];
  /** The materials of ramps and paths, and the paint over them. */
  landforms: Painted;
  paint: Painted;
}

/** Coilbox's own materials that are metal, by their ids, which are their kinds. A picture that
 *  the author added is not known to be metal. */
export const METAL: readonly MaterialKind[] = ["metal", "metalRibs"];

/** The materials of a ground, without its heights and tiles. */
export type LaidMaterials = Omit<GroundParts, "heights" | "tiles">;

/** Whether metal can lie anywhere on a ground. */
export function hasMetal(ground: LaidMaterials): boolean {
  const { cover, rules, landforms, paint } = ground;
  const isMetal = (id: string | undefined) => METAL.some((kind) => kind === id);
  return (
    isMetal(cover) ||
    RULES.some((name) => rules?.[name].on && isMetal(rules[name].material)) ||
    [landforms, paint].some(
      ({ order, squares }) => squares.size > 0 && order.some(isMetal),
    )
  );
}

/** The elmos on either side that the slope of a place is measured over. */
const BESIDE = 8;

/** The amounts of the three rules, in the order of `RULES`, at a height and an angle. `near` is
 *  how close the waterline is, from 0 to 1. */
export function ruleAmounts(
  { slopes, shore }: Pick<AutoGround, "slopes" | "shore">,
  { near, height, angle }: { near: number; height: number; angle: number },
  /** The place, and the materials whose edges are broken. */
  { x, z, rough }: { x: number; z: number; rough: readonly RoughEdge[] } = {
    ...{ x: 0, z: 0, rough: [] },
  },
): [number, number, number] {
  const cliff = rough.find(({ id }) => id === slopes.material);
  const beach = rough.find(({ id }) => id === shore.material);
  const gaps = beach?.gaps ?? (beach?.rough ? 0 : undefined);
  return [
    cliff?.rough
      ? roughSlope(slopes, angle, x, z)
      : smooth(slopes.from, slopes.to, angle),
    (gaps !== undefined && near > 0
      ? roughShore({ near, height, top: shore.height }, gaps, x, z)
      : near * (1 - smooth(shore.height * 0.75, shore.height, height))) *
      (1 - smooth(shore.steepest - 5, shore.steepest, angle)),
    smooth(0, 4, -height),
  ];
}

/** How far a patch covers a place, from 0 to 1. The clear parts of its picture count. */
function coveredBy(patch: MapPatch, x: number, z: number): number {
  const { cos, sin } = turnOf(patch.angle);
  const across = (x - patch.x) * cos + (z - patch.z) * sin;
  const down = (z - patch.z) * cos - (x - patch.x) * sin;
  const edge = Math.min(
    patch.sizeX / 2 - Math.abs(across),
    patch.sizeZ / 2 - Math.abs(down),
  );
  if (edge < 0) return 0;
  const { blend, sizeX, sizeZ } = patch;
  return fadeShare(edge, Math.min(blend, sizeX / 2, sizeZ / 2));
}

/**
 * Answers how much of a place is of `ids`, from 0 to 1. A terrain tile, a patch and a painted
 * sea floor are of no material, and `OWN_GROUND` is the author's own picture where nothing
 * covers it.
 */
export function shareOf(
  ground: GroundParts,
  ids: readonly string[],
): (x: number, z: number) => number {
  const { heights, cover, rules, rulesOff, tiles, patches } = ground;
  const wants = (id: string | undefined) =>
    id !== undefined && ids.includes(id);
  const under = wants(cover ?? OWN_GROUND) ? 1 : 0;
  // From the bottom to the top, which is the other way round than their planes.
  const laid = rules
    ? RULES.map((name, n) => ({
        ...{ n, on: rules[name].on },
        share: wants(rules[name].material) ? 1 : 0,
      }))
        .filter(({ on }) => on)
        .reverse()
    : [];
  const near =
    rules?.shore.on === true
      ? shoreNear({
          ...{ heights, land: rules.shore.land, water: rules.shore.water },
        })
      : null;
  const across = (heights.width - 1) * 2;
  const down = (heights.height - 1) * 2;
  const heightAt = (x: number, z: number) =>
    heightOn(heights.words, heights, { x, z });

  const byRules = (x: number, z: number): number => {
    if (!rules) return under;
    const height = heightAt(x, z);
    const east = heightAt(x + BESIDE, z) - heightAt(x - BESIDE, z);
    const south = heightAt(x, z + BESIDE) - heightAt(x, z - BESIDE);
    const rise = Math.hypot(east, south) / (2 * BESIDE);
    const [column, row] = valueAt(x, z, across, down);
    const amounts = ruleAmounts(
      rules,
      {
        near: near ? near[row * across + column] / 255 : 0,
        ...{ height, angle: (Math.atan(rise) * 180) / Math.PI },
      },
      { ...{ x, z }, rough: ground.rough ?? [] },
    );
    const off = squareAt(rulesOff, valueAt(x, z, across, down));
    let share = under;
    for (const { n, share: own } of laid) {
      const kept = 1 - (off?.square[n * PLANE + off.at] ?? 0) / 255;
      share += (own - share) * amounts[n] * kept;
    }
    return share;
  };

  /** What lies over the ground as paint does, over `share` of what is under it. */
  const over = ({ order, squares }: Painted) => {
    const own = order.map(wants);
    return (share: number, x: number, z: number) => {
      const found = squareAt(squares, valueAt(x, z, across, down));
      if (!found) return share;
      const { square, at } = found;
      let [all, wanted] = [0, 0];
      for (let n = 0; n * PLANE < square.length; n++) {
        const amount = square[n * PLANE + at] / 255;
        all += amount;
        if (own[n]) wanted += amount;
      }
      return share * Math.max(0, 1 - all) + wanted;
    };
  };
  const landforms = over(ground.landforms);
  const paint = over(ground.paint);

  return (x, z) => {
    let share = isTiled(tiles, x, z) ? 0 : byRules(x, z);
    if (ground.floorIsPainted) share *= 1 - smooth(0, 4, -heightAt(x, z));
    for (const patch of patches) share *= 1 - coveredBy(patch, x, z);
    return paint(landforms(share, x, z), x, z);
  };
}

const isTiled = (tiles: SquareOwners | null, x: number, z: number) => {
  if (!tiles) return false;
  const [column, row] = [Math.floor(x / TILE_GRID), Math.floor(z / TILE_GRID)];
  const { across, down, squares } = tiles;
  // What is on the last edge of the map is on its last square.
  const at = Math.min(down - 1, row) * across + Math.min(across - 1, column);
  return squares[at] !== NO_TILE;
};

/** The column and the row of the value that a place has, of those for each 4 elmos. What is on
 *  the last edge of the map has the last value. */
const valueAt = (x: number, z: number, across: number, down: number) => [
  Math.min(across - 1, Math.floor(x / PAINT_STEP)),
  Math.min(down - 1, Math.floor(z / PAINT_STEP)),
];

/** The square of paint that a value is in, and its number there. */
function squareAt(squares: Painted["squares"], [column, row]: number[]) {
  if (squares.size === 0) return null;
  const of = (value: number) => Math.floor(value / PAINT_SQUARE);
  const square = squares.get(`${of(column)},${of(row)}`);
  if (!square) return null;
  const at = (row % PAINT_SQUARE) * PAINT_SQUARE + (column % PAINT_SQUARE);
  return { square, at };
}

/** How much there is at a place of the first plane of these squares, from 0 to 1. */
export function amountAt(
  squares: PaintSquares,
  { width, height }: Heights,
  { x, z }: MapPoint,
): number {
  const found = squareAt(
    squares,
    valueAt(x, z, (width - 1) * 2, (height - 1) * 2),
  );
  return found ? found.square[found.at] / 255 : 0;
}
