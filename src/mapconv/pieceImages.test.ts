/** The copies of indoor pieces that are not the same left and right (issue #7632). */

import { describe, expect, it } from "vitest";
import {
  featureName,
  featureOffset,
  INDOOR_PIECES,
  pieceOfFeature,
} from "@/lego/indoorPieces";
import { extendDoc } from "./extendPlaced";
import {
  deleteFeatures,
  moveFeatures,
  placeFeature,
  setAngle,
  turnFeatures,
} from "./featureEdits";
import { newRule } from "./featureRuleEdits";
import { featuresOf } from "./featureRules";
import { NO_PAINT } from "./groundPaint";
import { originOf } from "./indoorFeatures";
import { emptyMapDoc, type MapFeature, type MapPoint } from "./mapDoc";
import { mirrorDoc } from "./mirrorPlaced";
import { heightsOf } from "./playability";
import { scatterStroke } from "./scatter";
import {
  copyFolds,
  mirrored,
  mirroredFeature,
  near,
  type Symmetry,
} from "./symmetry";

const SIDE = 4096;
const rule = (symmetry: Symmetry) => ({
  ...{ symmetry, on: true, worldWidth: SIDE, worldHeight: SIDE },
});
const NORTH = rule("northSouth");
const feature = (name: string, x: number, z: number, rot: number) => ({
  ...{ name, x, z, rot },
});
const place = (
  { name, x, z, rot }: MapFeature,
  symmetry: Symmetry = "northSouth",
) => placeFeature([], { name, at: { x, z }, rot }, rule(symmetry)).features;

/** The place on the map of one that is `along` a piece and in `front` of its own origin. */
function onMap(own: MapFeature, along: number, front: number): MapPoint {
  const piece = pieceOfFeature(own.name);
  if (!piece) throw new Error(`${own.name} is no indoor piece`);
  const origin = originOf(own, piece);
  const { beside, ahead } = featureOffset(
    { ...piece, along, forward: front },
    own.rot,
  );
  return {
    x: origin.x + beside.x + ahead.x,
    z: origin.z + beside.z + ahead.z,
  };
}

const MIRRORS: Symmetry[] = [
  ...(["eastWest", "northSouth", "diagonal", "otherDiagonal"] as const),
  "line30",
];
const WITH_IMAGE = INDOOR_PIECES.filter(({ image }) => image);

describe("the copy of an indoor piece in a mirror", () => {
  it.each(MIRRORS)("has every part where its image is, in %s", (symmetry) => {
    const [fold] = copyFolds(symmetry, SIDE, SIDE);
    for (const { name, image } of WITH_IMAGE)
      for (const rot of [0, 90, 135, 200]) {
        const own = feature(featureName(name), 1500, 1200, rot);
        const [copy] = mirroredFeature(own, symmetry, SIDE, SIDE);
        const there = { ...own, ...copy };
        // The piece mirrored left to right, and then as its image is turned.
        const angle = (-(image?.turn ?? 0) * Math.PI) / 180;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        for (const [along, front] of [
          [0, 0],
          [100, 0],
          [30, 70],
        ]) {
          const from = fold(onMap(own, along, front));
          const to = onMap(
            there,
            -along * cos + front * sin,
            front * cos + along * sin,
          );
          expect(Math.hypot(from.x - to.x, from.z - to.z), name).toBeLessThan(
            0.05,
          );
        }
      }
  });

  it.each(MIRRORS)("is the piece itself again when done twice, in %s", (by) => {
    for (const { name } of WITH_IMAGE) {
      const own = feature(featureName(name), 1500, 1200, 90);
      const [copy] = mirroredFeature(own, by, SIDE, SIDE);
      const [back] = mirroredFeature({ ...own, ...copy }, by, SIDE, SIDE);
      expect(back.name ?? copy.name ?? own.name, name).toBe(own.name);
      expect(near(back, own), name).toBe(true);
      expect(back.rot, name).toBeCloseTo(own.rot);
    }
  });

  it("is turned as it was for a tree, a console and what is only turned", () => {
    const today = feature("tree", 1500, 1200, 30);
    for (const name of ["tree", "cbi_console", "CBI_Crates"])
      expect(place({ ...today, name })[1]).toEqual(
        feature(name, 1500, 2896, 150),
      );
    for (const symmetry of ["centre", "quarterTurn", "ring5"] as const) {
      const as = (name: string) =>
        mirroredFeature({ ...today, name }, symmetry, SIDE, SIDE);
      expect(as("cbi_fin")).toEqual(as("tree"));
    }
  });
});

describe("Mirror what I place", () => {
  it("has the flames of two engines on the same side of the ship", () => {
    expect(place(feature("cbi_engine", 600, 1000, 180))).toEqual([
      feature("cbi_engine", 600, 1000, 180),
      feature("cbi_engine", 600, 3096, 180),
    ]);
  });

  it("has a right fin for a left one, and the shaft of the core in its place", () => {
    expect(place(feature("cbi_fin", 1216, 536, 90))[1]).toEqual(
      feature("cbi_fin_r", 1216, 3560, 270),
    );
    const [core, copy] = place(feature("cbi_core", 1000, 800, 90));
    const [shaft] = mirrored(onMap(core, 136, 0), "northSouth", SIDE, SIDE);
    expect(near(onMap(copy, 136, 0), shaft)).toBe(true);
  });

  it("makes no second copy where one stands", () => {
    const both = place(feature("cbi_fin", 1216, 536, 90));
    expect(
      placeFeature(
        both.slice(1),
        { name: "cbi_fin", at: { x: 1216, z: 536 }, rot: 90 },
        NORTH,
      ).features,
    ).toHaveLength(2);
  });

  it.each([
    "cbi_engine",
    "cbi_fin",
    "cbi_core",
    "cbi_wall_corner_out_od45",
    "cbi_hull_end_o",
  ])("takes the copy of %s along, from either side", (name) => {
    for (const from of [0, 1]) {
      const both = place(feature(name, 1000, 800, 90));
      const alike = (all: MapFeature[]) => {
        const [copy] = mirroredFeature(all[from], "northSouth", SIDE, SIDE);
        expect(all).toHaveLength(2);
        expect(all[1 - from]).toMatchObject({
          name: copy.name ?? all[from].name,
          rot: copy.rot,
        });
        expect(near(all[1 - from], copy)).toBe(true);
      };
      alike(moveFeatures(both, [from], { x: 64, z: 32 }, NORTH).features);
      alike(turnFeatures(both, [from], 45, NORTH).features);
      alike(setAngle(both, from, 0, NORTH).features);
      expect(deleteFeatures(both, [from], NORTH).features).toEqual([]);
    }
  });

  it.each(["cbi_engine", "cbi_fin", "cbi_wall_corner_out_o90"])(
    "takes a copy of %s along that an older coilbox made, and leaves no third",
    (name) => {
      const old = [feature(name, 1000, 800, 90), feature(name, 1000, 3296, 90)];
      expect(deleteFeatures(old, [0], NORTH).features).toEqual([]);
      const moved = moveFeatures(old, [0], { x: 64, z: 0 }, NORTH).features;
      expect(moved).toEqual(place(moved[0]));
      const turned = turnFeatures(old, [0], 15, NORTH).features;
      expect(turned).toEqual(place(turned[0]));
    },
  );
});

const NO_TILES = {
  find: () => undefined,
  sizeOf: () => ({ sizeX: 128, sizeZ: 128 }),
};

it("goes by the image in Make symmetric and in a map with a mirrored copy", () => {
  const own = feature("cbi_fin", 1216, 536, 90);
  const doc = { ...emptyMapDoc(), features: [own] };
  const size = { worldWidth: SIDE, worldHeight: SIDE };
  const north = { symmetry: "northSouth", keep: "north", ...size } as const;
  expect(mirrorDoc(doc, north, NO_TILES).features).toEqual(place(own));
  const down = { side: "south", way: "mirrored", gap: 0 } as const;
  const { doc: longer } = extendDoc(
    doc,
    { across: null, down },
    { width: SIDE, height: SIDE },
    NO_TILES,
  );
  expect(longer.features).toEqual([
    own,
    feature("cbi_fin_r", 1216, 2 * SIDE - 536, 270),
  ]);
});

it("goes by the image under the scatter brush and its eraser", () => {
  const stroke = (features: MapFeature[], erase: boolean) => {
    const made = scatterStroke(features, {
      ...{ seed: 1, erase, mirror: NORTH },
      settings: {
        ...{ types: ["cbi_fin"], radius: 200, spacing: 150, maxSlope: null },
        ...{ keepDry: false, metalDistance: 0, startDistance: 0 },
      },
      ground: { heights: null, metal: [], starts: [] },
    });
    made.to({ x: 1000, z: 800 });
    return made;
  };
  const { added } = stroke([], false);
  expect(added.length).toBeGreaterThan(1);
  for (let n = 0; n < added.length; n += 2)
    expect(added.slice(n, n + 2)).toEqual(place(added[n]));
  expect(stroke(added, true).removed.size).toBe(added.length);
});

it("goes by the image in automatic features", () => {
  const land = heightsOf(
    { words: new Uint16Array(257 * 257).fill(40000), width: 257, height: 257 },
    0,
    500,
  );
  const map = { width: 2048, height: 2048 };
  const { features } = featuresOf({
    rules: [
      {
        ...newRule(emptyMapDoc(), "trees", map, 7),
        ...{ id: "a", types: ["cbi_fin"], materials: [], groups: 0 },
        ...{ slopeFrom: 0, slopeTo: 90, density: 100, spacing: 200 },
        ...{ metalDistance: 0, startDistance: 0 },
      },
    ],
    ...{ roads: [], metal: [], starts: [], placed: [] },
    ...{ symmetry: "northSouth", off: NO_PAINT.squares },
    ground: {
      ...{ heights: land, rulesOff: NO_PAINT.squares, tiles: null },
      ...{ patches: [], floorIsPainted: false },
      ...{ landforms: NO_PAINT, paint: NO_PAINT },
    },
  });
  const all = features.flat();
  const count = (name: string) => all.filter((f) => f.name === name).length;
  expect(count("cbi_fin")).toBeGreaterThan(5);
  expect(count("cbi_fin_r")).toBe(count("cbi_fin"));
});
