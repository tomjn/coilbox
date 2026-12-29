import { describe, expect, it } from "vitest";
import { landformCopies } from "./landformEdits";
import { emptyMapDoc, type Landform, type MapDoc } from "./mapDoc";
import {
  type KeepRule,
  keptSide,
  mirrorDoc,
  mirrorStartRows,
  sidesOf,
} from "./mirrorPlaced";
import {
  mirrored,
  mirroredFeature,
  mirroredMarks,
  SYMMETRIES,
} from "./symmetry";

const WEST: KeepRule = {
  symmetry: "eastWest",
  keep: "west",
  worldWidth: 1024,
  worldHeight: 1024,
};
const QUARTER: KeepRule = {
  ...WEST,
  symmetry: "quarterTurn",
  keep: "northWest",
};

const NO_TILES = {
  find: () => undefined,
  sizeOf: () => ({ sizeX: 128, sizeZ: 128 }),
};

const square = (x: number, z: number) => [
  { x, z },
  { x: x + 100, z },
  { x: x + 100, z: z + 100 },
  { x, z: z + 100 },
];

const doc = (): MapDoc => ({
  ...emptyMapDoc(),
  metalSpots: [
    { x: 100, z: 200, metal: 2 },
    { x: 900, z: 900, metal: 5 },
  ],
  features: [
    { name: "tree", x: 100, z: 300, rot: 90 },
    { name: "rock", x: 800, z: 300, rot: 0 },
  ],
  startBoxes: [
    {
      nameLong: "West",
      nameShort: "W",
      startPoints: [{ x: 150, z: 150 }],
      boxes: [square(100, 100)],
    },
    {
      nameLong: "East",
      nameShort: "E",
      startPoints: [{ x: 700, z: 800 }],
      boxes: [square(650, 750)],
    },
  ],
});

describe("mirrorDoc under a left to right mirror", () => {
  const made = mirrorDoc(doc(), WEST, NO_TILES);

  it("keeps the west, drops the east and puts copies in its place", () => {
    expect(made.metalSpots).toEqual([
      { x: 100, z: 200, metal: 2 },
      { x: 924, z: 200, metal: 2 },
    ]);
    expect(made.features).toEqual([
      { name: "tree", x: 100, z: 300, rot: 90 },
      { name: "tree", x: 924, z: 300, rot: 270 },
    ]);
  });

  it("gives the copied box the name of the box it replaces", () => {
    expect(made.startBoxes.map((b) => b.nameLong)).toEqual(["West", "East"]);
    expect(made.startBoxes[1].startPoints).toEqual([{ x: 874, z: 150 }]);
    expect(made.startBoxes[1].boxes[0]).toContainEqual({ x: 924, z: 100 });
  });

  it("answers the same document once it is symmetric", () => {
    expect(mirrorDoc(made, WEST, NO_TILES)).toBe(made);
  });
});

describe("mirrorDoc under a quarter turn", () => {
  const made = mirrorDoc(doc(), QUARTER, NO_TILES);

  it("keeps one quarter and turns it into the other three", () => {
    expect(made.metalSpots).toEqual([
      { x: 100, z: 200, metal: 2 },
      { x: 824, z: 100, metal: 2 },
      { x: 924, z: 824, metal: 2 },
      { x: 200, z: 924, metal: 2 },
    ]);
    expect(made.features.map((f) => f.name)).toEqual([
      "tree",
      "tree",
      "tree",
      "tree",
    ]);
    expect(made.startBoxes).toHaveLength(4);
    expect(made.startBoxes.slice(0, 2).map((b) => b.nameLong)).toEqual([
      "West",
      "East",
    ]);
  });
});

describe("mirrorStartRows", () => {
  const rows = [
    { x: "100", z: "200" },
    { x: "900", z: "900" },
    { x: "", z: "" },
  ];

  it("replaces the other side's row and leaves a blank one", () => {
    expect(mirrorStartRows(rows, WEST)).toEqual([
      { x: "100", z: "200" },
      { x: "924", z: "200" },
      { x: "", z: "" },
    ]);
  });

  it("adds the rows a quarter turn needs", () => {
    expect(mirrorStartRows(rows, QUARTER)).toHaveLength(5);
  });
});

describe("mirroring marks", () => {
  it("puts each mark of a copy on the other side of it", () => {
    const marks = [{ picture: "a", x: -30, z: 4 }];
    const made = mirrorDoc(
      {
        ...emptyMapDoc(),
        metalSpots: [{ x: 100, z: 200, metal: 2, marks }],
        features: [{ name: "GeoVent", x: 300, z: 400, rot: 0, marks }],
        groundMarks: [
          { picture: "a", x: 50, z: 60 },
          { picture: "a", x: 900, z: 60 },
        ],
      },
      WEST,
      NO_TILES,
    );
    const turned = [{ picture: "a", x: 30, z: 4 }];
    expect(made.metalSpots.map((s) => s.marks)).toEqual([marks, turned]);
    expect(made.features.map((f) => f.marks)).toEqual([marks, turned]);
    expect(made.groundMarks).toEqual([
      { picture: "a", x: 50, z: 60 },
      { picture: "a", x: 974, z: 60 },
    ]);
  });
});

describe("mirrorDoc under every kind", () => {
  it.each(SYMMETRIES.filter((kind) => kind !== "none"))(
    "puts spots, features, marks and overlay points where the tools do with %s",
    (symmetry) => {
      const marks = [{ picture: "a", x: -30, z: 4 }];
      const spots = [100, 512, 700].flatMap((x) =>
        [200, 512, 900].map((z) => ({ x, z, metal: 2, marks })),
      );
      const features = spots.map(({ x, z }, n) => ({
        ...{ name: "tree", x, z, rot: n * 45.5, marks },
      }));
      const groundMarks = spots.map(({ x, z }) => ({ picture: "a", x, z }));
      // The places of the features, so some are on an axis and one is at the centre.
      const points = features.map(({ x, z, rot }) => ({ x, z, rot }));
      const overlays = [{ key: "oil", color: "#000000", kinds: [], points }];
      for (const keep of sidesOf(symmetry)) {
        const rule = { ...WEST, symmetry, keep };
        const kept = <T extends { x: number; z: number }>(all: T[]) =>
          all.filter((one) => keptSide(one, rule));
        const turned = (one: { x: number; z: number }) =>
          mirroredMarks({ ...one, marks }, symmetry, 1024, 1024);
        const made = mirrorDoc(
          {
            ...emptyMapDoc(),
            metalSpots: spots,
            features,
            groundMarks,
            overlays,
          },
          rule,
          NO_TILES,
        );
        expect(made.metalSpots).toEqual([
          ...kept(spots),
          ...kept(spots).flatMap((spot) =>
            mirrored(spot, symmetry, 1024, 1024).map((at, n) => ({
              ...{ ...spot, ...at, marks: turned(spot)[n] },
            })),
          ),
        ]);
        expect(made.features).toEqual([
          ...kept(features),
          ...kept(features).flatMap((one) =>
            mirroredFeature(one, symmetry, 1024, 1024).map((at, n) => ({
              ...{ ...one, ...at, marks: turned(one)[n] },
            })),
          ),
        ]);
        expect(made.overlays?.[0].points).toEqual([
          ...kept(points),
          ...kept(points).flatMap((one) =>
            mirroredFeature(one, symmetry, 1024, 1024).map(({ x, z, rot }) => ({
              x,
              z,
              rot,
            })),
          ),
        ]);
        expect(made.groundMarks).toEqual([
          ...kept(groundMarks),
          ...kept(groundMarks).flatMap((one) =>
            mirrored(one, symmetry, 1024, 1024).map((at) => ({
              ...{ picture: "a", ...at },
            })),
          ),
        ]);
      }
    },
  );
});

describe("mirrorDoc with point overlays", () => {
  const overlay = (key: string, points: object[]) => ({
    key,
    color: "#000000",
    kinds: [],
    points: points as NonNullable<MapDoc["overlays"]>[number]["points"],
  });
  const held = { value: 5, kind: "well", chosen: true as const };
  const before: MapDoc = {
    ...emptyMapDoc(),
    overlays: [
      overlay("oil", [
        { x: 100, z: 200, rot: 30, ...held },
        { x: 900, z: 900, rot: 0 },
      ]),
      // Where the copy of the first overlay's point goes.
      overlay("gas", [
        { x: 924, z: 200, rot: 0 },
        { x: 10, z: 20, rot: 0 },
      ]),
    ],
  };
  const made = mirrorDoc(before, WEST, NO_TILES);

  it("keeps the points of the kept side and copies them", () => {
    expect(made.overlays?.map(({ points }) => points)).toEqual([
      [
        { x: 100, z: 200, rot: 30, ...held },
        { x: 924, z: 200, rot: 330, ...held },
      ],
      [
        { x: 10, z: 20, rot: 0 },
        { x: 1014, z: 20, rot: 0 },
      ],
    ]);
    expect(mirrorDoc(made, WEST, NO_TILES)).toBe(made);
  });

  it("does not read a field called marks", () => {
    const point = { x: 100, z: 200, rot: 0, marks: [null] };
    const doc = { ...emptyMapDoc(), overlays: [overlay("oil", [point])] };
    expect(mirrorDoc(doc, WEST, NO_TILES).overlays?.[0].points[1]).toEqual({
      ...point,
      x: 924,
    });
  });
});

describe("ramps and paths", () => {
  const ramp = (id: string, x: number, group?: string): Landform => ({
    ...{ id, kind: "ramp", width: 100, side: 50, runIn: 20, runOut: 20 },
    from: { x, z: 100, height: 5 },
    to: { x: x + 100, z: 300, height: 80 },
    ...(group !== undefined && { group }),
  });
  const made = (...landforms: Landform[]) =>
    mirrorDoc({ ...emptyMapDoc(), landforms }, WEST, NO_TILES);

  it("go by their middle, and those that stay get their copies in one group", () => {
    const { landforms = [] } = made(ramp("a", 100), ramp("b", 700));
    expect(landforms).toHaveLength(2);
    expect(landforms[0]).toEqual({ ...ramp("a", 100), group: "a" });
    expect(landforms[1]).toMatchObject({
      ...{ group: "a", flip: true },
      ...{ from: { x: 924, height: 5 }, to: { x: 824, height: 80 } },
    });
  });

  it("give a new copy a name, and one that was there keeps its own", () => {
    const named = (id: string, x: number, name: string) => ({
      ...{ ...ramp(id, x), name },
    });
    const { landforms = [] } = made(
      named("a", 100, "Ramp 1"),
      named("b", 700, "Ramp 2"),
      named("c", 200, "Ramp 3"),
    );
    expect(landforms.map(({ name }) => name)).toEqual([
      ...["Ramp 1", "Ramp 2", "Ramp 3", "Ramp 4"],
    ]);
  });

  it("have the materials of the one that they are made from", () => {
    const of = (one: Landform, material: string) => ({ ...one, material });
    const [own, copy] = made(ramp("a", 100)).landforms as Landform[];
    const { landforms = [] } = made(of(own, "sand"), of(copy, "snow"));
    expect(landforms.map(({ id, material }) => [id, material])).toEqual([
      [own.id, "sand"],
      [copy.id, "sand"],
    ]);
    const plain = made(own, of(copy, "snow")).landforms ?? [];
    expect(plain[1]).not.toHaveProperty("material");
  });

  it("change nothing the second time, across the axis too", () => {
    const once = made(ramp("a", 100), ramp("b", 462), ramp("c", 420));
    expect(once.landforms).toHaveLength(6);
    expect(mirrorDoc(once, WEST, NO_TILES)).toBe(once);
  });

  it("leave one alone that is its own copy", () => {
    const along = { ...ramp("a", 0), from: { x: 512, z: 0, height: 0 } };
    const one = { ...along, to: { x: 512, z: 200, height: 9 } } as Landform;
    expect(
      landformCopies(one, { symmetry: "eastWest", width: 1024, height: 1024 }),
    ).toEqual([null]);
    expect(made(one).landforms).toEqual([one]);
  });
});
