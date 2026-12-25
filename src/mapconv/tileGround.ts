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
export const STEP = TILE_GRID / 8;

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

/** The square and the eight round it, row by row from the north west. Null where the map
 *  has ended. */
export function nearSquares(
  { across, down }: SquareOwners,
  square: number,
): (number | null)[] {
  const west = (square % across) - 1;
  const north = Math.floor(square / across) - 1;
  return Array.from({ length: 9 }, (_, n) => {
    const column = west + (n % 3);
    const row = north + Math.floor(n / 3);
    const on = column >= 0 && column < across && row >= 0 && row < down;
    return on ? row * across + column : null;
  });
}

/** A square with a sample on it that shows the tile `owner`, which has to have one. */
export function squareOfSample(
  { across, down, squares }: SquareOwners,
  x: number,
  z: number,
  owner: number,
): number {
  const [west, east] = touching(x, across);
  const [north, south] = touching(z, down);
  for (const row of [north, south])
    for (const column of [west, east])
      if (squares[row * across + column] === owner)
        return row * across + column;
  throw new Error("the sample is not of that tile");
}

/** The first and the last of the one or two squares that a sample is on, along a side
 *  of `squares`. */
export function touching(sample: number, squares: number): [number, number] {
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
 * and lower than the ground on both sides of it, is raised to the lower of the two. At a
 * real shore the join is no lower than the sea floor beside it, so that stays.
 *
 * With `changed`, only the edges of those squares are looked at, and the rest must have
 * been filled before. Filling the same edge twice changes nothing.
 */
export function fillTrenches(
  owners: SquareOwners,
  heights: Float32Array | Float64Array,
  changed?: readonly number[],
): void {
  const { across, down, squares } = owners;
  const columns = across * STEP + 1;

  const fill = (x: number, z: number) => {
    const at = z * columns + x;
    const height = heights[at];
    if (height >= 0) return;
    const [west, east] = touching(x, across);
    const [north, south] = touching(z, down);
    const nw = squares[north * across + west];
    const ne = squares[north * across + east];
    const sw = squares[south * across + west];
    const se = squares[south * across + east];
    let raised = height;
    if (nw !== ne || sw !== se)
      raised = Math.max(raised, Math.min(heights[at - 1], heights[at + 1]));
    if (nw !== sw || ne !== se)
      raised = Math.max(
        raised,
        Math.min(heights[at - columns], heights[at + columns]),
      );
    heights[at] = raised;
  };

  const count = changed?.length ?? squares.length;
  const corner = (n: number) => {
    const square = changed ? changed[n] : n;
    return [(square % across) * STEP, Math.floor(square / across) * STEP];
  };
  for (let n = 0; n < count; n++) {
    const [x, z] = corner(n);
    for (let along = 1; along < STEP; along++) {
      fill(x + along, z);
      fill(x + along, z + STEP);
      fill(x, z + along);
      fill(x + STEP, z + along);
    }
  }
  // The corners of squares come last, because the samples beside them are on joins too.
  for (let n = 0; n < count; n++) {
    const [x, z] = corner(n);
    fill(x, z);
    fill(x + STEP, z);
    fill(x, z + STEP);
    fill(x + STEP, z + STEP);
  }
}
