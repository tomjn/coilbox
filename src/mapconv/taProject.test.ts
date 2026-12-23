import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import { parseMapDoc, placedMarks, serializeMapDoc } from "./mapDoc";
import { defaultMapinfoDraft, toMapinfoForm } from "./mapinfoForm";
import { taMapDoc, taMapinfo } from "./taProject";

const bare: TaImported = {
  kingdoms: false,
  folder: "/maps/Made",
  texture: "/maps/Made/texture.png",
  heightmap: "/maps/Made/heightmap.png",
  width: 8,
  height: 8,
  offsetX: 0,
  offsetZ: 0,
  minHeight: -75,
  maxHeight: 180,
  name: null,
  description: null,
  planet: null,
  starts: [],
  spots: [],
  vents: [],
  groundMarks: [],
  markPictures: {},
  painted: {},
  unreadMarks: 0,
  unreadModels: [],
  gravity: null,
  tidalStrength: null,
  minWind: null,
  maxWind: null,
  metalmap: null,
  typemap: null,
  water: null,
  dropped: 0,
};

const light = {
  sunDir: ["-0.4", "1", "0.3"],
  groundAmbientColor: "#d9d9d9",
  groundDiffuseColor: "#474747",
  groundShadowDensity: "0.3",
  groundSpecularColor: "#000000",
};

describe("taMapDoc", () => {
  it("holds the spots and vents, and reads back", () => {
    const doc = taMapDoc({
      ...bare,
      spots: [{ x: 184, z: 344, metal: 2.007, marks: [] }],
      vents: [{ x: 664, z: 152, marks: [] }],
    });
    if (!doc) throw new Error("no document");
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
    expect(doc.metalSpots).toEqual([{ x: 184, z: 344, metal: 2.007 }]);
    expect(doc.features).toEqual([{ x: 664, z: 152, name: "GeoVent", rot: 0 }]);
  });

  it("holds the marks and each picture once, and reads back", () => {
    const ore = { picture: "ore1", x: 1, z: -0.5 };
    const vent = { picture: "vent1", x: 0, z: 14 };
    const ground = { picture: "ore1", x: 900, z: 800 };
    const doc = taMapDoc({
      ...bare,
      spots: [{ x: 184, z: 344, metal: 2, marks: [ore] }],
      vents: [{ x: 664, z: 152, marks: [vent] }],
      groundMarks: [ground],
      markPictures: { ore1: "marks/ore1.png", vent1: "marks/vent1.png" },
    });
    if (!doc) throw new Error("no document");
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
    expect(doc.metalSpots[0].marks).toEqual([ore]);
    expect(doc.features[0].marks).toEqual([vent]);
    expect(placedMarks(doc)).toEqual([
      { picture: "marks/ore1.png", x: 900, z: 800 },
      { picture: "marks/vent1.png", x: 664, z: 166 },
      { picture: "marks/ore1.png", x: 185, z: 343.5 },
    ]);
  });

  it("puts scenery that TA paints on the ground there", () => {
    const doc = taMapDoc(
      { ...bare, painted: { ta_scar: { picture: "ta_scar", x: 2, z: -3 } } },
      [
        { name: "ta_scar", x: 100, z: 200, rot: 0 },
        { name: "ta_tree", x: 10, z: 20, rot: 0 },
      ],
    );
    expect(doc?.features.map((f) => f.name)).toEqual(["ta_tree"]);
    expect(doc?.groundMarks).toEqual([{ picture: "ta_scar", x: 102, z: 197 }]);
  });

  it("is made for a map of rich ground with marks alone", () => {
    const groundMarks = [{ picture: "ore1", x: 900, z: 800 }];
    expect(taMapDoc({ ...bare, groundMarks })?.groundMarks).toEqual(
      groundMarks,
    );
  });

  it("is not made for a map with neither", () => {
    expect(taMapDoc(bare)).toBeNull();
  });
});

describe("taMapinfo", () => {
  it("lights a dry map from the west and leaves its water alone", () => {
    expect(taMapinfo(bare)).toEqual(light);
  });

  it("gives the water the colour the art had", () => {
    const info = taMapinfo({
      ...bare,
      water: { colour: [120, 40, 160], lava: false, damage: null },
    });
    expect(info).toMatchObject({
      waterSurfaceColor: "#7828a0",
      waterPlaneColor: "#7828a0",
      waterBaseColor: "#c9a9d9",
      waterMinColor: "#3c1450",
      waterAbsorb: ["0.004", "0.004", "0.004"],
    });
    expect(info.waterDamage).toBeUndefined();
    expect(info.waterSurfaceAlpha).toBeUndefined();
    expect(toMapinfoForm({ ...defaultMapinfoDraft, ...info })).toMatchObject({
      sunDir: [-0.4, 1, 0.3],
      groundShadowDensity: 0.3,
    });
  });

  it("leaves lava bright, thinly covered and harmful", () => {
    const info = taMapinfo({
      ...bare,
      water: { colour: [200, 60, 0], lava: true, damage: 100 },
    });
    expect(info).toMatchObject({
      waterSurfaceColor: "#c83c00",
      waterSurfaceAlpha: "0.2",
      waterBaseColor: "#ffffff",
      waterMinColor: "#ffffff",
      waterAbsorb: ["0", "0", "0"],
      waterDamage: "100",
    });
  });

  const skyOf = (made: Partial<TaImported>) => {
    const info = taMapinfo({ ...bare, ...made });
    const {
      skyColor,
      fogColor,
      cloudColor,
      cloudDensity,
      fogStart,
      fogEnd,
      groundSpecularColor,
    } = toMapinfoForm({ ...defaultMapinfoDraft, ...info });
    // The ground must not shine on any world.
    expect(groundSpecularColor).toEqual([0, 0, 0]);
    return {
      skyColor,
      fogColor,
      cloudColor,
      cloudDensity,
      fogStart,
      fogEnd,
    };
  };
  const lavaSky = {
    skyColor: [0.29, 0.071, 0.024],
    fogColor: [0.471, 0.204, 0.102],
    cloudColor: [0.314, 0.251, 0.227],
    cloudDensity: 0.6,
    fogStart: 0.3,
    fogEnd: undefined,
  };

  it("gives a lava world a dark red sky and smoke", () => {
    expect(skyOf({ planet: "Lava" })).toEqual(lavaSky);
    // A map that names no world is one by its lava.
    expect(
      skyOf({ water: { colour: [200, 60, 0], lava: true, damage: 100 } }),
    ).toEqual(lavaSky);
  });

  it("gives a moon a black sky with no cloud", () => {
    expect(skyOf({ planet: "Lunar" })).toEqual({
      skyColor: [0, 0, 0.016],
      fogColor: [0.047, 0.047, 0.063],
      cloudColor: [0, 0, 0],
      cloudDensity: 0,
      fogStart: 0.7,
      fogEnd: undefined,
    });
  });

  it("goes by the world's name before its lava, which Slate has too", () => {
    const slate = skyOf({
      planet: "Slate",
      water: { colour: [220, 235, 245], lava: true, damage: 100 },
    });
    expect(slate).toEqual({
      skyColor: [0.263, 0.353, 0.416],
      fogColor: [0.541, 0.608, 0.651],
      cloudColor: [0.463, 0.51, 0.541],
      cloudDensity: 0.55,
      fogStart: 0.35,
      fogEnd: undefined,
    });
  });

  it("leaves the sky of a world it does not know to the engine", () => {
    const none = {
      skyColor: undefined,
      fogColor: undefined,
      cloudColor: undefined,
      cloudDensity: undefined,
      fogStart: undefined,
      fogEnd: undefined,
    };
    expect(skyOf({ planet: "Cheese" })).toEqual(none);
    expect(skyOf({})).toEqual(none);
  });

  it("carries the starts, weather, metal rules and void type", () => {
    const info = taMapinfo({
      ...bare,
      starts: [{ x: 100, z: 20 }],
      spots: [{ x: 184, z: 344, metal: 2.007, marks: [] }],
      gravity: 112,
      tidalStrength: 0,
      minWind: 2.5,
      maxWind: 17.5,
      typemap: "/maps/Made/typemap.png",
    });
    const form = toMapinfoForm({ ...defaultMapinfoDraft, ...info });
    expect(form).toMatchObject({
      startPositions: [{ x: 100, z: 20 }],
      gravity: 112,
      tidalStrength: 0,
      minWind: 2.5,
      maxWind: 17.5,
      maxMetal: 1,
      extractorRadius: 100,
      terrainTypes: [
        { index: 1, name: "Void", tank: 0, kbot: 0, hover: 0, ship: 0 },
      ],
    });
  });

  it("gives metal ground a lower maxMetal", () => {
    const info = taMapinfo({ ...bare, metalmap: "/maps/Made/metalmap.png" });
    expect(info).toEqual({
      ...light,
      maxMetal: "0.1",
      extractorRadius: "100",
    });
  });
});
