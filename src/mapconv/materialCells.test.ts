/** The cells of a material (issue #7452), with the cases that Compile is tested with too. */
import { describe, expect, it } from "vitest";
import shared from "../../shared/ground-materials.json";
import {
  CELLS,
  cellAt,
  cellFault,
  cellUnder,
  hash,
  isRusty,
  stateShares,
} from "./materialCells";

/** How much of a part of the ground is rust to the eye: a cell counts by its rusty corners. */
function rust(left: number, top: number, across: number, down = across) {
  let corners = 0;
  for (let y = top; y < top + down; y++)
    for (let x = left; x < left + across; x++) {
      const state = cellAt(x, y) >> 4;
      for (const bit of [1, 2, 4, 8]) if (state & bit) corners++;
    }
  return corners / 4 / (across * down);
}

describe("the cell at a place", () => {
  const { hashes, cells, places } = shared.cells;

  it("is the shared one", () => {
    for (const [x, y, seed, want] of hashes)
      expect(hash(x, y, seed)).toBe(want);
    for (const [x, y, want] of cells) expect(cellAt(x, y)).toBe(want);
    for (const [tileSize, angle, x, z, column, row, want] of places) {
      expect(cellAt(column, row)).toBe(want);
      expect(cellUnder({ tileSize, angle }, { x, z })).toBe(want);
    }
    expect(new Set(cells.map(([, , cell]) => cell >> 4)).size).toBe(16);
  });

  it("has the same rust at a corner as the three cells beside it", () => {
    for (let y = -20; y < 20; y++)
      for (let x = -20; x < 20; x++) {
        const bit = (column: number, row: number, n: number) =>
          (cellAt(column, row) >> (4 + n)) & 1;
        const own = bit(x, y, 3);
        expect(bit(x + 1, y, 2)).toBe(own);
        expect(bit(x, y + 1, 1)).toBe(own);
        expect(bit(x + 1, y + 1, 0)).toBe(own);
      }
  });
});

describe("rust", () => {
  it("is on no more than a fifth of a map of any size, at Metal's size and angle", () => {
    for (let across = 8; across <= 32; across += 4)
      for (let down = 8; down <= 32; down += 4) {
        const share = rust(0, 0, across * 4, down * 4);
        expect(share).toBeLessThanOrEqual(0.2);
        expect(share).toBeGreaterThan(0.12);
      }
  });

  it("is on no more than that in other parts of the plane, as an angle shows them", () => {
    for (let top = -1000; top <= 1000; top += 500)
      for (let left = -1000; left <= 1000; left += 500)
        expect(rust(left, top, 128)).toBeLessThanOrEqual(0.2);
  });

  it("lies in patches of several plates", () => {
    let corners = 0;
    let patches = 0;
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++)
        if (isRusty(x, y)) {
          corners++;
          if (!isRusty(x - 1, y)) patches++;
        }
    // The mean length of a row of rusty corners, in cells of two or more plates each.
    expect(corners / patches).toBeGreaterThan(4);
  });
});

describe("the designs", () => {
  const SIDE = 128;
  const design = (x: number, y: number) => cellAt(x, y) % CELLS;

  it("stand beside themselves as often as chance has it, whichever way", () => {
    const far = 4 * Math.sqrt((1 / 16) * (15 / 16) * SIDE ** -2);
    for (const [across, down] of [
      ...[
        [1, 0],
        [0, 1],
        [1, 1],
        [-1, 1],
        [2, 0],
        [0, 2],
        [4, 0],
        [0, 4],
      ],
      ...[
        [8, 0],
        [0, 8],
        [16, 0],
        [0, 16],
      ],
    ]) {
      let same = 0;
      for (let y = 0; y < SIDE; y++)
        for (let x = 0; x < SIDE; x++)
          if (design(x, y) === design(x + across, y + down)) same++;
      // Four times how far chance alone strays.
      expect(Math.abs(same / SIDE ** 2 - 1 / 16)).toBeLessThan(far);
    }
  });

  it("are all as common, in no row or column more than chance has it", () => {
    const counts = new Array<number>(CELLS).fill(0);
    let most = 0;
    for (let a = 0; a < SIDE; a++) {
      const row = new Array<number>(CELLS).fill(0);
      const column = new Array<number>(CELLS).fill(0);
      for (let b = 0; b < SIDE; b++) {
        counts[design(b, a)]++;
        row[design(b, a)]++;
        column[design(a, b)]++;
      }
      most = Math.max(most, ...row, ...column);
    }
    const wanted = SIDE ** 2 / CELLS;
    for (const count of counts)
      expect(Math.abs(count - wanted)).toBeLessThan(4 * Math.sqrt(wanted));
    // Of the 8 that a line of 128 has on average.
    expect(most).toBeLessThan(8 + 6 * Math.sqrt(8));
  });
});

it("counts how much of the ground each state has", () => {
  const shares = stateShares();
  expect(shares.reduce((sum, one) => sum + one)).toBeCloseTo(1);
  expect(shares[0]).toBeGreaterThan(0.7);
});

it("says why a picture cannot be drawn from its cells", () => {
  const size = (width: number, height = width) => ({ width, height });
  expect(cellFault({ cells: 16 }, size(2048))).toBeNull();
  expect(cellFault({}, size(100, 30))).toBeNull();
  for (const cells of [0, -16, 8, 16.5, 32])
    expect(cellFault({ cells }, size(2048))).toBe("count");
  expect(cellFault({ cells: 16 }, size(2048, 1024))).toBe("picture");
  expect(cellFault({ cells: 16 }, size(2050))).toBe("picture");
});
