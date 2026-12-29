/**
 * The ground of the 3D map with every height of the map on it (issue #7354).
 *
 * The whole map is one grid of {@link COARSE} by {@link COARSE} squares, which is too coarse
 * for a map of more than 8 units. So a second, fine grid with a corner at each height lies
 * round the place that is looked at, and the coarse one is left out under it. Both are lifted
 * by one texture, and moving the fine one changes four numbers.
 *
 * What lies on the ground, as `heatmapLayer.ts` and `ventMarkLayer.ts` do, uses the same
 * shader code, or it would dip into the ground.
 */

import * as THREE from "three";

/** Squares of the coarse grid along each side of the map. */
export const COARSE = 512;
/** The most squares that the fine grid has along a side. */
const FINE_MAX = 512;

/** How the fine grid lies along one side of the map. Counted in squares between two heights,
 *  which are 8 elmos. */
export interface FineSide {
  /** Along the whole map. */
  squares: number;
  /** In a square of the coarse grid. It can be a fraction. */
  coarseStep: number;
  /** The fine grid starts at a multiple of this, so its ends are on lines of both grids. */
  snap: number;
  length: number;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Null where no place is on lines of both grids often enough, as no real map has it. */
export function fineSide(squares: number): FineSide | null {
  if (!Number.isInteger(squares) || squares <= 0) return null;
  const snap = squares / gcd(squares, COARSE);
  const length = Math.min(squares, Math.floor(FINE_MAX / snap) * snap);
  if (length === 0) return null;
  return { squares, coarseStep: squares / COARSE, snap, length };
}

/** Where the fine grid starts for its middle to be as near as it can be to `middle`, which is
 *  from 0 to 1 along the side. */
export function fineStart(side: FineSide, middle: number): number {
  const { squares, snap, length } = side;
  const from = Math.round((middle * squares - length / 2) / snap) * snap;
  return Math.max(0, Math.min(squares - length, from));
}

/** West, south, east and north of the fine grid in the terrain's UVs, round a place that is
 *  from 0 to 1 from the west and from the north. */
export function fineRectAt(
  across: FineSide,
  down: FineSide,
  at: { x: number; z: number },
): [number, number, number, number] {
  const west = fineStart(across, at.x);
  const north = fineStart(down, at.z);
  return [
    west / across.squares,
    1 - (north + down.length) / down.squares,
    (west + across.length) / across.squares,
    1 - north / down.squares,
  ];
}

/** A scale and an offset from a place on the map to its place in a texture with a height at
 *  each corner of the squares, since a height is on the middle of its texel. */
export function reliefUvOf(
  across: number,
  down: number,
): [number, number, number, number] {
  return [
    across / (across + 1),
    down / (down + 1),
    0.5 / (across + 1),
    0.5 / (down + 1),
  ];
}

/** Shared by everything that is drawn with both grids, so a change reaches all of it. */
export interface FineGridUniforms {
  /** As {@link reliefUvOf} gives it, or 1, 1, 0, 0 for a texture that is stretched over the map. */
  reliefUv: { value: THREE.Vector4 };
  /** As {@link fineRectAt} gives it, or all 0 while there is no fine grid. */
  fineRect: { value: THREE.Vector4 };
  squares: { value: THREE.Vector2 };
  coarseStep: { value: THREE.Vector2 };
}

/** The grids of a terrain that can show every height. */
export interface FineGrid {
  uniforms: FineGridUniforms;
  /** Absent on a map so small that the coarse grid has all its heights. Its UVs go from 0 to 1
   *  over the fine grid and not over the map. */
  mesh?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

/** Says which of the grids the corners of `geometry` are of: 1 for the fine one, else 0. */
export function flagGrid(geometry: THREE.BufferGeometry, fine: number) {
  const { count } = geometry.getAttribute("position");
  geometry.setAttribute(
    "fineGrid",
    new THREE.BufferAttribute(new Uint8Array(count).fill(fine), 1),
  );
}

/**
 * For a vertex shader. The `fineGrid` attribute is 1 on the corners of the fine grid.
 *
 * `onFineGrid` takes a place on the map to the height nearest to it. Along the four sides of
 * the fine grid it takes the nearest corner of the coarse one, so the two share their corners
 * there and no gap can open.
 */
export const FINE_GRID_VERTEX = /* glsl */ `
attribute float fineGrid;
uniform vec4 reliefUv;
uniform vec4 fineRect;
uniform vec2 squares;
uniform vec2 coarseStep;
vec2 onFineGrid( vec2 at ) {
  vec2 corner = floor( at * squares + 0.5 );
  vec4 sides = floor( fineRect * squares.xyxy + 0.5 );
  vec2 coarse = floor( corner / coarseStep + 0.5 ) / ${COARSE}.0;
  vec2 place = corner / squares;
  bvec2 onSide = bvec2(
    corner.x == sides.x || corner.x == sides.z,
    corner.y == sides.y || corner.y == sides.w
  );
  if ( onSide.y && coarseStep.x > 1.0 ) place.x = coarse.x;
  if ( onSide.x && coarseStep.y > 1.0 ) place.y = coarse.y;
  return place;
}`;

/** For a fragment shader: whether a place is inside the fine grid by more than `by`. */
export const FINE_GRID_FRAGMENT = /* glsl */ `
uniform vec4 fineRect;
bool insideFineGrid( vec2 at, vec2 by ) {
  return all( greaterThan( at, fineRect.xy + by ) ) && all( lessThan( at, fineRect.zw - by ) );
}
/** How much of a pixel is outside the fine grid, for something that is seen through. */
float outsideFineGrid( vec2 at ) {
  vec2 past = max( fineRect.xy - at, at - fineRect.zw ) / fwidth( at );
  return clamp( max( past.x, past.y ) + 0.5, 0.0, 1.0 );
}`;
