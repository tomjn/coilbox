/**
 * The Slope and Passable layers as pictures the 3D view lays on the ground
 * (issue #6069), one pixel for each 16 elmo cell.
 *
 * Both are read off the engine's slope map (`playability.ts`). Pure arithmetic
 * on typed arrays, so it runs in a worker and in tests alike.
 */

import {
  areas,
  type Heights,
  type MoveClassSpec,
  passableCells,
  slopeMap,
} from "./playability";

export type TerrainJob =
  | { kind: "slope"; heights: Heights }
  | { kind: "passable"; heights: Heights; spec: MoveClassSpec };

/** Straight alpha RGBA, the south row first, as `heatmapLayer.ts` takes it. */
export interface TerrainPicture {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

type Rgb = readonly [number, number, number];

/** The slope ramp's ends: barely sloped ground, and the steepest shade. */
export const SLOPE_LOW_RGB: Rgb = [251, 146, 60];
export const SLOPE_HIGH_RGB: Rgb = [127, 0, 0];
/** The angle, in degrees, the ramp is darkest at and above. */
export const SLOPE_FULL_DEGREES = 60;
const SLOPE_FULL_ALPHA = 220;

/** Ground the kind of unit cannot enter. */
export const BLOCKED_RGB: Rgb = [192, 38, 211];
/** Ground it can stand on but not drive to from the largest area. */
export const CUT_OFF_RGB: Rgb = [250, 204, 21];
const PASS_ALPHA = 160;
/** Ground that the chosen start gets to before any other. */
export const LAND_RGB: Rgb = [56, 189, 248];

function picture(
  cellsX: number,
  cellsZ: number,
  cell: (i: number) => [Rgb, number],
): TerrainPicture {
  const rgba = new Uint8ClampedArray(cellsX * cellsZ * 4);
  for (let row = 0; row < cellsZ; row++) {
    const target = (cellsZ - 1 - row) * cellsX;
    for (let col = 0; col < cellsX; col++) {
      const [rgb, alpha] = cell(row * cellsX + col);
      const o = (target + col) * 4;
      rgba[o] = rgb[0];
      rgba[o + 1] = rgb[1];
      rgba[o + 2] = rgb[2];
      rgba[o + 3] = alpha;
    }
  }
  return { rgba, width: cellsX, height: cellsZ };
}

export function paintSlope(heights: Heights): TerrainPicture {
  const { slope, cellsX, cellsZ } = slopeMap(heights);
  return picture(cellsX, cellsZ, (i) => {
    // The slope map holds `1 - cos` of the angle.
    const degrees = (Math.acos(1 - slope[i]) * 180) / Math.PI;
    const t = Math.min(1, degrees / SLOPE_FULL_DEGREES);
    const mix = (c: 0 | 1 | 2) =>
      SLOPE_LOW_RGB[c] + (SLOPE_HIGH_RGB[c] - SLOPE_LOW_RGB[c]) * t;
    return [[mix(0), mix(1), mix(2)], t * SLOPE_FULL_ALPHA];
  });
}

export function paintPassable(
  heights: Heights,
  spec: MoveClassSpec,
): TerrainPicture {
  const map = slopeMap(heights);
  const { cellsX, cellsZ } = map;
  const { sizes, labels } = areas(passableCells(map, spec), cellsX, cellsZ);
  let largest = 0;
  for (let i = 1; i < sizes.length; i++) {
    if (sizes[i] > sizes[largest]) largest = i;
  }
  return picture(cellsX, cellsZ, (i) => {
    if (labels[i] === -1) return [BLOCKED_RGB, PASS_ALPHA];
    // A clear cell keeps a tint's colour, so a filter blending it with a
    // tinted neighbour does not darken the edge.
    if (labels[i] === largest) return [BLOCKED_RGB, 0];
    return [CUT_OFF_RGB, PASS_ALPHA];
  });
}

/** The cells of one start (`startComparison.ts`). */
export function paintLand(
  owner: Int16Array,
  start: number,
  cellsX: number,
  cellsZ: number,
): TerrainPicture {
  return picture(cellsX, cellsZ, (i) => [
    LAND_RGB,
    owner[i] === start ? PASS_ALPHA : 0,
  ]);
}

export function paintTerrain(job: TerrainJob): TerrainPicture {
  return job.kind === "slope"
    ? paintSlope(job.heights)
    : paintPassable(job.heights, job.spec);
}
