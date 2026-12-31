import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  blockName,
  blockSizes,
  DOOR_STATE_NAMES,
  DOOR_WIDTHS,
  doorPieces,
  featureName,
  INDOOR_PIECES,
  indoorPiece,
  ownFootprint,
  type PlacedFeature,
  placedPiece,
  slantedName,
} from "./indoorPieces";
import type { LegoPackManifest } from "./pack";

const library = JSON.parse(
  readFileSync(
    `${process.cwd()}/src-tauri/legoparts/packs/indoor/pack.json`,
    "utf8",
  ),
) as LegoPackManifest;
const parts = new Map(library.parts.map((part) => [part.id, part]));

it("says how much of a floor each piece without blocks covers, as its parts do", () => {
  const onFloors = INDOOR_PIECES.filter(
    ({ name, category, blocks }) =>
      ["Prop", "Floor", "Roof", "Metal"].includes(category) &&
      !blocks &&
      // One fills a hole in the floor. The others lie round a metal spot, which has a place of its own.
      name !== "core" &&
      !name.startsWith("metal-socket-"),
  );
  expect(onFloors.length).toBeGreaterThan(25);
  for (const { name, covers, parts: own } of onFloors) {
    // How far the piece goes from its origin, on the side where it goes furthest.
    const far = [0, 2].map((axis) =>
      Math.max(
        ...own.flatMap(({ part, at, turn }) => {
          const { min, max } = parts.get(part)?.bbox ?? { min: at, max: at };
          const isAcross = Math.round((turn?.[1] ?? 0) / 90) % 2 !== 0;
          const from = isAcross ? 2 - axis : axis;
          const reach = Math.max(-min[from], max[from]);
          return [at[axis] + reach, reach - at[axis]];
        }),
      ),
    );
    for (const [n, half] of far.entries()) {
      const over = (covers?.[n] ?? 0) - 2 * half;
      expect([name, n, Math.abs(over) <= 2]).toEqual([name, n, true]);
    }
  }
});

/** The squares of 8 elmos that the engine blocks,
 as "x,z" of their first corner: `GetMapPosStatic`
 *  in `SolidObject.cpp`, and the facing that `GetFacingFromHeading` gives. */
function blocked({ x, z, rot }: PlacedFeature, size: readonly number[]) {
  const [across, deep] = Math.round(rot / 90) % 2 ? [size[1], size[0]] : size;
  const [left, top] = [
    Math.trunc(Math.trunc(x) / 8) - across,
    Math.trunc(Math.trunc(z) / 8) - deep,
  ];
  const squares = new Set<string>();
  for (let i = 0; i < across * 2; i++)
    for (let j = 0; j < deep * 2; j++)
      squares.add(`${(left + i) * 8},${(top + j) * 8}`);
  return squares;
}

const sizes = new Map(blockSizes().map((size) => [blockName(size), size]));
function squaresOf(features: PlacedFeature[]) {
  const all = new Set<string>();
  for (const feature of features) {
    const piece = INDOOR_PIECES.find(
      ({ name }) => featureName(name) === feature.name,
    );
    const size = sizes.get(feature.name) ?? (piece && ownFootprint(piece));
    if (size) for (const square of blocked(feature, size)) all.add(square);
  }
  return [...all].sort();
}

/** The squares of a rectangle on the map. */
function rectangle(x0: number, z0: number, x1: number, z1: number) {
  const all: string[] = [];
  for (let x = x0; x < x1; x += 8)
    for (let z = z0; z < z1; z += 8) all.push(`${x},${z}`);
  return all.sort();
}

describe("the description of the indoor pieces", () => {
  it("has every piece of the mockup, and those that close a gap which it leaves", () => {
    expect(INDOOR_PIECES).toHaveLength(186);
    expect(indoorPiece("door-filler").parts).toHaveLength(1);
    expect(() => indoorPiece("nothing")).toThrow("nothing");
  });

  it("names parts that the library has", () => {
    for (const piece of INDOOR_PIECES) {
      expect(piece.parts.length, piece.name).toBeGreaterThan(0);
      for (const { part } of piece.parts)
        expect(parts.has(part), `${piece.name} ${part}`).toBe(true);
    }
  });

  it("gives names that games take", () => {
    const names = [
      ...INDOOR_PIECES.map(({ name }) => featureName(name)),
      ...INDOOR_PIECES.filter((piece) => piece.blocksSlanted).map(({ name }) =>
        slantedName(name),
      ),
      ...sizes.keys(),
    ];
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^cbi_[a-z0-9]+(_[a-z0-9]+)*$/);
      expect(name.length, name).toBeLessThanOrEqual(31);
      expect(name).not.toMatch(/_x|_dead|_heap/);
    }
    const labels = INDOOR_PIECES.map(({ label }) => label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("has the middle of each rectangle on the engine's grid", () => {
    for (const { name, blocks = [], blocksSlanted = [] } of INDOOR_PIECES)
      for (const at of [...blocks.map((block) => block.at), ...blocksSlanted])
        for (const v of at) expect(Math.abs(v % 8), name).toBe(0);
  });

  it("leaves the clear width of a door between its posts", () => {
    const doors = INDOOR_PIECES.filter(({ name }) => name.endsWith("-frame"));
    expect(doors).toHaveLength(DOOR_WIDTHS.length);
    for (const { name, blocks = [] } of doors) {
      const clear = Number(name.split("-")[1]);
      const [left, right] = blocks;
      expect(left.at[0] + left.size[0] * 8, name).toBe(-clear / 2);
      expect(right.at[0] - right.size[0] * 8, name).toBe(clear / 2);
    }
  });

  it("has every part of a door with one origin, on the floor in front of raised ground", () => {
    for (const width of DOOR_WIDTHS)
      for (const state of DOOR_STATE_NAMES)
        for (const name of doorPieces(width, state)) {
          const { along, forward, open, blocks } = indoorPiece(name);
          expect([along, forward, open], name).toEqual([undefined, 32, true]);
          // What comes and goes blocks nothing. The ground does.
          if (!name.endsWith("-frame")) expect(blocks, name).toBeUndefined();
        }
  });

  it("blocks nothing that units walk over, and no wall, deck edge, hull or roof", () => {
    for (const { name, label, walk, category, blocks } of INDOOR_PIECES) {
      if (walk || ["Wall", "Deck edge", "Hull", "Roof"].includes(category))
        expect(blocks, name).toBeUndefined();
      // Units walk between the parts of a set piece.
      if (category === "Floor" && !walk) expect(label).toMatch(/^Set piece, /);
    }
    for (const kind of ["poor", "normal", "rich", "vent"])
      expect(indoorPiece(`metal-socket-${kind}`).walk).toBe(true);
  });

  it("blocks squares alone round a metal spot, where a clamp stands at any angle", () => {
    for (const { name, category, blocks = [] } of INDOOR_PIECES)
      if (category === "Metal")
        for (const { size } of blocks) expect(size[0], name).toBe(size[1]);
  });

  it("has nothing on a floor that is higher than 1", () => {
    const floors = INDOOR_PIECES.filter(({ walk }) => walk);
    expect(floors.length).toBeGreaterThan(14);
    for (const { name, parts: own } of floors)
      for (const { part, at, turn } of own) {
        expect(turn, name).toBeUndefined();
        const half = parts.get(part)?.bbox.max[1] ?? Number.NaN;
        expect(at[1] + half, name).toBeLessThanOrEqual(1);
      }
  });
});

describe("a placed piece", () => {
  const AT = { x: 640, z: 1280 };

  it.each([
    [0, { x: 672, z: 1288 }],
    [90, { x: 648, z: 1248 }],
    [180, { x: 608, z: 1272 }],
    [270, { x: 632, z: 1312 }],
    [45, { x: 668.28, z: 1263.03 }],
    [-45, { x: 656.97, z: 1308.28 }],
  ])(
    "has the feature of a wall in front of the middle of its line at %i degrees",
    (rot, stands) => {
      expect(placedPiece("wall-plain-a", AT, rot)).toEqual([
        { name: "cbi_wall_plain_a", ...stands, rot: (rot + 360) % 360 },
      ]);
    },
  );

  it("blocks by itself with one rectangle in its middle", () => {
    const console = placedPiece("console", AT, 0);
    expect(console).toEqual([{ name: "cbi_console", ...AT, rot: 0 }]);
    expect(squaresOf(console)).toEqual(rectangle(616, 1272, 664, 1288));
    expect(squaresOf(placedPiece("console", AT, 90))).toEqual(
      rectangle(632, 1256, 648, 1304),
    );
  });

  it("has a door's posts beside it at every quarter turn", () => {
    for (const rot of [0, 180]) {
      const door = placedPiece("door-96-frame", AT, rot);
      expect(door.map(({ name }) => name)).toEqual([
        "cbi_door_96_frame",
        "cbi_block_1x3",
        "cbi_block_1x3",
      ]);
      expect(squaresOf(door)).toEqual(
        [
          ...rectangle(576, 1256, 592, 1304),
          ...rectangle(688, 1256, 704, 1304),
        ].sort(),
      );
    }
    for (const rot of [90, 270])
      expect(squaresOf(placedPiece("door-96-frame", AT, rot))).toEqual(
        [
          ...rectangle(616, 1216, 664, 1232),
          ...rectangle(616, 1328, 664, 1344),
        ].sort(),
      );
  });

  it("keeps the posts of a door on its line, and its model in front", () => {
    const [door, ...posts] = placedPiece("door-96-frame", AT, 90);
    expect(door).toEqual({
      name: "cbi_door_96_frame",
      x: 672,
      z: 1280,
      rot: 90,
    });
    expect(posts.map(({ x, z }) => [x, z])).toEqual([
      [640, 1336],
      [640, 1224],
    ]);
  });

  it("has a door's posts further apart on a slant, where a unit takes up its diagonal", () => {
    for (const clear of [96, 192])
      for (const rot of [45, 135, 225, 315]) {
        const name = `door-${clear}-frame`;
        const [door, ...posts] = placedPiece(name, AT, rot);
        expect(door.name).toBe(featureName(name));
        expect(posts).toHaveLength(6);
        const angle = (rot * Math.PI) / 180;
        const nearest = posts.map(({ x, z }) => {
          const along =
            (x - AT.x) * Math.cos(angle) - (z - AT.z) * Math.sin(angle);
          return Math.abs(along) - 8 * Math.SQRT2;
        });
        expect(Math.min(...nearest)).toBeCloseTo((clear / 2) * Math.SQRT2);
      }
  });

  it("blocks by squares on a slant, along the piece", () => {
    const falling = [
      ...rectangle(648, 1256, 664, 1272),
      ...rectangle(632, 1272, 648, 1288),
      ...rectangle(616, 1288, 632, 1304),
    ].sort();
    const rising = [
      ...rectangle(616, 1256, 632, 1272),
      ...rectangle(632, 1272, 648, 1288),
      ...rectangle(648, 1288, 664, 1304),
    ].sort();
    for (const [rot, squares] of [
      [45, falling],
      [225, falling],
      [135, rising],
      [315, rising],
      [40, falling],
    ] as const) {
      const placed = placedPiece("console", AT, rot);
      expect(placed[0]).toEqual({ name: "cbi_console_slanted", ...AT, rot });
      expect(squaresOf(placed), String(rot)).toEqual(squares);
    }
  });
});
