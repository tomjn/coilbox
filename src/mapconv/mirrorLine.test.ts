/** A mirror line at any angle (issue #7372), from the copies it makes to Make symmetric. */
import { describe, expect, it } from "vitest";
import fixture from "../../shared/line-places.json";
import type { MirrorKeep, TileInfo } from "./bindings";
import { addBox, moveBox } from "./boxEdits";
import { fillMap } from "./fillMap";
import { PAINT_SQUARE, type PaintSquares, PLANE } from "./groundPaint";
import { addLandform, landformsOf } from "./landformEdits";
import { leftOutCopies } from "./leftOutCopies";
import {
  emptyMapDoc,
  type Landform,
  type MapDoc,
  type MapPatch,
  type MapPoint,
  type PlacedTile,
} from "./mapDoc";
import { deleteSpot, moveSpot, placeSpot } from "./metalEdits";
import type { LineSide } from "./mirrorLine";
import {
  insideKept,
  type KeepHalf,
  type KeepRule,
  keptBy,
  mirrorDoc,
  mirrorStartRows,
  sourceBy,
} from "./mirrorPlaced";
import { mirroredPaint } from "./paintEdits";
import { linkedSides } from "./resizeSides";
import { mirroredChanges, shareOf } from "./sculptedEdits";
import { samplesOf } from "./strokeHeights";
import {
  asSymmetry,
  axisOf,
  copiesTiles,
  effective,
  isAnyAngle,
  type Line,
  lineAngle,
  lineOf,
  mirrored,
  mirroredFeature,
  mirroredMarks,
  type NamedSymmetry,
  type Symmetry,
} from "./symmetry";
import { lineSides, symmetryNote } from "./symmetryText";
import { type TileWorld, tileCopies } from "./tileEdits";
import { sides, UNTURNED, wayOf } from "./tileTurn";

/** The kinds that a line can be too, with the names of its side 0 and its side 1. */
const SAME: [Line, NamedSymmetry, MirrorKeep, MirrorKeep][] = [
  ["line0", "eastWest", "west", "east"],
  ["line45", "otherDiagonal", "northWest", "southEast"],
  ["line90", "northSouth", "north", "south"],
  ["line135", "diagonal", "northEast", "southWest"],
];

const half = (
  symmetry: Line,
  side: LineSide,
  worldWidth = 1024,
  worldHeight = 1024,
): KeepHalf => ({ symmetry, side, worldWidth, worldHeight });

/** Both rules of each of `SAME`. */
const RULES = SAME.flatMap(([line, symmetry, ...names]) =>
  ([0, 1] as const).map((side): [string, KeepHalf, KeepRule] => {
    const keep = names[side];
    return [
      `${line} keeping ${keep}`,
      half(line, side),
      { symmetry, keep, worldWidth: 1024, worldHeight: 1024 },
    ];
  }),
);

const PLACES = [0, 100, 330.5, 512, 700, 1024].flatMap((x) =>
  [0, 200, 512, 693.5, 1024].map((z) => ({ x, z })),
);

const tile = (id: string, sizeX: number, sizeZ: number): TileInfo => ({
  ...{ id, name: id, world: "Demo", sizeX, sizeZ, features: [] },
  ...{ baseHeight: 5, lowest: 0, highest: 40, source: "", licence: "" },
});
const [small, long] = [tile("small", 128, 128), tile("long", 256, 128)];
const world = (symmetry: Symmetry, width = 1024): TileWorld => ({
  ...{ width, height: 1024, symmetry },
  find: (_, id) => ({
    tile: id === "long" ? long : small,
    markPictures: {},
  }),
  sizeOf: (placed) =>
    sides(placed.tile === "long" ? long : small, wayOf(placed)),
});

describe("the name of a line", () => {
  it("has its angle from 0 up to 180", () => {
    expect(asSymmetry("line0")).toBe("line0");
    expect(asSymmetry("line22.5")).toBe("line22.5");
    expect(asSymmetry("line180")).toBe("line0");
    expect(asSymmetry("line-10")).toBe("line170");
    expect(asSymmetry("line405.250")).toBe("line45.25");
    for (const name of [
      "line",
      "line1e2",
      "line.5",
      "line5.",
      "Line5",
      "line 5",
    ])
      expect(asSymmetry(name)).toBe("none");
    expect(lineOf(179.9999999)).toBe("line0");
    expect(lineOf(-0)).toBe("line0");
    expect(lineAngle("line22.5")).toBe(22.5);
    expect(lineAngle("ring5")).toBeNull();
  });

  it("is of a kind that works on any map", () => {
    expect(effective("line30", 2048, 1024)).toBe("line30");
    expect(isAnyAngle("line30") && isAnyAngle("ring3")).toBe(true);
    expect(isAnyAngle("quarterTurn")).toBe(false);
    expect(linkedSides("line30")).toEqual(linkedSides("centre"));
  });

  it("is shown with its angle, and its sides by the nearest direction", () => {
    expect(symmetryNote("line22.5")).toBe("Mirror: at 22.5°");
    for (const [line, , ...names] of SAME)
      expect(lineSides(line)).toEqual(names);
    expect(lineSides("line30")).toEqual(["northWest", "southEast"]);
    expect(lineSides("line170")).toEqual(["east", "west"]);
    // The place furthest that way is on the side of that name.
    expect(keptBy(half("line170", 0))({ x: 1024, z: 512 })).toBe(true);
  });
});

describe("the copies across a line", () => {
  it.each(SAME)("are those of a plain mirror, %s", (line, kind) => {
    const marks = [{ picture: "p", x: 5, z: 7 }];
    for (const { x, z } of PLACES) {
      const thing = { x, z, rot: 30, marks };
      expect(mirrored(thing, line, 1024, 1024)).toEqual(
        mirrored(thing, kind, 1024, 1024),
      );
      expect(mirroredFeature(thing, line, 1024, 1024)).toEqual(
        mirroredFeature(thing, kind, 1024, 1024),
      );
      expect(mirroredMarks(thing, line, 1024, 1024)).toEqual(
        mirroredMarks(thing, kind, 1024, 1024),
      );
    }
  });

  it("have the same distance to the line, and the original as their copy", () => {
    const own = { x: 700, z: 300, rot: 20 };
    const [copy] = mirroredFeature(own, "line30", 2048, 1024);
    const inside = insideKept(half("line30", 1, 2048));
    expect(inside(copy)).toBeCloseTo(-inside(own));
    expect(copy.rot).toBeCloseTo(280);
    const [back] = mirroredFeature(copy, "line30", 2048, 1024);
    expect(back.x).toBeCloseTo(own.x);
    expect(back.z).toBeCloseTo(own.z);
    expect(back.rot).toBeCloseTo(own.rot);
  });

  it("are none for what is on the line, also by a rounding", () => {
    const [[a, b]] = axisOf("line30", 2048, 1024).lines;
    for (const share of [0.1, 0.4, 0.5, 0.77]) {
      const at = { x: a.x + (b.x - a.x) * share, z: a.z + (b.z - a.z) * share };
      expect(mirrored(at, "line30", 2048, 1024)).toEqual([]);
    }
  });

  it("are left out and counted where they are outside the map", () => {
    const rule = {
      ...{ symmetry: "line30" as const, on: true },
      ...{ worldWidth: 2048, worldHeight: 1024 },
    };
    const [corner, middle] = [
      { x: 1900, z: 500 },
      { x: 1100, z: 400 },
    ];
    expect(mirrored(corner, "line30", 2048, 1024)).toEqual([]);
    const { spots } = placeSpot([], corner, 2, rule);
    expect(spots).toHaveLength(1);
    const both = placeSpot(spots, middle, 2, rule).spots;
    expect(both).toHaveLength(3);
    expect(leftOutCopies({ ...emptyMapDoc(), metalSpots: both }, rule)).toBe(1);
  });

  it("move and go with what they are copies of", () => {
    const rule = {
      ...{ symmetry: "line30" as const, on: true },
      ...{ worldWidth: 2048, worldHeight: 1024 },
    };
    const { spots } = placeSpot([], { x: 1100, z: 400 }, 2, rule);
    const to = { x: 1200, z: 336 };
    const moved = moveSpot(spots, 0, to, rule).spots;
    expect(moved.map(({ x, z }) => ({ x, z }))).toEqual([
      to,
      ...mirrored(to, "line30", 2048, 1024),
    ]);
    // From the copy, the first one follows.
    expect(deleteSpot(moved, 1, rule).spots).toEqual([]);
    const box = addBox(
      [],
      [to, { x: 1300, z: 336 }, { x: 1300, z: 450 }],
      rule,
    ).boxes;
    expect(box).toHaveLength(2);
    expect(moveBox(box, 0, { x: 700, z: 0 }, rule).boxes).toHaveLength(1);
  });

  it("are drawn as one line from edge to edge", () => {
    for (const [line, kind] of SAME) {
      const ends = (symmetry: Symmetry) =>
        axisOf(symmetry, 1024, 1024)
          .lines.flat()
          .map(({ x, z }) => `${Math.round(x)} ${Math.round(z)}`)
          .toSorted();
      expect(ends(line)).toEqual(ends(kind));
    }
    const [[north, south]] = axisOf("line30", 2048, 1024).lines;
    expect(north.z).toBeCloseTo(0);
    expect(north.x).toBeCloseTo(1024 + 512 * Math.tan(Math.PI / 6));
    expect(south.z).toBeCloseTo(1024);
    expect(axisOf("line30", 0, 0).lines).toEqual([]);
  });
});

describe("terrain tiles across a line", () => {
  const at = { x: 128, z: 640, way: UNTURNED };

  it.each(SAME)("lie as with a plain mirror, %s", (line, kind) => {
    for (const { sizeX, sizeZ } of [small, long])
      expect(tileCopies(at, { sizeX, sizeZ }, world(line))).toEqual(
        tileCopies(at, { sizeX, sizeZ }, world(kind)),
      );
    const filled = (symmetry: Symmetry, tiles: TileInfo[]) =>
      fillMap(emptyMapDoc(), { set: "demo", tiles }, world(symmetry)).tiles;
    expect(filled(line, [small])).toEqual(filled(kind, [small]));
    expect(filled(line, [long])).toEqual(filled(kind, [long]));
  });

  it("have no copies at another angle", () => {
    expect(copiesTiles("line30") || copiesTiles("ring4")).toBe(false);
    expect(copiesTiles("line135") && copiesTiles("quarterTurn")).toBe(true);
    expect(tileCopies(at, small, world("line30"))).toEqual([]);
  });

  it("have none that is partly outside a map that is not square", () => {
    const on = world("line45", 2048);
    // The copy of the column at x is the row 1024 below it, from the bottom up.
    const copies = (x: number, z: number) =>
      tileCopies({ x, z, way: UNTURNED }, small, on).map(({ x, z }) => [x, z]);
    expect(copies(640, 256)).toEqual([[1152, 768]]);
    expect(copies(384, 256)).toEqual([]);
    const { tiles = [] } = fillMap(
      emptyMapDoc(),
      { set: "demo", tiles: [small] },
      on,
    );
    const places = new Set(tiles.map(({ x, z }) => `${x} ${z}`));
    expect(places.size).toBe(16 * 8);
    expect(tiles).toHaveLength(16 * 8);
  });

  it("are made symmetric as with a plain mirror, or all stay", () => {
    const placed = (id: string, x: number, z: number): PlacedTile => ({
      ...{ id, set: "demo", tile: "small", x, z, height: 5 },
      ...{ sizeX: 128, sizeZ: 128 },
    });
    const before: MapDoc = {
      ...emptyMapDoc(),
      tiles: [
        ...[placed("t1", 0, 256), placed("t2", 768, 640)],
        ...[placed("t3", 448, 448), placed("t4", 256, 896)],
      ],
    };
    for (const [, line, plain] of RULES)
      expect(mirrorDoc(before, line, world(line.symmetry))).toEqual(
        mirrorDoc(before, plain, world(plain.symmetry)),
      );
    const stays = mirrorDoc(before, half("line30", 0), world("line30"));
    expect(stays.tiles).toEqual(before.tiles);
    // At 45 degrees on a wide map, one whose copy would be outside it stays on either side.
    const [west, east] = [placed("t1", 0, 256), placed("t2", 1920, 256)];
    for (const side of [0, 1] as const)
      expect(
        mirrorDoc(
          { ...emptyMapDoc(), tiles: [west, east] },
          half("line45", side, 2048),
          world("line45", 2048),
        ).tiles,
      ).toEqual([west, east]);
  });
});

// `mirror.rs` reads the same file.
describe("the places across a line", () => {
  const CASES = fixture.map((one) => ({
    ...one,
    rule: half(lineOf(one.line), one.side === 1 ? 1 : 0, one.width, one.height),
  }));

  it("come from the kept side, or from nowhere", () => {
    for (const { rule, place, source } of CASES) {
      const found = sourceBy(rule)(place);
      const hint = JSON.stringify({ rule, place });
      expect(found === null, hint).toBe(source === null);
      if (!found || !source) continue;
      expect(found.x, hint).toBeCloseTo(source.x, 6);
      expect(found.z, hint).toBeCloseTo(source.z, 6);
      if (source.x === place.x && source.z === place.z)
        expect(keptBy(rule)(place), hint).toBe(true);
    }
  });

  it("have a share of a blended join by how far they are from the line", () => {
    const blended = CASES.filter(({ blend }) => blend !== undefined);
    expect(blended.length).toBeGreaterThan(100);
    for (const { rule, place, blend = 0, weight = Number.NaN } of blended)
      expect(
        shareOf(insideKept(rule)(place), blend),
        JSON.stringify({ rule, place }),
      ).toBeCloseTo(weight, 8);
  });
});

describe("Make symmetric across a line", () => {
  const ramp = (id: string, { x, z }: MapPoint): Landform => ({
    ...{ id, kind: "ramp", width: 100, side: 50, runIn: 20, runOut: 20 },
    from: { x: x - 20, z, height: 5 },
    to: { x: x + 20, z: z + 30, height: 80 },
  });
  const path = (id: string, { x, z }: MapPoint): Landform =>
    ({
      ...{ id, kind: "path", mode: "carve", width: 100, side: 50 },
      ...{ amount: 1, height: 40 },
      rough: { strength: 30, size: 60, seed: 5 },
      points: [
        { x, z, height: 5 },
        { x: x + 60, z: z + 20, height: 20 },
        { x: x + 90, z: z - 40, height: 30 },
      ],
    }) as unknown as Landform;
  const patch = (id: string, { x, z }: MapPoint): MapPatch => ({
    ...{ id, name: id, picture: "a.png", x, z, sizeX: 60, sizeZ: 40 },
    ...{ angle: 5, blend: 0, low: 0, high: 10 },
  });
  const corners = (x: number, z: number) => [
    { x, z },
    { x: x + 100, z },
    { x: x + 100, z: z + 60 },
  ];
  const box = (nameLong: string, x: number, z: number) => ({
    ...{ nameLong, nameShort: nameLong },
    startPoints: [{ x: x + 80, z: z + 20 }],
    boxes: [corners(x, z)],
  });
  const full = (): MapDoc => ({
    ...emptyMapDoc(),
    metalSpots: PLACES.map((at) => ({ ...at, metal: 2 })),
    features: PLACES.map((at, n) => ({ name: "tree", ...at, rot: n * 11 })),
    startBoxes: [box("One", 100, 200), box("Two", 700, 800)],
    patches: PLACES.map((at, n) => patch(`p${n}`, at)),
    landforms: [
      ramp("a", { x: 200, z: 300 }),
      ramp("b", { x: 800, z: 700 }),
      path("c", { x: 150, z: 600 }),
    ],
  });
  /** Without the ids that are made for the copies. */
  const plain = (doc: MapDoc) => ({
    ...doc,
    patches: doc.patches?.map(({ id: _, ...rest }) => rest),
    landforms: doc.landforms?.map(({ id: _, ...rest }) => rest),
  });

  it.each(RULES)("puts all as a plain mirror does, %s", (_, line, named) => {
    expect(plain(mirrorDoc(full(), line, world("none")))).toEqual(
      plain(mirrorDoc(full(), named, world("none"))),
    );
    const rows = PLACES.slice(1, 9).map(({ x, z }) => ({
      ...{ x: String(Math.round(x)), z: String(Math.round(z)) },
    }));
    expect(mirrorStartRows(rows, line)).toEqual(mirrorStartRows(rows, named));
  });

  it("changes nothing the second time, on a wide map at 30 degrees", () => {
    const at30 = (side: LineSide) => half("line30", side, 2048);
    for (const side of [0, 1] as const) {
      const made = mirrorDoc(full(), at30(side), world("none"));
      expect(plain(mirrorDoc(made, at30(side), world("none")))).toEqual(
        plain(made),
      );
      // Ground whose source is outside the map keeps what stands on it.
      const isKept = keptBy(at30(side));
      const sourceOf = sourceBy(at30(side));
      const alone = PLACES.filter((p) => !isKept(p) && !sourceOf(p));
      for (const { x, z } of alone)
        expect(made.metalSpots.some((s) => s.x === x && s.z === z)).toBe(true);
    }
  });

  it("keeps what is on the line but for a rounding, on either side", () => {
    const [[a, b]] = axisOf("line30", 2048, 1024).lines;
    const spots = [0.1, 0.23, 0.37, 0.61, 0.88].map((share) => ({
      x: Math.round(a.x + (b.x - a.x) * share),
      z: Math.round(a.z + (b.z - a.z) * share),
      metal: 2,
    }));
    const rows = spots.map(({ x, z }) => ({
      ...{ x: String(x), z: String(z) },
    }));
    for (const side of [0, 1] as const) {
      const rule = half("line30", side, 2048);
      const doc = { ...emptyMapDoc(), metalSpots: spots };
      expect(mirrorDoc(doc, rule, world("none")).metalSpots).toEqual(spots);
      expect(mirrorStartRows(rows, rule)).toEqual(rows);
    }
  });

  it("mirrors patches, ramps and paths with how they lie", () => {
    const at = { x: 1200, z: 300 };
    const made = mirrorDoc(
      {
        ...emptyMapDoc(),
        patches: [patch("p", at)],
        landforms: [ramp("r", at), path("w", at)],
      },
      half("line30", 1, 2048),
      world("none"),
    );
    expect(made.patches).toHaveLength(2);
    expect(made.patches?.[1]).toMatchObject({ mirror: true });
    expect(made.patches?.[1].angle).toBeCloseTo(55);
    const list = landformsOf(made);
    expect(list.map(({ flip }) => flip)).toEqual([
      ...[undefined, true, undefined, true],
    ]);
    // The tools make the same copy.
    const tool = addLandform(emptyMapDoc(), path("w", at), {
      ...{ width: 2048, height: 1024, symmetry: "line30" },
    });
    const [, copy] = landformsOf(tool);
    if (copy.kind !== "path" || list[3].kind !== "path") throw new Error();
    expect(copy.points).toEqual(list[3].points);
  });
});

describe("the ground made symmetric across a line", () => {
  const MAP = samplesOf({ width: 1024, height: 1024 });
  const uneven = Int32Array.from(
    { length: MAP.width * MAP.height },
    (_, n) => ((n * 7919) % 6007) - 3000,
  );
  const PAINT: PaintSquares = new Map(
    ["0,0", "1,0", "0,1", "1,1"].map((key, n) => [
      key,
      Uint8Array.from({ length: 2 * PLANE }, (_, at) => (at * (n + 3)) % 251),
    ]),
  );

  it.each(RULES)("is that of a plain mirror, %s", (_, line, named) => {
    for (const blend of [0, 100])
      expect(mirroredChanges(uneven, MAP, line, blend)).toEqual(
        mirroredChanges(uneven, MAP, named, blend),
      );
    expect(mirroredPaint(PAINT, line)).toEqual(mirroredPaint(PAINT, named));
  });

  it("has one colour where there is a source, at 30 degrees on a wide map", () => {
    const wide = samplesOf({ width: 2048, height: 1024 });
    for (const side of [0, 1] as const) {
      const rule = half("line30", side, 2048);
      const [isKept, sourceOf] = [keptBy(rule), sourceBy(rule)];
      const place = (n: number) => ({
        x: (n % wide.width) * 8,
        z: Math.floor(n / wide.width) * 8,
      });
      const before = Int32Array.from(
        { length: wide.width * wide.height },
        (_, n) => (isKept(place(n)) ? 700 : -300),
      );
      const wanted = before.map((_, n) => (sourceOf(place(n)) ? 700 : -300));
      expect(mirroredChanges(before, wide, rule)).toEqual(wanted);
      expect(wanted).toContain(-300);
      const middle = (key: string, at: number) => {
        const [column, row] = key.split(",").map(Number);
        return {
          x: (column * PAINT_SQUARE + (at % PAINT_SQUARE) + 0.5) * 4,
          z: (row * PAINT_SQUARE + Math.floor(at / PAINT_SQUARE) + 0.5) * 4,
        };
      };
      const painted = (amount: (p: MapPoint) => number): PaintSquares =>
        new Map(
          [0, 1, 2, 3].flatMap((x) =>
            [0, 1].map((z): [string, Uint8Array] => [
              `${x},${z}`,
              Uint8Array.from({ length: PLANE }, (_, at) =>
                amount(middle(`${x},${z}`, at)),
              ),
            ]),
          ),
        );
      expect(
        mirroredPaint(
          painted((p) => (isKept(p) ? 200 : 90)),
          rule,
        ),
      ).toEqual(painted((p) => (sourceOf(p) ? 200 : 90)));
    }
  });

  it("is the weighted mean of both sides with a blend, at 30 degrees", () => {
    const { width, height } = MAP;
    const rule = half("line30", 1);
    const inside = insideKept(rule);
    // Between four samples of a slope, the ground is the slope itself.
    const slope = ({ x, z }: MapPoint) => 10 * x - 3 * z;
    const all = Array.from({ length: width * height }, (_, n) => ({
      ...{ x: (n % width) * 8, z: Math.floor(n / width) * 8 },
    }));
    const after = mirroredChanges(
      Int32Array.from(all, slope),
      ...([MAP, rule, 100] as const),
    );
    let blended = 0;
    for (const [n, p] of all.entries()) {
      const both = [p, ...mirrored(p, "line30", 1024, 1024)];
      if (both.length < 2) continue;
      const shares = both.map((one) => shareOf(inside(one), 100));
      if (shares.every((share) => share > 0)) blended++;
      const sum = both.reduce((sum, one, k) => sum + shares[k] * slope(one), 0);
      const wanted = sum / (shares[0] + shares[1]);
      // Half of one from rounding.
      expect(Math.abs(after[n] - wanted)).toBeLessThan(0.501);
    }
    expect(blended).toBeGreaterThan(1000);
  });
});
