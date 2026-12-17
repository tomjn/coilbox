import { describe, expect, it } from "vitest";
import {
  MIN_TILE_HEIGHT,
  MIN_TILE_WIDTH,
  rowLayout,
  tileAfter,
  wallLayout,
  wallPlacement,
} from "./wallLayout";

const squares = (n: number) => Array<number>(n).fill(1);
const box = { width: 700, height: 400 };

describe("wallLayout", () => {
  it("gives one map the whole height", () => {
    expect(wallLayout([1], box)).toEqual({
      height: 400,
      widths: [400],
      rows: [0],
      fits: true,
    });
  });

  it("puts 5 maps in two rows", () => {
    // Two rows and a gap: 195 + 10 + 195.
    expect(wallLayout(squares(5), box)).toEqual({
      height: 195,
      widths: Array(5).fill(195),
      rows: [0, 0, 0, 1, 1],
      fits: true,
    });
  });

  it("puts 14 maps in three rows", () => {
    const { height, rows, fits } = wallLayout(squares(14), box);
    // Three rows and two gaps: 3 * 126 + 2 * 10 is 398, and 127 is too tall.
    expect(height).toBe(126);
    expect(rows).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
    expect(fits).toBe(true);
  });

  it("shrinks a very wide map to the box instead of cropping it", () => {
    const { height, widths } = wallLayout([4], box);
    expect(height).toBe(175);
    expect(widths).toEqual([700]);
  });

  it("crops a map too wide for the box at the minimum height", () => {
    expect(wallLayout([10], box)).toEqual({
      height: MIN_TILE_HEIGHT,
      widths: [700],
      rows: [0],
      fits: true,
    });
  });

  it("crops a very tall map at the minimum width", () => {
    expect(wallLayout([1 / 4], box).widths).toEqual([100]);
    expect(wallLayout([1 / 8], box).widths).toEqual([MIN_TILE_WIDTH]);
  });

  it("keeps the minimum height and says so when the rows do not fit", () => {
    const { height, rows, fits } = wallLayout(squares(14), {
      width: 300,
      height: 200,
    });
    expect(height).toBe(MIN_TILE_HEIGHT);
    expect(rows[13]).toBe(6);
    expect(fits).toBe(false);
  });

  it("fills a box exactly wide enough, and wraps in one a pixel narrower", () => {
    const width = 3 * 96 + 2 * 10;
    expect(wallLayout(squares(3), { width, height: 96 })).toMatchObject({
      rows: [0, 0, 0],
      fits: true,
    });
    expect(
      wallLayout(squares(3), { width: width - 1, height: 96 }),
    ).toMatchObject({ rows: [0, 0, 1], fits: false });
  });

  it("answers with no maps, and before the box is measured", () => {
    expect(wallLayout([], box).widths).toEqual([]);
    expect(wallLayout([1], { width: -13, height: -13 })).toMatchObject({
      height: MIN_TILE_HEIGHT,
      widths: [MIN_TILE_WIDTH],
    });
  });
});

describe("rowLayout", () => {
  it("keeps every map in one row at the minimum height", () => {
    expect(rowLayout([1, 2, 1 / 8, 10, 1], 400)).toEqual({
      height: MIN_TILE_HEIGHT,
      widths: [96, 192, 92, 400, 96],
      rows: [0, 0, 0, 0, 0],
      fits: true,
    });
  });
});

describe("tileAfter", () => {
  const layout = wallLayout(squares(14), box);

  it("goes along the list, across rows, and stops at each end", () => {
    expect(tileAfter(layout, 4, "ArrowRight")).toBe(5);
    expect(tileAfter(layout, 5, "ArrowLeft")).toBe(4);
    expect(tileAfter(layout, 0, "ArrowLeft")).toBe(0);
    expect(tileAfter(layout, 13, "ArrowRight")).toBe(13);
  });

  it("goes up and down to the nearest tile, also in a short last row", () => {
    expect(tileAfter(layout, 4, "ArrowDown")).toBe(9);
    expect(tileAfter(layout, 9, "ArrowDown")).toBe(13);
    expect(tileAfter(layout, 13, "ArrowUp")).toBe(8);
    expect(tileAfter(layout, 2, "ArrowUp")).toBe(2);
    expect(tileAfter(layout, 13, "ArrowDown")).toBe(13);
  });

  it("measures from the middle of a tile", () => {
    // Middles at 50 and 260 over 150, 355 and 410.
    const uneven = { widths: [100, 300, 300, 92, 92], rows: [0, 0, 1, 1, 1] };
    expect(tileAfter(uneven, 1, "ArrowDown")).toBe(3);
    expect(tileAfter(uneven, 0, "ArrowDown")).toBe(2);
    expect(tileAfter(uneven, 4, "ArrowUp")).toBe(1);
  });
});

describe("wallPlacement", () => {
  it("goes beside the text once three of the narrowest tiles fit", () => {
    // 512 of text, 3 tiles of 92, 2 gaps of 10 and 24 at the edge.
    expect(wallPlacement(832)).toBe("beside");
    expect(wallPlacement(831)).toBe("under");
    expect(wallPlacement(600)).toBe("under");
  });
});
