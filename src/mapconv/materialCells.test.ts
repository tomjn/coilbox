/** The cells of a material (issue #7452), with the cases that Compile is tested with too. */
import { describe, expect, it } from "vitest";
import shared from "../../shared/ground-materials.json";
import {
  cellAt,
  cellFault,
  cellUnder,
  designAt,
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
  const each = (check: (x: number, y: number, design: number) => void) => {
    for (let y = -150; y < 150; y++)
      for (let x = -150; x < 150; x++) check(x, y, designAt(x, y));
  };

  it("lay what is cut from one picture together", () => {
    each((x, y, design) => {
      if (design === 3) expect(designAt(x + 1, y)).toBe(4);
      if (design === 4) expect(designAt(x - 1, y)).toBe(3);
      if (design < 5 || design > 8) return;
      const [left, top] = [x - ((design - 5) & 1), y - ((design - 5) >> 1)];
      const four = [0, 1, 2, 3].map((n) =>
        designAt(left + (n & 1), top + (n >> 1)),
      );
      expect(four).toEqual([5, 6, 7, 8]);
    });
  });

  it("end a channel only where it crosses another", () => {
    each((x, y, design) => {
      const goesOn = (across: number, down: number) =>
        expect([design, 2]).toContain(designAt(x + across, y + down));
      if (design === 0) {
        goesOn(1, 0);
        goesOn(-1, 0);
      }
      if (design === 1) {
        goesOn(0, 1);
        goesOn(0, -1);
      }
    });
  });

  it("lay no hatch, vents or open panels beside their like", () => {
    each((x, y, design) => {
      if (design < 13) return;
      expect(designAt(x + 1, y)).not.toBe(design);
      expect(designAt(x, y + 1)).not.toBe(design);
    });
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
