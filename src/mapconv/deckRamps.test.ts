import { describe, expect, test } from "vitest";
import type { DeckCells } from "./deckOutlines";
import { type DeckRamp, edgeOf } from "./deckRamps";
import { type DecksJob, decks } from "./decks";
import { NO_PAINT } from "./groundPaint";
import { layLandforms, rampAngle } from "./landforms";
import type { MapPoint, Ramp } from "./mapDoc";
import {
  areas,
  type Heights,
  heightsOf,
  maxSlopeValue,
  slopeMap,
} from "./playability";
import { layChanges, STEP } from "./strokeHeights";

const LOW = -300;
const HIGH = 700;
const SIDE = 257;
const SPAN = (SIDE - 1) * STEP;
/** The steepest that a class with a `maxSlope` of 15 climbs, in the engine's degrees. */
const LIMIT = maxSlopeValue(15);

const mapOf = (heightAt: (x: number, z: number) => number) => {
  const words = new Uint16Array(SIDE * SIDE);
  for (let at = 0; at < words.length; at++) {
    const own = heightAt((at % SIDE) * STEP, Math.floor(at / SIDE) * STEP);
    words[at] = Math.round(((own - LOW) / (HIGH - LOW)) * 65535);
  }
  return heightsOf({ words, width: SIDE, height: SIDE }, LOW, HIGH);
};
const hill = (x: number, z: number, radius: number, high: number) => {
  return (atX: number, atZ: number) => {
    const away = ((atX - x) ** 2 + (atZ - z) ** 2) / radius ** 2;
    return away < 1 ? high * (1 - away) ** 2 : 0;
  };
};
const jobOf = (heights: Heights, more: Partial<DecksJob> = {}): DecksJob => ({
  ...{ heights, tiles: null, symmetry: "none", places: [], landforms: [] },
  ...{ step: 116, angle: 57, addRamps: true, climb: 22 },
  materials: {
    ...{ cover: "metal", rulesOff: new Map(), floorIsPainted: false },
    ...{ patches: [], landforms: NO_PAINT, paint: NO_PAINT },
  },
  ...more,
});
const asLandform = (ramp: DeckRamp, n: number): Ramp => ({
  ...{ id: `${n}`, kind: "ramp", ...ramp, side: 0, runIn: 0, runOut: 0 },
});
/** The ground with the decks and the ramps. */
function built(map: Heights, more: Partial<DecksJob> = {}) {
  const result = decks(jobOf(map, more));
  const words = layChanges(map.words, result.moves, LOW, HIGH);
  const bare = heightsOf({ ...map, words }, LOW, HIGH);
  const landforms = result.ramps.map(asLandform);
  const own = words.slice();
  layLandforms(own, bare, { low: LOW, high: HIGH }, landforms);
  const ground = heightsOf({ ...map, words: own }, LOW, HIGH);
  return { ...result, bare, landforms, ground };
}
/** Whether a unit can drive from one place to another. */
function drives(ground: Heights, from: MapPoint, to: MapPoint) {
  const { slope, cellsX, cellsZ } = slopeMap(ground);
  const free = Uint8Array.from(slope, (own) => (own <= LIMIT ? 1 : 0));
  const { labels } = areas(free, cellsX, cellsZ);
  const at = ({ x, z }: MapPoint) =>
    labels[Math.floor(z / 16) * cellsX + Math.floor(x / 16)];
  return at(from) >= 0 && at(from) === at(to);
}

/** One wide hill of three steps. */
const HILL = mapOf((x, z) => 60 + hill(1024, 1024, 900, 420)(x, z));
const TOP = { x: 1024, z: 1024 };
const FOOT = { x: 100, z: 100 };

describe("ramps between decks", () => {
  test("a unit drives up to the highest deck, and not without them", () => {
    const { bare, ground, cutOff, ramps } = built(HILL);
    expect(ramps.length).toBeGreaterThan(0);
    expect(cutOff).toBe(0);
    expect(drives(bare, FOOT, TOP)).toBe(false);
    expect(drives(ground, FOOT, TOP)).toBe(true);
    const without = decks(jobOf(HILL, { addRamps: false }));
    expect(without.ramps).toEqual([]);
    expect(without.cutOff).toBeGreaterThan(0);
  });

  test("they are wide, straight up a wall and no steeper than asked", () => {
    for (const climb of [22, 14]) {
      const { ramps, cutOff } = built(HILL, { climb });
      expect(cutOff).toBe(0);
      for (const ramp of ramps) {
        expect(ramp.width).toBeGreaterThanOrEqual(160);
        expect(rampAngle(ramp)).toBeLessThanOrEqual(climb);
        expect(rampAngle(ramp)).toBeGreaterThan(climb - 2);
        const { from, to } = ramp;
        const [far, side] = [Math.abs(to.x - from.x), Math.abs(to.z - from.z)];
        expect(Math.min(far, side, Math.abs(far - side))).toBeLessThan(0.01);
      }
    }
  });

  test("a start and a metal spot stay free of them", () => {
    const { ramps } = built(HILL);
    const [{ from, to }] = ramps;
    const place = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
    const next = built(HILL, { places: [place] });
    expect(next.cutOff).toBe(0);
    for (const one of next.ramps) {
      const [dx, dz] = [one.to.x - one.from.x, one.to.z - one.from.z];
      const share =
        ((place.x - one.from.x) * dx + (place.z - one.from.z) * dz) /
        (dx ** 2 + dz ** 2);
      const near = Math.min(1, Math.max(0, share));
      const away = Math.hypot(
        place.x - one.from.x - near * dx,
        place.z - one.from.z - near * dz,
      );
      expect(away).toBeGreaterThan(one.width / 2 + 48);
    }
  });

  test("the side of a ramp stays off a start too", () => {
    const [{ from, to, width }] = built(HILL).ramps;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
    let some = 0;
    // Beside it, from close to its foot to its top.
    for (const share of [0.3, 0.5, 0.7])
      for (const a of [-width / 2 - 112, width / 2 + 112]) {
        const x = Math.round(from.x + ux * length * share - uz * a);
        const z = Math.round(from.z + uz * length * share + ux * a);
        const { bare, ground, ramps } = built(HILL, { places: [{ x, z }] });
        some += ramps.length;
        for (let dz = -48; dz <= 48; dz += STEP)
          for (let dx = -48; dx <= 48; dx += STEP) {
            const at =
              Math.round((z + dz) / STEP) * SIDE + Math.round((x + dx) / STEP);
            if (ground.words[at] !== bare.words[at])
              throw new Error(`a ramp lies on the start at ${x}, ${z}`);
          }
      }
    expect(some).toBeGreaterThan(0);
  });

  test("the copies of each fit too", () => {
    const map = mapOf((x, z) => {
      const own = hill(500, 1000, 480, 330);
      return 60 + own(x, z) + own(SPAN - x, z);
    });
    const { ramps, bare, cutOff } = built(map, { symmetry: "eastWest" });
    expect(cutOff).toBe(0);
    expect(ramps.length).toBeGreaterThan(0);
    const turn = <T extends MapPoint>(end: T) => ({ ...end, x: SPAN - end.x });
    const all = ramps.flatMap((ramp) => [
      ramp,
      { ...ramp, from: turn(ramp.from), to: turn(ramp.to) },
    ]);
    const words = bare.words.slice();
    const range = { low: LOW, high: HIGH };
    layLandforms(words, bare, range, all.map(asLandform));
    const ground = heightsOf({ ...bare, words }, LOW, HIGH);
    expect(drives(ground, FOOT, { x: 500, z: 1000 })).toBe(true);
    expect(drives(ground, FOOT, { x: SPAN - 500, z: 1000 })).toBe(true);
  });

  test("the sides are as steep as the walls, and the way up is as wide as it says", () => {
    const { ramps, ground, bare } = built(HILL);
    const heightIn = ({ words }: Heights, x: number, z: number) =>
      LOW +
      (words[Math.round(z / STEP) * SIDE + Math.round(x / STEP)] / 65535) *
        (HIGH - LOW);
    const wall = 116 / Math.round(116 / Math.tan((57 * Math.PI) / 180) / STEP);
    for (const { from, to, width } of ramps) {
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
      const [x, z] = [(from.x + to.x) / 2, (from.z + to.z) / 2];
      const across = (a: number, map = ground) =>
        heightIn(map, x - uz * a, z + ux * a);
      const middle = (from.height + to.height) / 2;
      expect(across(width / 2)).toBeCloseTo(middle, 1);
      expect(across(-width / 2)).toBeCloseTo(middle, 1);
      for (const way of [-1, 1])
        for (let n = 1; n <= 3; n++) {
          const a = way * (width / 2 + n * STEP);
          // It ends on the ground, which can be higher where a ramp is cut in.
          const own = Math.min(
            middle + n * wall,
            Math.max(middle - n * wall, across(a, bare)),
          );
          expect(across(a)).toBeCloseTo(own, 1);
        }
    }
  });

  test("they keep off corners and off ground that is not metal", () => {
    for (const { from, to, width } of built(HILL).ramps) {
      const { bare } = built(HILL, { addRamps: false });
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
      // Just inside the top and just past the foot the ground is flat for 64 more on each side.
      for (const [end, by] of [
        [to, 64],
        [from, -64],
      ] as const)
        for (const a of [-width / 2 - 64, 0, width / 2 + 64]) {
          const x = Math.round((end.x + ux * by - uz * a) / STEP);
          const z = Math.round((end.z + uz * by + ux * a) / STEP);
          const own = LOW + (bare.words[z * SIDE + x] / 65535) * (HIGH - LOW);
          expect(own).toBeCloseTo(end.height, 1);
        }
    }
  });

  test("ground that is not metal stays, also under their sides", () => {
    const map = mapOf((x, z) => 60 + hill(700, 1024, 560, 330)(x, z));
    let some = 0;
    for (let from = 1000; from <= 1500; from += 64) {
      const squares = new Map<string, Uint8Array>();
      for (let row = 0; row < 4; row++)
        for (let column = 0; column < 4; column++)
          squares.set(
            `${column},${row}`,
            new Uint8Array(128 * 128).map((_, n) =>
              (column * 128 + (n % 128)) * 4 > from ? 255 : 0,
            ),
          );
      const paint = { order: ["soil"], squares };
      const materials = { ...jobOf(map).materials, paint };
      const { ground, ramps } = built(map, { materials });
      some += ramps.length;
      const moved = ground.words.findIndex(
        (word, at) =>
          (at % SIDE) * STEP > from + STEP && word !== map.words[at],
      );
      expect(moved).toBe(-1);
    }
    expect(some).toBeGreaterThan(0);
  });

  test("doing it again adds none", () => {
    const { bare, landforms } = built(HILL);
    const again = decks(jobOf(bare, { landforms }));
    expect(again.ramps).toEqual([]);
    expect(again).toMatchObject({ cutOff: 0, rampsOff: 0 });
  });

  test("a wall that is slanted all round gets one too", () => {
    // A hill that is a diamond.
    const map = mapOf((x, z) => {
      const away = Math.abs(x - 1024) + Math.abs(z - 1024);
      return away < 760 ? 176 : 60;
    });
    const { cutOff, ground } = built(map);
    expect(cutOff).toBe(0);
    expect(drives(ground, FOOT, TOP)).toBe(true);
  });

  test("a deck with no room for a ramp is counted", () => {
    // Water runs round it, too narrow for the foot of a ramp.
    const map = mapOf((x, z) => {
      const away = Math.max(Math.abs(x - 1024), Math.abs(z - 1024));
      return away < 320 ? 640 : away < 832 ? -120 : 60;
    });
    const { ramps, cutOff } = built(map);
    expect(ramps).toEqual([]);
    expect(cutOff).toBe(1);
  });

  describe("the line round a deck that tanks cannot reach", () => {
    /** The corners of the box round a line. */
    const boxOf = (line: readonly MapPoint[]) => {
      const xs = line.map(({ x }) => x);
      const zs = line.map(({ z }) => z);
      return [xs, zs].flatMap((all) => [Math.min(...all), Math.max(...all)]);
    };
    /** Whether each end of a piece is the end of one other. */
    const isClosed = (line: readonly MapPoint[]) => {
      const counts = new Map<string, number>();
      for (const { x, z } of line)
        counts.set(`${x},${z}`, (counts.get(`${x},${z}`) ?? 0) + 1);
      return [...counts.values()].every((count) => count % 2 === 0);
    };
    /** The line across a cell, from corner to corner. */
    const SLANT = 128 * Math.SQRT2;
    const lengthOf = (line: readonly MapPoint[]) => {
      let length = 0;
      for (let n = 0; n < line.length; n += 2)
        length += Math.hypot(
          line[n + 1].x - line[n].x,
          line[n + 1].z - line[n].z,
        );
      return length;
    };
    /** A small high deck in a moat, with a wide low one beside it. */
    const moat = (x: number, z: number) => {
      const away = Math.max(Math.abs(x - 512), Math.abs(z - 1024));
      return away < 320 ? 640 : away < 704 ? -120 : 60;
    };

    test("is there for that deck alone, closed and on its edge", () => {
      const { cutOff, cutOffEdges } = built(mapOf(moat));
      expect(cutOff).toBe(1);
      expect(cutOffEdges).toHaveLength(1);
      const [line] = cutOffEdges;
      expect(isClosed(line)).toBe(true);
      // Four cells wide, with each corner cut.
      expect(lengthOf(line)).toBeCloseTo(4 * SLANT + 8 * 128, 6);
      const [west, east, north, south] = boxOf(line);
      expect(Math.abs((west + east) / 2 - 512)).toBeLessThanOrEqual(64);
      expect(Math.abs((north + south) / 2 - 1024)).toBeLessThanOrEqual(64);
      expect(east - west).toBeLessThanOrEqual(768);
    });

    /** The cells of a map from a picture. A number is a level, and a triangle is the half of a
     *  cell that is on level 1. */
    const cellsFrom = (...rows: string[]): DeckCells => {
      const all = rows.flatMap((row) => [...row]);
      const halves = ["◤", "◥", "◢", "◣"];
      const corner = Int8Array.from(all, (one) => halves.indexOf(one));
      const of = (half: number) =>
        Int32Array.from(all, (one, n) => (corner[n] < 0 ? Number(one) : half));
      return {
        ...{ across: rows[0].length, down: rows.length, corner },
        ...{ high: of(1), low: of(0) },
      };
    };

    test("goes along held ground of the same height", () => {
      // The cell in the middle is the deck, and the one east of it is soil.
      const line = edgeOf([4], cellsFrom("000", "011", "000"));
      expect(isClosed(line)).toBe(true);
      expect(lengthOf(line)).toBe(4 * 128);
      expect(boxOf(line)).toEqual([128, 256, 128, 256]);
    });

    test("goes round the half cells at the edge of the map and beside held ground", () => {
      const atEdge = edgeOf([2, 3], cellsFrom("◢◣", "11"));
      expect(isClosed(atEdge)).toBe(true);
      // Two slants, the sides at the edge of the map and the foot.
      expect(lengthOf(atEdge)).toBeCloseTo(2 * SLANT + 4 * 128, 6);
      expect(boxOf(atEdge)).toEqual([0, 256, 0, 256]);
      // The deck is the cell in the middle, and the one in the north east is soil.
      const held = edgeOf([4], cellsFrom("0◢1", "010", "000"));
      expect(isClosed(held)).toBe(true);
      expect(lengthOf(held)).toBeCloseTo(SLANT + 4 * 128, 6);
      expect(boxOf(held)).toEqual([128, 256, 0, 256]);
    });

    /** The pieces of a line by their two ends, whichever comes first. */
    const piecesOf = (line: readonly MapPoint[]) => {
      const pieces: string[] = [];
      for (let n = 0; n < line.length; n += 2)
        pieces.push(
          [line[n], line[n + 1]]
            .map(({ x, z }) => `${x},${z}`)
            .sort()
            .join(" "),
        );
      return pieces.sort();
    };

    test("lies on that of a deck that stands on it", () => {
      const rows = ["000000", "0◢11◣0", "011110", "011110", "0◥11◤0", "000000"];
      const cells = cellsFrom(...rows);
      const on = (level: string) =>
        [...rows.join("")].flatMap((one, n) => (one === level ? [n] : []));
      const [upper, lower] = [on("1"), on("0")].map((deck) =>
        edgeOf(deck, cells),
      );
      expect(isClosed(upper)).toBe(true);
      expect(lengthOf(upper)).toBeCloseTo(4 * SLANT + 8 * 128, 6);
      expect(isClosed(lower)).toBe(true);
      // The edge of the map, and the line of the upper one.
      expect(lengthOf(lower)).toBeCloseTo(24 * 128 + lengthOf(upper), 6);
      expect(piecesOf(lower)).toEqual(expect.arrayContaining(piecesOf(upper)));
    });

    test("lies on that of the deck above on a hill of two", () => {
      const map = mapOf((x, z) => {
        const away = Math.hypot(x - 1024, z - 1024);
        return away < 384 ? 292 : away < 832 ? 176 : 60;
      });
      const { cutOffEdges } = built(map, { addRamps: false });
      const lines = cutOffEdges.toSorted((a, b) => boxOf(a)[0] - boxOf(b)[0]);
      expect(lines).toHaveLength(2);
      const [lower, upper] = lines;
      for (const line of lines) expect(isClosed(line)).toBe(true);
      // Its corners are cut.
      expect(lengthOf(upper) % 128).toBeGreaterThan(0);
      expect(piecesOf(lower)).toEqual(expect.arrayContaining(piecesOf(upper)));
    });

    test("is there with Add ramps off too, and gone where a ramp goes up", () => {
      const without = built(HILL, { addRamps: false });
      expect(without.cutOffEdges).toHaveLength(without.cutOff);
      expect(without.cutOff).toBeGreaterThan(0);
      for (const line of without.cutOffEdges) {
        expect(isClosed(line)).toBe(true);
        expect(lengthOf(line)).toBeGreaterThan(8 * 128);
      }
      expect(built(HILL).cutOffEdges).toEqual([]);
    });

    test("is there again on ground that is decks already", () => {
      const once = built(mapOf(moat));
      const again = decks(jobOf(once.bare));
      expect(again.cutOff).toBe(1);
      expect(again.moves.every((move) => move === 0)).toBe(true);
      expect(again.cutOffEdges).toEqual(once.cutOffEdges);
    });

    test("is on every side of a symmetry", () => {
      const map = mapOf((x, z) => moat(Math.min(x, SPAN - x), z));
      const { cutOffEdges } = built(map, { symmetry: "eastWest" });
      // The two high decks, and the strip of land that the water parts from the other.
      expect(cutOffEdges).toHaveLength(3);
      const boxes = cutOffEdges.map((line) => boxOf(line).join());
      for (const [west, east, north, south] of cutOffEdges.map(boxOf))
        expect(boxes).toContain(
          [SPAN - east, SPAN - west, north, south].join(),
        );
    });

    test("is round neither side where water parts them", () => {
      const map = mapOf((x) => (Math.abs(x - SPAN / 2) < 320 ? -120 : 60));
      expect(built(map, { symmetry: "eastWest" }).cutOffEdges).toEqual([]);
      expect(built(map).cutOffEdges).toHaveLength(1);
    });
  });
});
