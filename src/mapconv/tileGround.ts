/**
 * Which terrain tile each part of a map shows, and the ground where tiles meet
 * (issue #6445).
 *
 * Tiles sit on a grid of 128 elmos, and so do their sides, so each square of the grid
 * shows one thing: the last tile in the list that covers it, or the author's ground.
 * Compile has the same rules in `tile_ground.rs`, and `shared/tile-layouts.json` tests
 * both.
 */

/** The side of a square in elmos. */
export const TILE_GRID = 128;

/** The height samples from one side of a square to the other. */
const STEP = TILE_GRID / 8;

/** The owner of a square that shows the author's ground. */
export const NO_TILE = -1;

/** Where a tile lies, in elmos. All four are multiples of {@link TILE_GRID}. */
export interface TileArea {
  x: number;
  z: number;
  sizeX: number;
  sizeZ: number;
}

export interface SquareOwners {
  /** The squares of the map across and down. */
  across: number;
  down: number;
  /** For each square, row by row, the number of the tile it shows in the list. */
  squares: Int32Array;
}

/** The owner of each square of a map `across` by `down` squares large. */
export function squareOwners(
  across: number,
  down: number,
  tiles: readonly TileArea[],
): SquareOwners {
  const squares = new Int32Array(across * down).fill(NO_TILE);
  tiles.forEach(({ x, z, sizeX, sizeZ }, tile) => {
    const west = Math.max(0, x / TILE_GRID);
    const east = Math.min(across, (x + sizeX) / TILE_GRID);
    const south = Math.min(down, (z + sizeZ) / TILE_GRID);
    if (east <= west) return;
    for (let row = Math.max(0, z / TILE_GRID); row < south; row++) {
      squares.fill(tile, row * across + west, row * across + east);
    }
  });
  return { across, down, squares };
}

/** The first and the last of the one or two squares that a sample is on, along a side
 *  of `squares`. */
function touching(sample: number, squares: number): [number, number] {
  return [
    Math.max(0, Math.ceil(sample / STEP) - 1),
    Math.min(squares - 1, Math.floor(sample / STEP)),
  ];
}

/** The tile that a height sample is taken from. One on a line between squares is from
 *  the last tile in the list among them. */
export function sampleOwner(owners: SquareOwners, x: number, z: number) {
  const { across, down, squares } = owners;
  const [west, east] = touching(x, across);
  const [north, south] = touching(z, down);
  return Math.max(
    squares[north * across + west],
    squares[north * across + east],
    squares[south * across + west],
    squares[south * across + east],
  );
}

/**
 * Fills the trenches where tiles join, in `heights` above the water (#6603).
 *
 * A tile's edge stays under water where the land beside it was raised, because one tile
 * cannot know what it will be placed beside. So a sample on a join that is under water,
 * and lower than the ground on both sides of it, is raised to the lower of the two. One
 * with land on one side and sea on the other is a shore, and stays.
 */
export function fillTrenches(
  owners: SquareOwners,
  heights: Float32Array | Float64Array,
): void {
  const { across, down, squares } = owners;
  const columns = across * STEP + 1;

  const filled = (x: number, z: number): number => {
    const at = z * columns + x;
    const height = heights[at];
    const [west, east] = touching(x, across);
    const [north, south] = touching(z, down);
    const nw = squares[north * across + west];
    const ne = squares[north * across + east];
    const sw = squares[south * across + west];
    const se = squares[south * across + east];
    let raised = height;
    const between = (a: number, b: number) => {
      const low = Math.min(a, b);
      if (height < 0 && height < low && a < 0 === b < 0)
        raised = Math.max(raised, low);
    };
    if (nw !== ne || sw !== se) between(heights[at - 1], heights[at + 1]);
    if (nw !== sw || ne !== se)
      between(heights[at - columns], heights[at + columns]);
    return raised;
  };

  // The corners of squares come last, because the samples beside them are on joins too.
  for (const corners of [false, true]) {
    for (let z = 0; z <= down * STEP; z++) {
      const onLine = z % STEP === 0;
      for (let x = 0; x < columns; x += onLine ? 1 : STEP) {
        if ((onLine && x % STEP === 0) !== corners) continue;
        heights[z * columns + x] = filled(x, z);
      }
    }
  }
}
