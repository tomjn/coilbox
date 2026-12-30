import { describe, expect, it } from "vitest";
import {
  CELL,
  changedPieces,
  DeckCellSet,
  type DeckPiece,
  deckPieces,
  deckSquares,
} from "./deckBrush";
import { CORNERS } from "./deckOutlines";
import { NO_PAINT, PaintStroke } from "./groundPaint";
import type { MapPoint } from "./mapDoc";
import { STEP, Stroke } from "./strokeHeights";

type Way = readonly (readonly [number, number])[];
const WIDTHS = [64, 128, 192, 320];

/** The cells that a drag crosses, which is a line through these places. */
function crossed(way: Way, radius: number): DeckCellSet {
  const cells = new DeckCellSet();
  const places = way.map(([x, z]): MapPoint => ({ x, z }));
  places.forEach((to, n) => {
    for (const square of deckSquares(places[Math.max(0, n - 1)], to, radius))
      cells.add(square);
  });
  return cells;
}

/** A drag of so many cells at an angle. */
const slanted = (degrees: number, cells: number): Way => {
  const angle = (degrees * Math.PI) / 180;
  return [
    [700, 730],
    [
      700 + Math.cos(angle) * cells * CELL,
      730 + Math.sin(angle) * cells * CELL,
    ],
  ];
};

const added = (cells: DeckCellSet, pieces: readonly DeckPiece[]) => {
  const own = new Set([...cells].map(String));
  return pieces.filter(({ x, z }) => !own.has(`${x},${z}`));
};

/** The walls of a deck by the lines that they lie on, and how long each is in cells. */
function walls(pieces: readonly DeckPiece[]) {
  const [slants, grid] = [new Set<string>(), new Map<string, number>()];
  /** The sides of all pieces. One that two have is inside. */
  const sides = new Map<string, number>();
  for (const { x, z, corner } of pieces) {
    const has = (cx: number, cz: number) => {
      const own = CORNERS[corner];
      return !own || own[0] === cx || own[1] === cz;
    };
    for (const [is, side] of [
      [has(-1, 0), `x${x},${z}`],
      [has(1, 0), `x${x + 1},${z}`],
      [has(0, -1), `z${z},${x}`],
      [has(0, 1), `z${z + 1},${x}`],
    ] as const)
      if (is) sides.set(side, (sides.get(side) ?? 0) + 1);
    const own = CORNERS[corner];
    if (own)
      slants.add(own[0] === own[1] ? `+${x + z + 1},${corner}` : `-${x - z}`);
  }
  for (const [side, count] of sides) {
    if (count > 1) continue;
    const line = side.split(",")[0];
    grid.set(line, (grid.get(line) ?? 0) + 1);
  }
  return { slants: slants.size, grid: [...grid.values()] };
}

describe("the deck of a drag", () => {
  it.each(WIDTHS)("has one wall on each side at 45 degrees, %i", (radius) => {
    const { slants, grid } = walls(
      deckPieces(crossed(slanted(45, 14), radius), radius),
    );
    expect(slants).toBe(2);
    // The two walls of each end, and nothing of a stair.
    expect(grid).toHaveLength(4);
  });

  it("has one wall on each side when the hand is not steady", () => {
    const way = Array.from({ length: 80 }, (_, n): [number, number] => [
      600 + n * 24 + 40 * Math.sin(n),
      600 + n * 24 - 40 * Math.sin(n),
    ]);
    expect(walls(deckPieces(crossed(way, 192), 192)).slants).toBe(2);
  });

  it.each([20, 25, 35, 65])("has only long parts at %i degrees", (angle) => {
    const { slants, grid } = walls(
      deckPieces(crossed(slanted(angle, 24), 192), 192),
    );
    // The stair has a step for each of its cells, which is ten at least.
    expect(slants).toBeLessThanOrEqual(7);
    expect(grid.length).toBeLessThanOrEqual(9);
  });

  it.each(WIDTHS)("stays as it was where it has no slant, %i", (radius) => {
    const step = 2 * CELL;
    const ways: Way[] = [
      [[700, 730]],
      // Two squares, and the last corner with one square after it.
      [
        [700, 730],
        [700 + CELL, 730],
      ],
      [
        [700, 730],
        [700 + 4 * step, 730],
      ],
      [
        [700, 730],
        [700 + 4 * step, 730],
        [700 + 4 * step, 730 + 3 * step],
      ],
      [
        [700, 730],
        [700 + 4 * step, 730],
        [700 + 4 * step, 730 + CELL],
      ],
      [
        [700, 730],
        [700 + 4 * step, 730],
        [700 + 4 * step, 730 + 3 * step],
        [700, 730 + 3 * step],
      ],
      // Two cells further with a corner, and one that touches at a corner of the square.
      [
        [700, 730],
        [700 + step, 730],
        [700 + step, 730 + step],
      ],
      [
        [700, 730],
        [700 + CELL, 730],
        [700 + CELL, 730 + CELL],
      ],
    ];
    for (const way of ways) {
      const cells = crossed(way, radius);
      expect(added(cells, deckPieces(cells, radius))).toEqual([]);
    }
  });

  it("has every cell that the drag crossed as a whole one", () => {
    for (const radius of WIDTHS)
      for (let angle = 0; angle < 360; angle += 17) {
        const cells = crossed(slanted(angle, 15), radius);
        const whole = new Set(
          deckPieces(cells, radius)
            .filter(({ corner }) => corner < 0)
            .map(({ x, z }) => `${x},${z}`),
        );
        for (const cell of cells) expect(whole).toContain(String(cell));
      }
  });

  it("comes out turned and mirrored where the drag is", () => {
    const names = (pieces: DeckPiece[], turn = (p: number[]) => p) =>
      pieces
        .map(({ x, z, corner }) => {
          const [cx, cz] = CORNERS[corner] ?? [0, 0];
          // The middle of the cell and the way to its corner, in halves of a cell.
          return [turn([2 * x + 1, 2 * z + 1]), turn([cx, cz])].join(";");
        })
        .sort();
    for (const angle of [25, 45, 70]) {
      const cells = [...crossed(slanted(angle, 21), 192)];
      const own = deckPieces(cells, 192);
      expect(
        names(
          deckPieces(
            cells.map(([x, z]) => [-1 - x, z]),
            192,
          ),
        ),
      ).toEqual(names(own, ([x, z]) => [0 - x, z]));
      expect(
        names(
          deckPieces(
            cells.map(([x, z]) => [z, -1 - x]),
            192,
          ),
        ),
      ).toEqual(names(own, ([x, z]) => [z, 0 - x]));
    }
  });
});

describe("the ground of a deck", () => {
  const SIDE = 385;
  const [STRAIGHT, SLANT] = [8, 6];
  const map = { width: SIDE, height: SIDE, minHeight: -500, maxHeight: 500 };
  const words = Uint16Array.from({ length: SIDE * SIDE }, (_, at) =>
    // Some hills under it.
    Math.round(32768 + 3000 * Math.sin((at % SIDE) / 20) * Math.cos(at / 9000)),
  );
  const under = { ...map, words };
  const UP = { up: true, down: false };
  const lay = (stroke: Stroke, before: DeckPiece[], after: DeckPiece[]) =>
    stroke.deck(
      ...[after, changedPieces(before, after), 150],
      { straight: STRAIGHT, slant: SLANT },
      UP,
    );

  it("is that of its squares where it has no slant", () => {
    const way: Way = [
      [700, 730],
      [1500, 730],
      [1500, 1500],
    ];
    const cells = crossed(way, 192);
    const stroke = new Stroke(under, null, words);
    lay(stroke, [], deckPieces(cells, 192));
    const unit = 1000 / 65535;
    for (let at = 0; at < words.length; at += 7) {
      const [x, z] = [at % SIDE, Math.floor(at / SIDE)];
      let away = Number.POSITIVE_INFINITY;
      for (const [column, row] of cells) {
        const [x0, z0] = [(column * CELL) / STEP, (row * CELL) / STEP];
        const [x1, z1] = [x0 + CELL / STEP, z0 + CELL / STEP];
        away = Math.min(away, Math.max(0, x0 - x, x - x1, z0 - z, z - z1));
      }
      const own = -500 + words[at] * unit;
      const wall = 150 - away * STRAIGHT;
      expect(
        Math.abs(-500 + stroke.words[at] * unit - Math.max(own, wall)),
      ).toBeLessThan(2 * unit);
    }
  });

  it("is a flat wall beside a drag at 45 degrees", () => {
    const stroke = new Stroke(
      { ...under, words: words.slice().fill(32768) },
      null,
      words.slice().fill(32768),
    );
    lay(stroke, [], deckPieces(crossed(slanted(45, 14), 192), 192));
    const heightAt = (x: number, z: number) =>
      -500 + (stroke.words[z * SIDE + x] / 65535) * 1000;
    // Along the wall, so many samples out from it, it is as high everywhere.
    const [x, z] = [180, 140];
    let edge = 0;
    while (heightAt(x + edge, z - edge) > 149) edge++;
    for (const out of [0, 3, 8]) {
      const [column, row] = [x + edge + out, z - edge - out];
      const first = heightAt(column, row);
      expect(first).toBeLessThan(150);
      expect(first).toBeGreaterThan(20);
      for (let along = -40; along < 40; along++)
        expect(heightAt(column + along, row + along)).toBeCloseTo(first, 1);
    }
    expect(heightAt(x + edge + 3, z - edge - 3)).toBeCloseTo(
      heightAt(x + edge, z - edge) - 6 * SLANT,
      1,
    );
  });

  it("is the same whether the drag came at once or cell by cell, with its paint", () => {
    const way = slanted(28, 13);
    const [[x0, z0], [x1, z1]] = way;
    const size = { width: 3072, height: 3072 };
    const drag = (parts: number) => {
      const stroke = new Stroke(under, null, words);
      const paint = new PaintStroke(NO_PAINT, "a", 0.7, size);
      let pieces: DeckPiece[] = [];
      const cells = new DeckCellSet();
      for (let n = 0; n < parts; n++) {
        const at = (share: number) => ({
          x: x0 + (x1 - x0) * share,
          z: z0 + (z1 - z0) * share,
        });
        const to = at((n + 1) / parts);
        for (const square of deckSquares(at(n / parts), to, 192))
          cells.add(square);
        const next = deckPieces(cells, 192);
        lay(stroke, pieces, next);
        paint.deck(next, changedPieces(pieces, next));
        pieces = next;
      }
      return { stroke, paint };
    };
    const [once, slow] = [drag(1), drag(60)];
    expect(slow.stroke.words).toEqual(once.stroke.words);
    expect(slow.stroke.moves()).toEqual(once.stroke.moves());
    for (const [key, square] of once.paint.squares)
      expect(slow.paint.squares.get(key)).toEqual(square);
    for (const [key, square] of slow.paint.squares)
      if (!once.paint.squares.has(key)) expect(Math.max(...square)).toBe(0);
  });
});
