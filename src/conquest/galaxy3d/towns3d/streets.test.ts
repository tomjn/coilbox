import { describe, expect, it } from "vitest";
import { OPEN_GRID, type TownLots } from "./layout";
import {
  ACROSS_U,
  ACROSS_V,
  FULL,
  HIGH_SIDE,
  LOW_SIDE,
  MODE_U,
  MODE_V,
  planStreets,
  slotAt,
  slotSpan,
} from "./streets";

const count: [number, number] = [4, 4];
const [nu, nv] = OPEN_GRID.blockLots;
const row = 2 * count[0] * nu;

/** A town with something on the lots given, as [block, lot] each way. */
const lotsWith = (taken: [number, number, number, number][]): TownLots => {
  const out = new Uint8Array(row * 2 * count[1] * nv);
  for (const [ku, a, kv, b] of taken)
    out[((kv + count[1]) * nv + b) * row + (ku + count[0]) * nu + a] = 1;
  return { count, taken: out };
};

describe("slotAt", () => {
  for (const axis of [0, 1] as const)
    it(`puts every point along axis ${axis} in the slot that spans it`, () => {
      for (let t = -6; t <= 6; t += 0.0137) {
        const s = slotAt(t, axis, OPEN_GRID, count);
        if (!s) continue;
        const span = slotSpan(s.slot, axis, OPEN_GRID, count);
        expect(span.width).toBeCloseTo(s.width, 9);
        expect(t - span.low).toBeCloseTo(s.within, 9);
        expect(s.gap).toBe(s.slot % (OPEN_GRID.blockLots[axis] + 1) === 0);
      }
    });

  it("finds nothing past the last street", () => {
    const last = slotSpan(2 * count[0] * (nu + 1), 0, OPEN_GRID, count);
    expect(
      slotAt(last.low + last.width + 0.01, 0, OPEN_GRID, count),
    ).toBeUndefined();
  });
});

describe("planStreets", () => {
  const at = (s: ReturnType<typeof planStreets>, i: number, j: number) =>
    s.cells[j * s.slots[0] + i];

  it("draws no street for an empty town", () => {
    const s = planStreets(lotsWith([]), OPEN_GRID);
    expect(s.cells.every((c) => c === 0)).toBe(true);
  });

  it("runs a street out to the last building and no further", () => {
    // One building, on the outer row of block 1 across, lot 2 along.
    const s = planStreets(lotsWith([[1, 2, 1, 1]]), OPEN_GRID);
    const lotU = (1 + count[0]) * (nu + 1) + 1 + 2;
    const gapV = (1 + 1 + count[1]) * (nv + 1);
    // The street on its outer side reaches along to it.
    expect(at(s, lotU, gapV) & ACROSS_V).not.toBe(0);
    // And no further out along the axis than its lot.
    for (let i = lotU + 1; i < s.slots[0]; i++)
      expect(at(s, i, gapV) & ACROSS_V).toBe(0);
    // It joins the crossing nearer the middle.
    const crossing = (1 + count[0]) * (nu + 1);
    for (let i = crossing; i <= lotU; i++)
      expect(at(s, i, gapV) & ACROSS_V).not.toBe(0);
    for (let i = 0; i < crossing; i++)
      expect(at(s, i, gapV) & ACROSS_V).toBe(0);
  });

  it("keeps an avenue with buildings on one side to that side", () => {
    // Block 2 along ends at an avenue, the one after every third block.
    const s = planStreets(lotsWith([[2, nu - 1, 0, 0]]), OPEN_GRID);
    const avenue = (3 + count[0]) * (nu + 1);
    expect(slotSpan(avenue, 0, OPEN_GRID, count).width).toBe(OPEN_GRID.avenue);
    const lotV = count[1] * (nv + 1) + 1;
    const cell = at(s, avenue, lotV);
    expect(cell & ACROSS_U).not.toBe(0);
    expect((cell >> MODE_U) & 3).toBe(LOW_SIDE);
    // The same avenue with buildings both sides is drawn whole.
    const both = planStreets(
      lotsWith([
        [2, nu - 1, 0, 0],
        [3, 0, 0, 0],
      ]),
      OPEN_GRID,
    );
    expect((at(both, avenue, lotV) >> MODE_U) & 3).toBe(FULL);
    // And with buildings on the far side only, it keeps to that side.
    const far = planStreets(lotsWith([[3, 0, 0, 0]]), OPEN_GRID);
    expect((at(far, avenue, lotV) >> MODE_U) & 3).toBe(HIGH_SIDE);
  });

  it("decides an avenue's side block by block along it", () => {
    // Built on the near side beside block 0 across, on the far side beside
    // block 2, and on neither beside block 1 between them.
    const s = planStreets(
      lotsWith([
        [2, nu - 1, 0, 0],
        [3, 0, 2, 0],
      ]),
      OPEN_GRID,
    );
    const avenue = (3 + count[0]) * (nu + 1);
    const lot = (kv: number) => (kv + count[1]) * (nv + 1) + 1;
    expect((at(s, avenue, lot(0)) >> MODE_U) & 3).toBe(LOW_SIDE);
    expect((at(s, avenue, lot(2)) >> MODE_U) & 3).toBe(HIGH_SIDE);
    // The empty stretch follows the nearer built one, and the crossings
    // between stretches that differ are drawn whole.
    expect(at(s, avenue, lot(1)) & ACROSS_U).not.toBe(0);
    expect((at(s, avenue, lot(1) - 1) >> MODE_U) & 3).toBe(LOW_SIDE);
    expect((at(s, avenue, lot(2) - 1) >> MODE_U) & 3).toBe(FULL);
  });

  it("marks both streets at a crossing they both reach", () => {
    const s = planStreets(lotsWith([[0, 0, 0, 0]]), OPEN_GRID);
    const middle = [count[0] * (nu + 1), count[1] * (nv + 1)];
    const cell = at(s, middle[0], middle[1]);
    expect(cell & ACROSS_U).not.toBe(0);
    expect(cell & ACROSS_V).not.toBe(0);
    expect((cell >> MODE_V) & 3).toBe(HIGH_SIDE);
  });
});
