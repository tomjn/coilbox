import { describe, expect, it } from "vitest";
import { amountsOf } from "./brushShapes";
import { type BrushPlace, brushPlaces } from "./brushStamps";
import {
  inWholeSquares,
  NO_PAINT,
  PAINT_SQUARE,
  type Painted,
  type PaintSquares,
  PaintStroke,
  PLANE,
  PROTECTED,
  protectedAs,
  rulesOffAs,
  withPaint,
} from "./groundPaint";
import { RULES } from "./mapDoc";
import { SYMMETRIES } from "./symmetry";

const MAP = { width: 1024, height: 1024 };
const ORDER = ["a", "b", "c", "d"];

/** A map with these planes at the first value. */
const paintOf = (values: number[], order = ORDER): Painted => {
  const square = new Uint8Array(values.length * PLANE);
  values.forEach((value, n) => {
    square[n * PLANE] = value;
  });
  return { order, squares: new Map([["0,0", square]]) };
};
/** All planes at a value of the map. */
const at = ({ squares }: Pick<Painted, "squares">, x: number, z: number) => {
  const key = `${Math.floor(x / PAINT_SQUARE)},${Math.floor(z / PAINT_SQUARE)}`;
  const square = squares.get(key) ?? new Uint8Array();
  const first = (z % PAINT_SQUARE) * PAINT_SQUARE + (x % PAINT_SQUARE);
  return Array.from(
    { length: square.length / PLANE },
    (_, n) => square[n * PLANE + first],
  );
};
/** The middle of a value of the map. */
const middle = (x: number, z: number) => ({ x: x * 4 + 2, z: z * 4 + 2 });
const dot = (stroke: PaintStroke, x: number, z: number, radius: number) => {
  const place = middle(x, z);
  stroke.along([[place, place]], radius, true);
  return stroke;
};

describe("what a stroke does to a value, by the table of the contract", () => {
  it.each([
    [[0, 0, 0, 0], 1, 0.5, [0, 128, 0, 0]],
    [[0, 128, 0, 0], 1, 0.5, [0, 192, 0, 0]],
    [[100, 100, 55, 0], 0, 0.5, [177, 50, 28, 0]],
    [[100, 100, 55, 0], 3, 1, [0, 0, 0, 255]],
    [[1, 1, 1, 252], 0, 0.01, [4, 1, 1, 249]],
    [[100, 100, 55, 0], null, 0.5, [50, 50, 28, 0]],
  ])("%j, plane %s by %d", (before, plane, amount, after) => {
    const material = plane === null ? null : ORDER[plane];
    const paint = paintOf(before);
    const stroke = dot(new PaintStroke(paint, material, amount, MAP), 0, 0, 8);
    expect(at(stroke, 0, 0)).toEqual(after);
    const moves = stroke.moves();
    const kept = moves && at(withPaint(paint, moves), 0, 0);
    expect([...(kept ?? []), 0, 0, 0, 0].slice(0, 4)).toEqual(after);
    // What was there stays as it was, for undo.
    expect(at(paint, 0, 0)).toEqual(before);
  });
});

describe("one stroke", () => {
  it("never goes past its strength where it crosses itself, and the next adds", () => {
    const cross = (paint: Painted) => {
      const stroke = new PaintStroke(paint, "a", 0.5, MAP);
      stroke.along([[middle(20, 40), middle(60, 40)]], 40, false);
      stroke.along([[middle(40, 20), middle(40, 60)]], 40, false);
      const moves = stroke.moves();
      if (!moves) throw new Error("nothing painted");
      return withPaint(paint, moves);
    };
    const once = cross(NO_PAINT);
    expect(at(once, 40, 40)).toEqual([128]);
    expect(at(once, 30, 40)).toEqual([128]);
    expect(at(cross(once), 40, 40)).toEqual([192]);
  });

  it("has no dots where the pointer went far at once", () => {
    const stroke = new PaintStroke(NO_PAINT, "a", 1, MAP);
    stroke.along([[middle(10, 50), middle(240, 70)]], 24, true);
    for (let x = 10; x <= 240; x++)
      expect(at(stroke, x, Math.round(50 + ((x - 10) * 20) / 230))).toEqual([
        255,
      ]);
  });

  it("has one value at a hard edge that is part paint", () => {
    const stroke = dot(new PaintStroke(NO_PAINT, "a", 1, MAP), 50, 50, 30);
    const row = Array.from({ length: 11 }, (_, n) => at(stroke, 50 + n, 50)[0]);
    // At 28 elmos of 30 it is full, and at 32 it is not there.
    expect(row).toEqual([255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0]);
    const other = dot(new PaintStroke(NO_PAINT, "a", 1, MAP), 50, 50, 32);
    expect([57, 58, 59].map((x) => at(other, x, 50)[0])).toEqual([255, 128, 0]);
  });

  it("gives a new material the next plane, and takes the first of two with one name", () => {
    const paint = paintOf([10, 20], ["a", "b"]);
    const rock = dot(new PaintStroke(paint, "rock", 1, MAP), 200, 200, 8);
    const next = withPaint(
      paint,
      rock.moves() ?? { material: null, amounts: new Map() },
    );
    expect(next.order).toEqual(["a", "b", "rock"]);
    expect(at(next, 200, 200)).toEqual([0, 0, 255]);
    // The squares that it did not touch are the very same.
    expect(next.squares.get("0,0")).toBe(paint.squares.get("0,0"));
    const twice = paintOf([10, 20], ["a", "a"]);
    const more = dot(new PaintStroke(twice, "a", 1, MAP), 0, 0, 8).moves();
    expect(more && at(withPaint(twice, more), 0, 0)).toEqual([255]);
  });

  it("changes nothing where there is nothing to erase or to add", () => {
    const erase = new PaintStroke(paintOf([0, 9]), null, 1, MAP);
    expect(dot(erase, 200, 200, 40).moves()).toBeNull();
    const full = new PaintStroke(paintOf([255]), "a", 1, MAP);
    expect(dot(full, 0, 0, 1).moves()).toBeNull();
    const outside = new PaintStroke(NO_PAINT, "a", 1, MAP);
    expect(dot(outside, -50, 300, 40).moves()).toBeNull();
  });

  it("leaves no plane and no order once all is erased", () => {
    const paint = paintOf([0, 9]);
    const all = dot(new PaintStroke(paint, null, 1, MAP), 0, 0, 8).moves();
    expect(all && withPaint(paint, all)).toBe(NO_PAINT);
  });
});

it("a stroke that keeps a rule off adds to its plane alone, and Let it back in takes from it", () => {
  const off = paintOf([100, 200, 9], [...RULES]);
  const after = (alone: "add" | "take") => {
    const stroke = new PaintStroke(off, "shore", 0.5, MAP, alone);
    const moves = dot(stroke, 0, 0, 8).moves();
    expect(moves?.alone).toBe(alone);
    const kept = moves && at(withPaint(off, moves), 0, 0);
    expect(kept).toEqual(at(stroke, 0, 0));
    return kept;
  };
  expect(after("add")).toEqual([100, 228, 9]);
  expect(after("take")).toEqual([100, 100, 9]);
  const none = new PaintStroke(rulesOffAs(new Map()), "seaBed", 1, MAP, "take");
  expect(dot(none, 0, 0, 8).moves()).toBeNull();
});

describe("a stroke that protects ground", () => {
  const stroke = (squares: PaintSquares, alone: "add" | "take") =>
    new PaintStroke(protectedAs(squares), PROTECTED, 1, MAP, alone, true);
  /** The squares of 16 elmos that are protected, by column and row. */
  const cellsOf = (squares: PaintSquares) => {
    const square = squares.get("0,0") ?? new Uint8Array(PLANE);
    const found: string[] = [];
    for (let z = 0; z < 32; z++)
      for (let x = 0; x < 32; x++) {
        const values = Array.from(
          { length: 16 },
          (_, n) => square[(z * 4 + (n >> 2)) * 128 + x * 4 + (n % 4)],
        );
        // Never a part of one.
        expect(new Set(values).size).toBe(1);
        if (values[0] === 255) found.push(`${x},${z}`);
      }
    return found;
  };
  const kept = (squares: PaintSquares, one: PaintStroke) => {
    const moves = one.moves();
    return moves ? withPaint(protectedAs(squares), moves).squares : squares;
  };
  const press = (one: PaintStroke, x: number, z: number, radius: number) => {
    one.along(
      [
        [
          { x, z },
          { x, z },
        ] as const,
      ],
      radius,
      true,
    );
    return one;
  };

  it("takes whole squares of 16 elmos, and shows those that it keeps", () => {
    const one = press(stroke(new Map(), "add"), 40, 40, 4);
    expect(cellsOf(one.squares)).toEqual(["2,2"]);
    // Over an edge, both.
    press(one, 96, 40, 4);
    const after = kept(new Map(), one);
    expect(cellsOf(after)).toEqual(["2,2", "5,2", "6,2"]);
    expect(cellsOf(one.squares)).toEqual(cellsOf(after));
  });

  it("lets go of whole squares too, and leaves no file where none is left", () => {
    const all = kept(new Map(), press(stroke(new Map(), "add"), 48, 48, 4));
    expect(cellsOf(all)).toHaveLength(4);
    const less = kept(all, press(stroke(all, "take"), 40, 40, 4));
    expect(cellsOf(less)).toEqual(["3,2", "2,3", "3,3"]);
    expect(kept(all, press(stroke(all, "take"), 48, 48, 30)).size).toBe(0);
    expect(press(stroke(all, "add"), 48, 48, 4).moves()).toBeNull();
  });

  it("is whole squares again once it was turned with the map", () => {
    const whole = kept(new Map(), press(stroke(new Map(), "add"), 40, 40, 4));
    expect(inWholeSquares(whole).get("0,0")).toBe(whole.get("0,0"));
    const turned = new Uint8Array(PLANE);
    // Half or more at one value of the third, and less than that in the next.
    [turned[8], turned[12]] = [128, 127];
    const after = inWholeSquares(new Map([["0,0", turned]]));
    expect(cellsOf(after)).toEqual(["2,0"]);
    expect(inWholeSquares(new Map([["0,0", turned.fill(9)]])).size).toBe(0);
  });

  it("has a hard edge with a soft brush, at half of what that does", () => {
    const one = stroke(new Map(), "add");
    const place: BrushPlace = { x: 256, z: 256 };
    one.stamp([place], 100);
    const across = cellsOf(one.squares).filter((cell) => cell.endsWith(",16"));
    expect(across.length).toBeGreaterThan(4);
    expect(across.length).toBeLessThan(12);
  });
});

describe("the copies of a stroke", () => {
  it.each(SYMMETRIES.filter((one) => one !== "none"))(
    "are exact with %s, for a line and for a shape",
    (symmetry) => {
      const stroke = new PaintStroke(NO_PAINT, "a", 0.7, MAP);
      const [a, b] = [
        { x: 200.0625, z: 130.5 },
        { x: 331.25, z: 260.125 },
      ];
      const ends = [a, b].map((p) => brushPlaces(p, symmetry, 1024, 1024));
      stroke.along(
        ends[0].map((from, n) => [from, ends[1][n]]),
        50,
        false,
      );
      const shape = { amounts: amountsOf("ridge"), angle: 25 };
      stroke.stamp(
        brushPlaces({ x: 700, z: 180.5 }, symmetry, 1024, 1024),
        90,
        shape,
      );
      let painted = 0;
      for (let z = 0; z < 256; z += 3)
        for (let x = 0; x < 256; x++) {
          const own = at(stroke, x, z)[0] ?? 0;
          if (own > 0) painted++;
          for (const copy of brushPlaces(middle(x, z), symmetry, 1024, 1024))
            expect(at(stroke, (copy.x - 2) / 4, (copy.z - 2) / 4)[0] ?? 0).toBe(
              own,
            );
        }
      expect(painted).toBeGreaterThan(500);
    },
  );
});
