import { describe, expect, it } from "vitest";
import settings from "../../shared/cut-tile-settings.json";
import type { TileInfo } from "./bindings";
import { emptyMapDoc, type MapFeature } from "./mapDoc";
import { emptyTerrainRow } from "./mapinfoForm";
import { aircraftOnly } from "./taProject";
import { canCutInto, cutArea, deadlyKind, seaKind } from "./tileCut";
import { placeTile, type TileWorld } from "./tileEdits";
import { lookSettings } from "./tileLook";

const world = { width: 1024, height: 2048 };

describe("the piece under a drag", () => {
  it("is the same in all four directions", () => {
    const corners = [
      [
        { x: 130, z: 300 },
        { x: 500, z: 700 },
      ],
      [
        { x: 500, z: 300 },
        { x: 130, z: 700 },
      ],
    ];
    for (const [a, b] of corners)
      for (const [from, to] of [
        [a, b],
        [b, a],
      ])
        expect(cutArea(from, to, world)).toEqual({
          x: 128,
          z: 256,
          sizeX: 384,
          sizeZ: 512,
        });
  });

  it("is a square of the grid at least, and stops at the edge of the map", () => {
    const at = { x: 5, z: 5 };
    expect(cutArea(at, at, world)).toEqual({
      x: 0,
      z: 0,
      sizeX: 128,
      sizeZ: 128,
    });
    expect(cutArea({ x: 900, z: 1900 }, { x: 1024, z: 9999 }, world)).toEqual({
      x: 896,
      z: 1792,
      sizeX: 128,
      sizeZ: 256,
    });
    expect(cutArea({ x: -50, z: 0 }, { x: 100, z: 100 }, world).x).toBe(0);
  });
});

it("offers no set that coilbox would replace", () => {
  const sets = ["ta-lush", "TA-lava", "pack-one", "coilbox-temperate", "ta"];
  expect(sets.filter(canCutInto)).toEqual([]);
  const own = ["my-tiles", "cut-ta-lush", "tall-hills", "packed"];
  expect(own.filter(canCutInto)).toEqual(own);
});

describe("the sea a piece starts as", () => {
  it("is lava or cloud where the map has such ground that only aircraft can cross", () => {
    expect(deadlyKind([aircraftOnly("2", "Cloud")], null)).toBe("cloud");
    const file = {
      index: 2,
      name: "Lava",
      tank: 0,
      kbot: 0,
      hover: 0,
      ship: 0,
    };
    expect(deadlyKind(null, [file])).toBe("lava");
    // The form's row is over the file's.
    const crossed = { ...emptyTerrainRow, index: "2", name: "Lava", tank: "1" };
    expect(deadlyKind([crossed], [file])).toBeNull();
    expect(deadlyKind([aircraftOnly("1", "Void")], undefined)).toBeNull();
  });

  it("is that of a tile in it, then the map's", () => {
    expect(seaKind("lava", { deadly: "cloud", damage: 5 })).toBe("lava");
    expect(seaKind(null, { deadly: "cloud", damage: 5 })).toBe("cloud");
    expect(seaKind(null, { deadly: null, damage: 5 })).toBe("acid");
    expect(seaKind("fog", { deadly: null, damage: 0 })).toBe("water");
  });
});

/** `tile_cut.rs` is tested to write these. */
it("reads the settings that a cut gives its set", () => {
  expect(lookSettings(settings.water)).toMatchObject({
    planet: "lush",
    water: { lava: false, damage: null },
  });
  expect(lookSettings(settings.lava)).toMatchObject({
    planet: "lava",
    water: { lava: true, damage: 100 },
  });
});

describe("placing a cut", () => {
  const vent = (x: number, z: number) => ({ name: "GeoVent", x, z, rot: 0 });
  const tile = (id: string, features: MapFeature[]): TileInfo => ({
    id,
    name: id,
    world: "Lush",
    sizeX: 256,
    sizeZ: 256,
    baseHeight: 0,
    lowest: 0,
    highest: 1,
    features,
    source: "",
    licence: "",
  });
  const west = tile("west", [vent(256, 40), vent(10, 20)]);
  const east = tile("east", [vent(0, 40)]);
  const map: TileWorld = {
    width: 1024,
    height: 1024,
    find: (_, id) => ({ tile: id === "west" ? west : east, markPictures: {} }),
    sizeOf: () => ({ sizeX: 256, sizeZ: 256 }),
  };
  const place = (
    doc: ReturnType<typeof emptyMapDoc>,
    own: TileInfo,
    x: number,
  ) => placeTile(doc, { set: "mine", tile: own, at: { x, z: 0 } }, map).doc;
  const places = (doc: ReturnType<typeof emptyMapDoc>) =>
    doc.features.map(({ x, z }) => [x, z]);

  it("adds no second vent where it came from, and its own elsewhere", () => {
    const doc = { ...emptyMapDoc(), features: [vent(138, 20), vent(384, 40)] };
    expect(place(doc, west, 128).features).toEqual(doc.features);
    expect(places(place(emptyMapDoc(), west, 128))).toEqual([
      [384, 40],
      [138, 20],
    ]);
  });

  it("has a feature on the line between two cuts once", () => {
    const both = place(place(emptyMapDoc(), west, 128), east, 384);
    expect(places(both)).toEqual([
      [384, 40],
      [138, 20],
    ]);
  });
});
