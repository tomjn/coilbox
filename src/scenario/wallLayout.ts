/**
 * Where the tiles of the map wall go (issue #6240). Plain functions, so the
 * sums can be tested without a page.
 */

/** The smallest a tile gets. The wall scrolls rather than go below it. */
export const MIN_TILE_HEIGHT = 96;
export const MIN_TILE_WIDTH = 92;
/** Between two tiles, and between two rows. */
export const WALL_GAP = 10;
/** The space each side of the wall and of the stage's text. */
const SIDE = 24;
/** The stage's text column with its space on both sides, `max-w-lg`. */
const TEXT_COLUMN = 512;

export interface WallLayout {
  /** Every tile's height. */
  height: number;
  widths: number[];
  /** The row each tile is in, from 0. */
  rows: number[];
  /** Whether every row fits. The wall scrolls when they do not. */
  fits: boolean;
}

/** Beside the stage's text, or under it as one row that scrolls sideways. */
export type WallPlacement = "beside" | "under";

export function wallPlacement(pageWidth: number): WallPlacement {
  const tiles = 3 * MIN_TILE_WIDTH + 2 * WALL_GAP;
  return pageWidth >= TEXT_COLUMN + tiles + SIDE ? "beside" : "under";
}

/** Rounded down, or a fraction of a pixel pushes a row's last tile off it. */
function tileWidth(shape: number, height: number): number {
  return Math.max(MIN_TILE_WIDTH, Math.floor(height * shape));
}

function arrange(
  shapes: readonly number[],
  box: { width: number; height: number },
  height: number,
): WallLayout {
  const most = Math.max(MIN_TILE_WIDTH, Math.floor(box.width));
  const widths = shapes.map((s) => Math.min(most, tileWidth(s, height)));
  const rows: number[] = [];
  let row = 0;
  let end = 0;
  for (const width of widths) {
    if (end > 0 && end + WALL_GAP + width > most) {
      row += 1;
      end = 0;
    }
    end += (end > 0 ? WALL_GAP : 0) + width;
    rows.push(row);
  }
  const total = (row + 1) * height + row * WALL_GAP;
  return { height, widths, rows, fits: total <= box.height };
}

/**
 * The tallest tiles, in whole pixels, with which every row fits the box. Shapes
 * are each map's width over its height. A tile wider than the box would have to
 * crop its map, so that holds the height down too. At the minimum height the
 * map is cropped after all.
 */
export function wallLayout(
  shapes: readonly number[],
  box: { width: number; height: number },
): WallLayout {
  const widest = Math.max(0, ...shapes);
  // A lower height never adds a row, so the answer is found by halving.
  let low = MIN_TILE_HEIGHT;
  let high = Math.max(low, Math.floor(box.height));
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const ok =
      tileWidth(widest, mid) <= box.width && arrange(shapes, box, mid).fits;
    if (ok) low = mid;
    else high = mid - 1;
  }
  return arrange(shapes, box, low);
}

/** Every tile in one row at the minimum height, which scrolls sideways. */
export function rowLayout(
  shapes: readonly number[],
  width: number,
): WallLayout {
  const { widths } = arrange(shapes, { width, height: 0 }, MIN_TILE_HEIGHT);
  return {
    height: MIN_TILE_HEIGHT,
    widths,
    rows: widths.map(() => 0),
    fits: true,
  };
}

export type ArrowKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

export function isArrowKey(key: string): key is ArrowKey {
  return /^Arrow(Left|Right|Up|Down)$/.test(key);
}

/**
 * The tile an arrow key moves to, which is the same one at an edge. Left and
 * Right go along the list. Up and Down go to the tile in the next row whose
 * middle is nearest.
 */
export function tileAfter(
  { widths, rows }: Pick<WallLayout, "widths" | "rows">,
  at: number,
  key: ArrowKey,
): number {
  if (key === "ArrowLeft") return Math.max(0, at - 1);
  if (key === "ArrowRight") return Math.min(widths.length - 1, at + 1);

  const middles: number[] = [];
  let left = 0;
  widths.forEach((width, i) => {
    if (i > 0 && rows[i] !== rows[i - 1]) left = 0;
    middles.push(left + width / 2);
    left += width + WALL_GAP;
  });
  const row = rows[at] + (key === "ArrowDown" ? 1 : -1);
  let best = at;
  let nearest = Number.POSITIVE_INFINITY;
  rows.forEach((r, i) => {
    const away = Math.abs(middles[i] - middles[at]);
    if (r === row && away < nearest) {
      best = i;
      nearest = away;
    }
  });
  return best;
}
