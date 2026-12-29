import { describe, expect, it } from "vitest";
import shared from "../../shared/strokes.json";
import { amountsOf, SHAPES } from "./brushShapes";
import { brushPlaces } from "./brushStamps";
import {
  emptyMapDoc,
  type MapPoint,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import { type LaidPatch, PatchHeights } from "./patchHeights";
import {
  type Heights,
  heightsOf,
  maxSlopeValue,
  slopeMap,
} from "./playability";
import {
  addRect,
  heightOn,
  layChange,
  layChanges,
  Stroke,
  squareOf,
  strokesOf,
  withMoves,
  withSquares,
  withStrokes,
} from "./strokeHeights";
import { mirrored, ringOf, SYMMETRIES, type Symmetry } from "./symmetry";
import { weathered } from "./weather";

const NAME = "a".repeat(64);

/** Level ground of `side` samples a side. */
function level(side: number, height = 0, low = -100, high = 100): Heights {
  const word = Math.round(((height - low) / (high - low)) * 65535);
  const words = new Uint16Array(side * side).fill(word);
  return heightsOf({ words, width: side, height: side }, low, high);
}

/** Every changed sample of a stroke as one list. */
const changesOf = (stroke: Stroke, map: Heights) =>
  withMoves(null, [stroke.moves()], map) ??
  new Int32Array(map.width * map.height);

/** `strokes.rs` is tested with the same file. */
describe("the shared cases", () => {
  it.each(shared.cases)("$word by $change on $range is $result", (one) => {
    const [low, high] = one.range;
    expect(layChange(one.word, one.change, low, high)).toBe(one.result);
  });

  it("have each change on the same sample of the map", () => {
    const { columns, rows, range, word, squares, words } = shared.map;
    const own = Object.entries(squares).map(([key, list]) => {
      const values = new Int32Array(64 * 64);
      for (const [x, z, change] of list) values[z * 64 + x] = change;
      return [key, values] as [string, Int32Array];
    });
    const changes = withSquares(null, own, { width: columns, height: rows });
    const ground = new Uint16Array(columns * rows).fill(word);
    const expected = ground.slice();
    for (const [x, z, after] of words) expected[z * columns + x] = after;
    expect(layChanges(ground, changes, range[0], range[1])).toEqual(expected);
  });
});

describe("the squares of a map", () => {
  // Of 1 by 1 units, so 65 samples a side.
  const map = { width: 65, height: 65 };

  it("has the last column and row in squares of their own", () => {
    const one = (at: number, value: number) => {
      const square = new Int32Array(64 * 64);
      square[at] = value;
      return square;
    };
    const changes = withSquares(
      null,
      [
        ["0,0", one(63 * 64 + 63, 1)],
        ["1,0", one(5 * 64, 2)],
        ["0,1", one(7, 3)],
        ["1,1", one(0, 4)],
        // Past the edge.
        ["2,0", one(0, 5)],
      ],
      map,
    );
    const found = [...changes.entries()].filter(([, value]) => value !== 0);
    expect(found).toEqual([
      [5 * 65 + 64, 2],
      [63 * 65 + 63, 1],
      [64 * 65 + 7, 3],
      [64 * 65 + 64, 4],
    ]);
    expect(squareOf(changes, "1,0", map)).toEqual(one(5 * 64, 2));
    expect(squareOf(changes, "2,0", map)).toEqual(new Int32Array(64 * 64));
    expect(withSquares(changes, [["1,0", null]], map)[5 * 65 + 64]).toBe(0);
  });
});

describe("a stroke", () => {
  const middle = { x: 512, z: 512 };
  const at = 64 * 129 + 64;

  it("moves the middle by all of it and the edge by nothing", () => {
    const ground = level(129);
    const stroke = new Stroke(ground, null, ground.words);
    const rects = stroke.stamp([middle], 80, 10);
    expect(rects).toEqual([{ x0: 54, z0: 54, x1: 75, z1: 75 }]);
    const changes = changesOf(stroke, ground);
    expect(changes[at]).toBe(640);
    expect(changes[at + 10]).toBe(0);
    // Half way: (1 - 1/4)² of it.
    expect(changes[at + 5]).toBe(360);
    // What is kept is rounded to 1/64 of an elmo, so it is out by half of that at most.
    const kept = layChanges(ground.words, changes, -100, 100);
    const half = 65535 / 200 / 128 + 1;
    expect(
      kept.every((word, n) => Math.abs(word - stroke.words[n]) <= half),
    ).toBe(true);
  });

  it("adds up steps that are smaller than what can be kept", () => {
    const ground = level(129);
    const stroke = new Stroke(ground, null, ground.words);
    for (let n = 0; n < 1000; n++) stroke.stamp([middle], 80, 0.001);
    expect(changesOf(stroke, ground)[at]).toBe(64);
  });

  it("stops at the ends of the range, and comes away from them at once", () => {
    const ground = level(129, 60);
    const stroke = new Stroke(ground, null, ground.words);
    for (let n = 0; n < 50; n++) stroke.stamp([middle], 80, 10);
    expect(stroke.words[at]).toBe(65535);
    const top = changesOf(stroke, ground)[at];
    expect(Math.abs(top - 40 * 64)).toBeLessThanOrEqual(1);
    stroke.stamp([middle], 80, -10);
    expect(changesOf(stroke, ground)[at]).toBe(top - 640);
  });

  it("does not first work off a change that reaches past the range", () => {
    const ground = level(129, 60);
    const before = new Int32Array(ground.words.length).fill(400 * 64);
    const words = layChanges(ground.words, before, -100, 100);
    const stroke = new Stroke(ground, before, words);
    stroke.stamp([middle], 80, -10);
    const after = withMoves(before, [stroke.moves()], ground);
    expect(Math.abs((after?.[at] ?? 0) - 30 * 64)).toBeLessThanOrEqual(1);
  });

  it("that changes nothing has no moves", () => {
    const ground = level(129, -100);
    const stroke = new Stroke(ground, null, ground.words);
    stroke.stamp([middle], 80, -10);
    expect(stroke.moves().size).toBe(0);
  });

  it("changes the squares that it is in and no other", () => {
    const ground = level(193);
    const stroke = new Stroke(ground, null, ground.words);
    stroke.stamp([{ x: 512, z: 300 }], 80, 10);
    expect([...stroke.moves().keys()].sort()).toEqual(["0,0", "1,0"]);
  });

  const mapSide = 1024;
  const kinds: Symmetry[] = [
    ...SYMMETRIES.filter((kind) => kind !== "none"),
    ringOf(4),
  ];
  it.each(kinds)("is the same in each copy of %s", (symmetry) => {
    const ground = level(129);
    const stroke = new Stroke(ground, null, ground.words);
    // One that is on its own copy and one that is not.
    for (const from of [
      { x: 500.3125, z: 470.6875 },
      { x: 130, z: 260.0625 },
    ])
      for (const step of [3, 0.21, -1.3])
        stroke.stamp(
          [from, ...mirrored(from, symmetry, mapSide, mapSide)],
          100.3,
          step,
        );
    const changes = changesOf(stroke, ground);
    expect(changes.some((value) => value !== 0)).toBe(true);
    let wrong = 0;
    for (let z = 0; z < 129; z++)
      for (let x = 0; x < 129; x++)
        for (const copy of mirrored(
          { x: x * 8, z: z * 8 },
          symmetry,
          mapSide,
          mapSide,
        )) {
          const there = Math.round(copy.z / 8) * 129 + Math.round(copy.x / 8);
          if (
            changes[there] !== changes[z * 129 + x] ||
            stroke.words[there] !== stroke.words[z * 129 + x]
          )
            wrong++;
        }
    expect(wrong).toBe(0);
  });

  it("raises the ground at an axis no faster than beside it", () => {
    const ground = level(129);
    const stroke = new Stroke(ground, null, ground.words);
    const places: MapPoint[] = [
      { x: 480, z: 512 },
      { x: 544, z: 512 },
    ];
    stroke.stamp(places, 80, 10);
    expect(Math.max(...changesOf(stroke, ground))).toBe(640);
  });
});

describe("the ground with patches and strokes", () => {
  const ground = level(33, 10);
  const changes = Int32Array.from({ length: 33 * 33 }, (_, n) =>
    n % 3 === 0 ? (n % 7) * 200 - 500 : 0,
  );
  const patch = (id: string, x: number): LaidPatch => ({
    patch: {
      ...{ id, name: "", picture: "", heights: "h.png", low: 20, high: 160 },
      ...{ x, z: 96, sizeX: 64, sizeZ: 96, angle: 20, blend: 8 },
    },
    relief: {
      ...{ words: Uint16Array.from([0, 20000, 40000, 65535]) },
      ...{ columns: 2, rows: 2 },
    },
    alpha: null,
  });

  it("is every stroke over the patches, wherever one was dragged before", () => {
    const engine = new PatchHeights(ground, changes);
    for (const x of [64, 100, 128, 90]) {
      const patches = [patch("a", x), patch("b", 110)];
      const under = new PatchHeights(ground).update(patches);
      const both = engine.stages(patches);
      expect(both.under).toEqual(under);
      expect(both.under.words).toEqual(under.words);
      expect(both.heights.words).toEqual(
        layChanges(under.words, changes, under.minHeight, under.maxHeight),
      );
      expect(both.heights.maxHeight).toBe(160);
    }
  });

  it("is the ground again without either", () => {
    expect(new PatchHeights(ground).update([]).words).toEqual(ground.words);
  });
});

describe("the rectangles to draw", () => {
  const rect = (x0: number, x1: number) => ({ x0, z0: 0, x1, z1: 5 });
  it("are joined where they meet", () => {
    const rects = [rect(0, 4), rect(20, 24)];
    addRect(rects, rect(10, 12));
    expect(rects).toHaveLength(3);
    addRect(rects, rect(3, 11));
    expect(rects).toHaveLength(2);
    expect(rects).toContainEqual(rect(0, 12));
    // It reaches the last one, and through that the first.
    addRect(rects, rect(12, 21));
    expect(rects).toEqual([rect(0, 24)]);
  });
});

it("reads the ground between its samples", () => {
  const words = Uint16Array.from([0, 65535, 0, 65535]);
  const grid = { width: 2, height: 2, minHeight: 0, maxHeight: 100 };
  expect(heightOn(words, grid, { x: 2, z: 8 })).toBe(25);
  expect(heightOn(words, grid, { x: 80, z: -5 })).toBe(100);
});

describe("the strokes in the document", () => {
  it("are left out where they are empty, and other fields stay", () => {
    const doc = emptyMapDoc();
    const with1 = withStrokes(doc, { "0,1": NAME });
    expect(strokesOf(with1)).toEqual({ "0,1": NAME });
    expect(withStrokes(with1, {})).toEqual(doc);
    expect(strokesOf(withStrokes(with1, {}))).toBeUndefined();
    const kept = { order: ["sand"], paint: { "0,0": NAME } };
    const painted = { ...doc, strokes: { ...kept, heights: { "0,0": NAME } } };
    expect(withStrokes(painted, {}).strokes).toEqual(kept);
  });

  it("are read back, and a name that is none is refused", () => {
    const doc = withStrokes(emptyMapDoc(), { "3,4": NAME });
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
    const read = (heights: object) =>
      parseMapDoc(JSON.stringify({ strokes: { heights } }));
    expect(read({ "3,4": "../x" })).toEqual({
      error: 'strokes.heights["3,4"] must be 64 digits from 0 to f',
    });
    expect(read({ "3, 4": NAME })).toEqual({
      error: 'strokes.heights["3, 4"] must be at a column and a row',
    });
  });
});

/** The height of each sample, with a stroke on the ground. */
const heightsAfter = (ground: Heights, stroke: Stroke) =>
  Array.from(
    changesOf(stroke, ground),
    (change, n) =>
      ground.minHeight +
      (ground.words[n] / 65535) * (ground.maxHeight - ground.minHeight) +
      change / 64,
  );

describe("Smooth", () => {
  const SIDE = 65;
  const middle = { x: 256, z: 256 };
  const at = 32 * SIDE + 32;

  it("leaves level ground as it is, also at the edge of the map", () => {
    const ground = level(SIDE, 40);
    const stroke = new Stroke(ground, null, ground.words);
    stroke.smooth([{ x: 0, z: 0 }, middle], 200, 30);
    expect(stroke.moves().size).toBe(0);
    expect(stroke.words).toEqual(ground.words);
  });

  it("takes a spike down, and never below its neighbours", () => {
    const ground = level(SIDE);
    ground.words[at] = 65535;
    const stroke = new Stroke(ground, null, ground.words);
    for (const passes of [1, 1, 3]) {
      stroke.smooth([middle], 200, passes);
      const after = heightsAfter(ground, stroke);
      const near = [at - 1, at + 1, at - SIDE, at + SIDE, at - SIDE - 1];
      expect(after[at]).toBeLessThan(100);
      for (const one of near) expect(after[at]).toBeGreaterThan(after[one]);
    }
  });

  it("reads the heights from before the step", () => {
    const ground = level(SIDE);
    ground.words[at] = 65535;
    const stroke = new Stroke(ground, null, ground.words);
    stroke.smooth([middle], 2000, 1);
    const after = heightsAfter(ground, stroke);
    expect(after[at - 1]).toBeCloseTo(after[at + 1], 1);
    expect(after[at - SIDE]).toBeCloseTo(after[at + SIDE], 1);
    expect(after[at]).toBeCloseTo(25, 0);
  });

  it("does not let the edge of the map sink", () => {
    const ground = level(SIDE, 40);
    ground.words[0] = 65535;
    const stroke = new Stroke(ground, null, ground.words);
    stroke.smooth([{ x: 0, z: 0 }], 200, 40);
    const after = heightsAfter(ground, stroke);
    expect(Math.min(...after)).toBeGreaterThan(39.9);
  });
});

describe("Level", () => {
  const middle = { x: 512, z: 512 };
  const at = 64 * 129 + 64;

  it("brings the ground to the height and stops there", () => {
    const ground = level(129, -20);
    ground.words[at] = 65535;
    const stroke = new Stroke(ground, null, ground.words);
    for (let n = 0; n < 100; n++) stroke.level([middle], 80, 30, 5);
    const after = heightsAfter(ground, stroke);
    expect(after[at]).toBeCloseTo(30, 1);
    expect(after[at + 3]).toBeCloseTo(30, 1);
    expect(after[at + 20]).toBeCloseTo(-20, 1);
    expect(stroke.reached).toBeNull();
  });

  it("says that a height past the range was reached", () => {
    const ground = level(129);
    const stroke = new Stroke(ground, null, ground.words);
    stroke.level([middle], 80, 400, 50);
    expect(stroke.reached).toBeNull();
    for (let n = 0; n < 5; n++) stroke.level([middle], 80, 400, 50);
    expect(stroke.reached).toBe("max");
  });
});

describe("Weather", () => {
  const SIDE = 129;
  const WORLD = (SIDE - 1) * 8;
  const middle = { x: 512, z: 512 };

  /** The same hill on each side, and how far each height of it is to move, in elmos. */
  const hills = (symmetry: Symmetry) => {
    const flat = level(SIDE, 20, -100, 700);
    const raised = new Stroke(flat, null, flat.words);
    const places = [{ x: 400, z: 440 }];
    raised.stamp(
      [...places, ...mirrored(places[0], symmetry, WORLD, WORLD)],
      300,
      200,
    );
    const words = raised.words.slice();
    const ground = heightsOf({ ...flat, words }, -100, 700);
    const moves = weathered({ heights: ground, tiles: null, symmetry });
    return { ground, moves, whole: (at: number) => moves[at] / 64 };
  };

  it("stops at the weathering, however long it is held", () => {
    const { ground, moves, whole } = hills("none");
    const stroke = new Stroke(ground, null, ground.words);
    for (let n = 0; n < 200; n++) stroke.weather([middle], 480, whole, 0.1);
    const changes = changesOf(stroke, ground);
    const far = [...changes].filter(
      (change, at) =>
        Math.abs(change) > Math.abs(moves[at]) + 1 || change * moves[at] < 0,
    );
    expect(far).toEqual([]);
    const near = [...moves.keys()].filter(
      (at) => Math.hypot((at % SIDE) - 64, Math.floor(at / SIDE) - 64) < 40,
    );
    const done = near.filter((at) => Math.abs(changes[at] - moves[at]) <= 1);
    expect(done.length / near.length).toBeGreaterThan(0.95);
  });

  it("sets soil down at the foot of a hill that is as large as the brush", () => {
    const flat = level(SIDE, 20, -100, 700);
    const raised = new Stroke(flat, null, flat.words);
    raised.stamp([middle], 300, 200);
    const words = raised.words.slice();
    const ground = heightsOf({ ...flat, words }, -100, 700);
    const moves = weathered({ heights: ground, tiles: null, symmetry: "none" });
    const stroke = new Stroke(ground, null, ground.words);
    for (let n = 0; n < 120; n++)
      stroke.weather([middle], 300, (at) => moves[at] / 64, 0.5 / 60);
    const changes = changesOf(stroke, ground);
    const mean = (from: number, to: number) => {
      const all = [...changes].filter((_, at) => {
        const x = (at % SIDE) - 64;
        const away = Math.hypot(x, Math.floor(at / SIDE) - 64) * 8;
        return away >= from && away < to;
      });
      return all.reduce((sum, change) => sum + change, 0) / all.length / 64;
    };
    expect(mean(120, 180)).toBeLessThan(-5);
    // Also past the edge of the brush, and not without end.
    expect(mean(300, 330)).toBeGreaterThan(2);
    expect(mean(490, 510)).toBe(0);
  });

  it("does as much in half a second at the full strength as in one at half", () => {
    const { ground, whole } = hills("none");
    const weatheredIn = (frames: number, by: number) => {
      const stroke = new Stroke(ground, null, ground.words);
      for (let n = 0; n < frames; n++) stroke.weather([middle], 300, whole, by);
      return changesOf(stroke, ground);
    };
    const [fast, slow] = [weatheredIn(30, 1 / 60), weatheredIn(60, 1 / 120)];
    const off = fast.map((change, at) => Math.abs(change - slow[at]));
    expect(Math.min(...fast)).toBeLessThan(-3 * 64);
    expect(Math.max(...off)).toBeLessThan(64);
  });

  it("leaves no gentle ground too steep at the edge of the brush", () => {
    const { ground, whole } = hills("none");
    const stroke = new Stroke(ground, null, ground.words);
    for (let n = 0; n < 60; n++)
      stroke.weather([{ x: 480, z: 500 }], 64, whole, 1 / 60);
    const after = heightsOf({ ...ground, words: stroke.words }, -100, 700);
    const [was, is] = [slopeMap(ground).slope, slopeMap(after).slope];
    const limit = maxSlopeValue(15);
    const steep = [...was.keys()].filter(
      (at) => was[at] <= limit && is[at] > maxSlopeValue(15.2),
    );
    expect(steep).toEqual([]);
    expect(stroke.moves().size).toBeGreaterThan(0);
  });

  it.each(SYMMETRIES.filter((one) => one !== "none"))(
    "gives the mirror image for %s, also where the copies meet",
    (symmetry) => {
      const { ground, whole } = hills(symmetry);
      const stroke = new Stroke(ground, null, ground.words);
      const at = { x: 472, z: 400 };
      const places = [at, ...mirrored(at, symmetry, WORLD, WORLD)];
      for (let n = 0; n < 5; n++) stroke.weather(places, 200, whole, 0.1);
      const changes = changesOf(stroke, ground);
      expect(changes.some((change) => change !== 0)).toBe(true);
      for (let z = 0; z < SIDE; z++)
        for (let x = 0; x < SIDE; x++)
          for (const copy of mirrored(
            { x: x * 8, z: z * 8 },
            symmetry,
            WORLD,
            WORLD,
          ))
            expect(changes[(copy.z / 8) * SIDE + copy.x / 8]).toBe(
              changes[z * SIDE + x],
            );
    },
  );
});

describe("the end of the range", () => {
  it("is said when Lower is stopped by it, also with nothing changed", () => {
    const ground = level(129, -100);
    const stroke = new Stroke(ground, null, ground.words);
    stroke.stamp([{ x: 512, z: 512 }], 80, -10);
    expect(stroke.reached).toBe("min");
    expect(stroke.moves().size).toBe(0);
  });
});

describe("Smooth and Level with what I place mirrored", () => {
  const SIDE = 129;
  const WORLD = (SIDE - 1) * 8;

  /** Ground with a bump that every one of the named symmetries leaves as it is. */
  const bumps = () => {
    const ground = level(SIDE);
    for (let z = 0; z < SIDE; z++)
      for (let x = 0; x < SIDE; x++) {
        const a = Math.abs(x - 64);
        const b = Math.abs(z - 64);
        ground.words[z * SIDE + x] += (a * b * 37 + a * a + b * b) % 9000;
      }
    return ground;
  };

  it.each(SYMMETRIES.filter((one) => one !== "none"))(
    "gives the mirror image for %s",
    (symmetry) => {
      for (const way of ["smooth", "level"] as const) {
        const ground = bumps();
        const stroke = new Stroke(ground, null, ground.words);
        const at = { x: 472, z: 400 };
        const places = [at, ...mirrored(at, symmetry, WORLD, WORLD)];
        if (way === "smooth") stroke.smooth(places, 200, 3);
        else stroke.level(places, 200, 10, 8);
        const changes = changesOf(stroke, ground);
        const differ = mirrored(at, symmetry, WORLD, WORLD).length;
        expect(differ).toBeGreaterThan(0);
        for (let z = 0; z < SIDE; z++)
          for (let x = 0; x < SIDE; x++)
            for (const copy of mirrored(
              { x: x * 8, z: z * 8 },
              symmetry,
              WORLD,
              WORLD,
            )) {
              const there = (copy.z / 8) * SIDE + copy.x / 8;
              // Ground that the symmetry leaves as it is gets the same change both sides.
              if (ground.words[there] === ground.words[z * SIDE + x])
                expect(changes[there]).toBe(changes[z * SIDE + x]);
            }
      }
    },
  );
});

describe("Round", () => {
  it("is as high as the nearest of the places makes it", () => {
    const ground = level(129);
    const at = { x: 500.3125, z: 470.6875 };
    const places = [at, ...mirrored(at, ringOf(5), 1024, 1024)];
    const stroke = new Stroke(ground, null, ground.words);
    stroke.stamp(places, 100.3, 40);
    const expected = Int32Array.from({ length: 129 * 129 }, (_, n) => {
      const away = Math.min(
        ...places.map(
          ({ x, z }) =>
            ((n % 129) * 8 - x) ** 2 + (Math.floor(n / 129) * 8 - z) ** 2,
        ),
      );
      const share = Math.max(0, 1 - away / (100.3 * 100.3));
      return Math.round(share * share * 40 * 64);
    });
    expect(changesOf(stroke, ground)).toEqual(expected);
  });
});

describe("a shape", () => {
  const SIDE = 129;
  const WORLD = 1024;
  const at = { x: 512, z: 512 };
  const stamped = (
    from: MapPoint,
    angle: number,
    symmetry: Symmetry = "none",
    name: (typeof SHAPES)[number] = "rock",
  ) => {
    const ground = level(SIDE);
    const stroke = new Stroke(ground, null, ground.words);
    const places = brushPlaces(from, symmetry, WORLD, WORLD);
    stroke.stamp(places, 200, 60, { amounts: amountsOf(name), angle });
    return changesOf(stroke, ground);
  };

  it("is turned clockwise, sample by sample", () => {
    const [still, turned] = [stamped(at, 0), stamped(at, 90)];
    let most = 0;
    for (let z = 0; z < SIDE; z++)
      for (let x = 0; x < SIDE; x++) {
        // East goes to south.
        expect(turned[x * SIDE + (SIDE - 1 - z)]).toBe(still[z * SIDE + x]);
        most = Math.max(most, still[z * SIDE + x]);
      }
    expect(most).toBeGreaterThan(50 * 64);
  });

  it("reaches right into its corners with a picture white to its edges", () => {
    const amounts = new Float32Array(256 * 256).fill(1);
    const white = (angle: number) => {
      const ground = level(SIDE);
      const stroke = new Stroke(ground, null, ground.words);
      const [rect] = stroke.stamp([at], 200, 60, { amounts, angle });
      return { all: changesOf(stroke, ground), rect };
    };
    const { all: still, rect } = white(0);
    // The radius is 25 samples.
    expect(still[(64 + 25) * SIDE + 64 + 25]).toBe(60 * 64);
    expect(still[64 * SIDE + 64 + 26]).toBe(0);
    expect(rect).toEqual({ x0: 39, z0: 39, x1: 90, z1: 90 });
    const { all: turned, rect: wider } = white(45);
    expect(turned[64 * SIDE + 64 + 35]).toBe(60 * 64);
    expect(turned[(64 + 20) * SIDE + 64 + 20]).toBe(0);
    expect(wider).toEqual({ x0: 29, z0: 29, x1: 100, z1: 100 });
  });

  it("is the mirror image in a mirrored copy of a picture with one corner", () => {
    // White in its north east quarter.
    const amounts = new Float32Array(256 * 256).map((_, n) =>
      n % 256 >= 128 && n < 128 * 256 ? 1 : 0,
    );
    const ground = level(SIDE);
    const stroke = new Stroke(ground, null, ground.words);
    const places = brushPlaces({ x: 200, z: 500 }, "eastWest", WORLD, WORLD);
    stroke.stamp(places, 200, 60, { amounts, angle: 0 });
    const all = changesOf(stroke, ground);
    const row = (500 / 8 - 12.5) * SIDE;
    expect(all[row + 25 + 12]).toBe(60 * 64);
    expect(all[row + 25 - 12]).toBe(0);
    // The copy has it on its west.
    expect(all[row + (SIDE - 1) - 25 - 12]).toBe(60 * 64);
    expect(all[row + (SIDE - 1) - 25 + 12]).toBe(0);
  });

  const kinds = SYMMETRIES.filter((kind) => kind !== "none");
  it.each(kinds)("is copied exactly by %s, also over the axis", (symmetry) => {
    for (const from of [at, { x: 470.0625, z: 430.5 }, { x: 200, z: 300 }]) {
      const all = stamped(from, 33, symmetry);
      let wrong = 0;
      for (let z = 0; z < SIDE; z++)
        for (let x = 0; x < SIDE; x++)
          for (const copy of mirrored(
            { x: x * 8, z: z * 8 },
            symmetry,
            WORLD,
            WORLD,
          ))
            if (all[(copy.z / 8) * SIDE + copy.x / 8] !== all[z * SIDE + x])
              wrong++;
      expect(wrong).toBe(0);
    }
  });

  it("is never higher over an axis than by itself", () => {
    const all = stamped({ x: 480, z: 500 }, 20, "eastWest", "crater");
    expect(Math.max(...all)).toBeLessThanOrEqual(60 * 64);
  });

  it.each(SHAPES)("of %s ends at the height of Level", (name) => {
    const ground = level(SIDE, -20);
    const stroke = new Stroke(ground, null, ground.words);
    const shape = { amounts: amountsOf(name), angle: 40 };
    for (let n = 0; n < 60; n++) {
      stroke.level([at], 200, 30, 5, shape);
      const highest = Math.max(...stroke.words);
      expect(highest).toBeLessThanOrEqual(Math.ceil((130 / 200) * 65535));
    }
    const after = heightsAfter(ground, stroke);
    expect(Math.max(...after)).toBeCloseTo(30, 1);
  });

  it("smooths only where it is", () => {
    const ground = level(SIDE);
    ground.words[64 * SIDE + 64] = 65535;
    ground.words[64 * SIDE + 100] = 65535;
    const stroke = new Stroke(ground, null, ground.words);
    stroke.smooth([at], 200, 2, { amounts: amountsOf("mesa"), angle: 0 });
    const after = heightsAfter(ground, stroke);
    expect(after[64 * SIDE + 64]).toBeLessThan(60);
    expect(after[64 * SIDE + 100]).toBeCloseTo(100, 1);
  });
});
