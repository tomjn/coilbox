import { describe, expect, it } from "vitest";
import { landformCopies } from "./landformEdits";
import {
  emptyMapDoc,
  type Landform,
  type MapDoc,
  type MapPatch,
  type MapPoint,
  type PlacedTile,
  type Room,
} from "./mapDoc";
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
  ringOf,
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

describe("mirrorDoc in a ring", () => {
  const ring = (sides: number, slice: number, width = 1024): KeepRule => ({
    ...{ symmetry: ringOf(sides), slice },
    ...{ worldWidth: width, worldHeight: 1024 },
  });
  const run = (rule: KeepRule, some: Partial<MapDoc>) =>
    mirrorDoc({ ...emptyMapDoc(), ...some }, rule, NO_TILES);
  const spot = ({ x, z }: MapPoint, metal = 2) => ({ x, z, metal });
  /** A place so far round from north, in degrees, and so far from the middle. */
  const at = (degrees: number, far: number) => {
    const angle = (degrees * Math.PI) / 180;
    return { x: 512 + far * Math.sin(angle), z: 512 - far * Math.cos(angle) };
  };

  it.each([
    [3, 0],
    [5, 2],
    [7, 6],
  ])(
    "keeps a slice and turns it into the others, %i keeping %i",
    (sides, slice) => {
      const step = 360 / sides;
      const own = spot(at((slice + 0.3) * step, 400), 9);
      const other = spot(at((slice + 1.6) * step, 300));
      const rule = ring(sides, slice);
      const made = run(rule, {
        metalSpots: [other, own],
        features: [{ name: "tree", ...at((slice + 0.5) * step, 100), rot: 10 }],
      });
      expect(made.metalSpots).toHaveLength(sides);
      expect(made.metalSpots).toEqual([
        own,
        ...mirrored(own, rule.symmetry, 1024, 1024).map((to) => spot(to, 9)),
      ]);
      const headings = made.features.map(({ rot }) => Math.round(rot ?? 0));
      expect(headings[1]).toBe(Math.round((370 - step) % 360));
      expect(mirrorDoc(made, rule, NO_TILES)).toBe(made);
    },
  );

  it("leaves alone what stands where nothing of the slice comes", () => {
    // The corners of a square are further from the middle than its sides are.
    const corner = spot({ x: 1000, z: 1000 });
    const rule = ring(3, 0);
    expect(run(rule, { metalSpots: [corner] }).metalSpots).toEqual([corner]);
    // Of its own slice, it stays too and has the copies that are on the map.
    const kept = ring(3, 1);
    expect(run(kept, { metalSpots: [corner] }).metalSpots).toEqual([corner]);
  });

  it("keeps one of those on the lines, and what is at the middle", () => {
    for (const sides of [3, 5, 6, 7, 11])
      for (let slice = 0; slice < sides; slice++) {
        const line = spot(at((slice * 360) / sides, 400));
        const middle = spot({ x: 512, z: 512 });
        const rule = ring(sides, slice);
        const made = run(rule, { metalSpots: [line, middle] });
        expect(made.metalSpots).toHaveLength(sides + 1);
        expect(mirrorDoc(made, rule, NO_TILES)).toBe(made);
      }
  });

  it("turns patches and ramps by their middle", () => {
    const patch = (id: string, place: MapPoint): MapPatch => ({
      ...{
        id,
        name: id,
        picture: "a.png",
        ...place,
        sizeX: 60,
        sizeZ: 40,
        angle: 5,
      },
      ...{ blend: 0, low: 0, high: 10 },
    });
    const ramp = (id: string, { x, z }: MapPoint): Landform => ({
      ...{ id, kind: "ramp", width: 100, side: 50, runIn: 20, runOut: 20 },
      from: { x: x - 20, z, height: 5 },
      to: { x: x + 20, z, height: 80 },
    });
    const [own, other, corner] = [
      at(30, 300),
      at(170, 300),
      { x: 990, z: 990 },
    ];
    const made = run(ring(5, 0), {
      patches: [patch("a", own), patch("b", other), patch("c", corner)],
      landforms: [ramp("a", own), ramp("b", other), ramp("c", corner)],
    });
    expect(made.patches?.map(({ angle }) => Math.round(angle))).toEqual([
      5, 77, 149, 221, 293, 5,
    ]);
    expect(made.patches?.at(-1)?.id).toBe("c");
    const { landforms = [] } = made;
    expect(landforms.map(({ group }) => group)).toEqual([
      ...["a", "a", "a", "a", "a", undefined],
    ]);
    expect(landforms.at(-1)?.id).toBe("c");
    expect(mirrorDoc(made, ring(5, 0), NO_TILES).landforms).toEqual(landforms);
  });

  it("leaves a patch over the middle without copies", () => {
    const patches = [
      {
        ...{ id: "a", name: "a", picture: "a.png", x: 480, z: 520, sizeX: 300 },
        ...{ sizeZ: 300, angle: 0, blend: 0, low: 0, high: 10 },
      },
    ];
    for (const slice of [0, 1, 2])
      expect(run(ring(3, slice), { patches }).patches).toEqual(patches);
  });

  it("keeps the terrain tiles with their features", () => {
    const tile = (id: string, x: number): PlacedTile => ({
      ...{ id, set: "demo", tile: "flat", x, z: 640, height: 0 },
      ...{ sizeX: 128, sizeZ: 128 },
    });
    const before: MapDoc = {
      ...emptyMapDoc(),
      tiles: [tile("a", 0), tile("b", 640)],
      features: [{ name: "tree", x: 700, z: 700, rot: 0, tile: "b" }],
    };
    const made = mirrorDoc(before, ring(3, 0), NO_TILES);
    expect(made.tiles).toEqual(before.tiles);
    expect(made.features).toEqual(before.features);
  });

  it("copies a start box where all of its corners are on the map", () => {
    const box = (nameLong: string, { x, z }: MapPoint) => ({
      ...{ nameLong, nameShort: nameLong, startPoints: [] },
      boxes: [square(Math.round(x) - 50, Math.round(z) - 50)],
    });
    const near = box("Near", at(60, 300));
    const made = run(ring(3, 0), {
      startBoxes: [near, box("Old", at(200, 300))],
    });
    expect(made.startBoxes).toHaveLength(3);
    expect(made.startBoxes[1].nameLong).toBe("Old");
    for (const { x, z } of made.startBoxes.flatMap((one) => one.boxes.flat()))
      expect([x, z]).toEqual([Math.round(x), Math.round(z)]);
    expect(mirrorDoc(made, ring(3, 0), NO_TILES)).toBe(made);
    // On a wide map the copies of a place far to the east are above and below it.
    const wide = run(ring(3, 0, 2048), {
      startBoxes: [box("East", { x: 1900, z: 500 })],
    });
    expect(wide.startBoxes).toHaveLength(1);
  });

  it("puts start positions at whole elmos, the same the second time", () => {
    for (const place of [at(20, 400), at(0, 400)]) {
      const rows = [
        { x: String(Math.round(place.x)), z: String(Math.round(place.z)) },
        { x: "300", z: "900" },
      ];
      const made = mirrorStartRows(rows, ring(5, 0));
      expect(made).toHaveLength(5);
      expect(made[0]).toEqual(rows[0]);
      for (const { x, z } of made) expect(`${x} ${z}`).toMatch(/^\d+ \d+$/);
      expect(mirrorStartRows(made, ring(5, 0))).toEqual(made);
    }
    const corner = [{ x: "1000", z: "1000" }];
    expect(mirrorStartRows(corner, ring(3, 0))).toEqual(corner);
  });
});

describe("rooms", () => {
  const room = (id: string, x: number, over = {}): Room => ({
    ...{ id, kind: "room", is: "floor" },
    corners: [
      { id: "c1", x, z: 128 },
      { id: "c2", x: x + 256, z: 128 },
      { id: "c3", x: x + 256, z: 384 },
      { id: "c4", x, z: 384 },
    ],
    ...over,
  });
  const door = { id: "d", from: "c4", at: 4, width: 96, state: "open" };
  const docWith = (...shapes: Room[]): MapDoc => ({
    ...emptyMapDoc(),
    rooms: { height: 9, shapes },
  });
  const made = (doc: MapDoc, rule: KeepRule = WEST) =>
    mirrorDoc(doc, rule, NO_TILES);
  const shapesOf = (doc: MapDoc) => (doc.rooms?.shapes ?? []) as Room[];

  it("of the kept side get a copy, and those of the other side go", () => {
    const doc = docWith(room("a", 64, { doors: [door] }), room("b", 640));
    const once = made(doc);
    const [own, copy, ...more] = shapesOf(once);
    expect(more).toEqual([]);
    expect(own).toEqual(room("a", 64, { doors: [door], group: "a" }));
    expect(copy.corners[0]).toEqual({ id: "c1", x: 960, z: 128 });
    expect(copy.doors).toEqual([{ ...door, id: expect.any(String) }]);
    expect(once.rooms?.height).toBe(9);
    expect(made(once)).toBe(once);
  });

  it("across the middle are one, or two that make one floor", () => {
    const even = docWith(room("a", 384));
    expect(made(even)).toBe(even);
    const odd = shapesOf(made(docWith(room("a", 320))));
    expect(odd.map(({ corners }) => corners[0].x)).toEqual([320, 704]);
  });

  it("all stay in a ring, and turn with a quarter turn", () => {
    const doc = docWith(room("a", 64), room("b", 640));
    const ring: KeepRule = {
      ...{ symmetry: ringOf(3), slice: 0 },
      ...{ worldWidth: 1024, worldHeight: 1024 },
    };
    expect(made(doc, ring)).toBe(doc);
    expect(shapesOf(made(docWith(room("a", 64)), QUARTER))).toHaveLength(4);
  });
});
