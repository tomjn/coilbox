import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import { parseMapDoc, placedMarks, serializeMapDoc } from "./mapDoc";
import {
  defaultMapinfoDraft,
  type MapinfoDraft,
  toMapinfoForm,
} from "./mapinfoForm";
import { toSettingEdits } from "./mapinfoSettings";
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
  space: false,
  skyBox: null,
  starts: [],
  spots: [],
  vents: [],
  groundMarks: [],
  markPictures: {},
  painted: {},
  moved: [],
  unreadMarks: 0,
  unreadModels: [],
  noFlames: false,
  gravity: null,
  tidalStrength: null,
  minWind: null,
  maxWind: null,
  metalmap: null,
  typemap: null,
  shinemap: null,
  void: false,
  water: null,
  dropped: 0,
};

const light = {
  sunDir: ["-0.4", "1", "0.3"],
  groundAmbientColor: "#bababa",
  groundDiffuseColor: "#8a8a8a",
  groundShadowDensity: "1",
  groundSpecularColor: "#000000",
  fogStart: "10",
  fogEnd: "11",
};

/** What a map that names no world has, over `light`. */
const green = {
  skyColor: "#2c6cc0",
  fogColor: "#aec4d2",
  cloudColor: "#d8dcde",
  cloudDensity: "0.45",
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

  it("moves scenery with the ground the import raised under it", () => {
    const doc = taMapDoc(
      {
        ...bare,
        moved: [
          { x: 100, z: 200, by: 11.5 },
          { x: 10, z: 20, by: -4 },
        ],
        painted: { ta_scar: { picture: "ta_scar", x: 2, z: -3 } },
      },
      [
        { name: "ta_scar", x: 100, z: 200, rot: 0 },
        { name: "ta_kelp", x: 10, z: 20, rot: 0 },
        { name: "ta_kelp", x: 10, z: 21, rot: 0 },
      ],
    );
    expect(doc?.features.map((f) => f.z)).toEqual([16, 21]);
    expect(doc?.groundMarks).toEqual([
      { picture: "ta_scar", x: 102, z: 208.5 },
    ]);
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
    expect(taMapinfo(bare)).toEqual({ ...light, ...green });
  });

  /** The `water` settings a map's info writes from Other settings. */
  const waterOther = (info: Partial<MapinfoDraft>) =>
    Object.fromEntries(
      toSettingEdits(info.other ?? []).map(({ path, value }) => {
        expect(path[0]).toBe("water");
        return [path[1], value];
      }),
    );

  /**
   * How bright the engine draws land, where 1 is as the art is (`GetShadeInt` in
   * `SMFFragProg.glsl`). `normal` is the way the ground faces, and `shadow` is 1 in
   * full shadow.
   */
  const drawn = (normal: [number, number, number], shadow = 0) => {
    const form = toMapinfoForm({ ...defaultMapinfoDraft, ...taMapinfo(bare) });
    const [ambient] = form.groundAmbientColor ?? [0];
    const [diffuse] = form.groundDiffuseColor ?? [0];
    const sun = form.sunDir ?? [0, 1, 0];
    const dot = sun.reduce((sum, part, i) => sum + part * normal[i], 0);
    const cosine = Math.max(
      dot / Math.hypot(...sun) / Math.hypot(...normal),
      0,
    );
    const lit = 1 - (form.groundShadowDensity ?? 0) * shadow;
    return ((ambient + diffuse * cosine * lit) * 210) / 255;
  };

  it("draws level ground as bright as TA's art", () => {
    expect(drawn([0, 1, 0])).toBeCloseTo(1, 2);
  });

  it("casts a shadow about as dark as TA's", () => {
    // Measured from 0.46 to 0.64 in Open Annihilation.
    expect(drawn([0, 1, 0], 1)).toBeGreaterThan(0.45);
    expect(drawn([0, 1, 0], 1)).toBeLessThan(0.62);
  });

  it("does not blacken a slope of 45 degrees that faces away from the sun", () => {
    expect(drawn([0.8, 1, -0.6])).toBeGreaterThan(0.7);
  });

  const sea: NonNullable<TaImported["water"]> = {
    colour: [54, 42, 105],
    tint: [0, 28, 92],
    base: [2.4286, 1.6191, 1.3647],
    alpha: 4,
    lava: false,
    damage: null,
  };

  it.each([
    ["Red Planet", sea, "#0820b0"],
    ["Lava", { ...sea, lava: true, damage: 100 }, "#9c32c9"],
  ])("gives %s water that only tints", (planet, water, plane) => {
    const info = taMapinfo({ ...bare, planet, water });
    const form = toMapinfoForm({ ...defaultMapinfoDraft, ...info });
    expect(info.waterPlaneColor).toBe(plane);
    expect(form.waterSurfaceAlpha).toBe(4);
    expect(form.waterDamage).toBe(water.damage ?? undefined);
    // Other settings hold what these fields cannot.
    expect(info.waterSurfaceColor).toBeUndefined();
    expect(info.waterBaseColor).toBeUndefined();
    expect(waterOther(info)).toEqual({
      ambientFactor: 0,
      diffuseFactor: 0,
      specularFactor: 0,
      causticsStrength: 0,
      fresnelMin: 0,
      fresnelMax: 0,
      shoreWaves: false,
      normalTexture: "flat_water.png",
      numTiles: 1,
      surfaceColor: [0, 0.2745, 0.902],
      baseColor: [2.4286, 1.6191, 1.3647],
    });
  });

  it("names the picture of the sky beside the water's settings", () => {
    const info = taMapinfo({ ...bare, skyBox: "space.dds", water: sea });
    expect(info.other).toContainEqual({
      path: ["atmosphere", "skyBox"],
      kind: "text",
      raw: "space.dds",
    });
    expect(info.other?.length).toBeGreaterThan(5);
    // No fog to allow for past the map's edge.
    expect(info.waterPlaneColor).toBe("#6c3876");
    expect(taMapinfo({ ...bare, skyBox: "space.dds" }).other).toHaveLength(1);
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
    // Nor have fog. The engine draws nothing past 1.
    expect(fogStart).toBeGreaterThan(1);
    expect(fogEnd).toBeGreaterThan(fogStart ?? 0);
    return { skyColor, fogColor, cloudColor, cloudDensity };
  };
  const lavaSky = {
    skyColor: [0.11, 0.11, 0.039],
    fogColor: [0.235, 0.243, 0.137],
    cloudColor: [0.816, 0.573, 0.227],
    cloudDensity: 0.5,
  };

  it("gives a lava world the amber cloud and olive sky of Barathrum", () => {
    expect(skyOf({ planet: "Lava" })).toEqual(lavaSky);
    // A map that names no world is one by its lava.
    expect(skyOf({ water: { ...sea, lava: true } })).toEqual(lavaSky);
  });

  it("gives a moon a black sky with no cloud", () => {
    expect(skyOf({ planet: "Lunar" })).toEqual({
      skyColor: [0, 0, 0.016],
      fogColor: [0.047, 0.047, 0.063],
      cloudColor: [0, 0, 0],
      cloudDensity: 0,
    });
  });

  it("gives Core Prime and Rougpelt the skies of the game's own pictures", () => {
    expect(skyOf({ planet: "Metal" })).toMatchObject({
      skyColor: [0, 0, 0.016],
      cloudDensity: 0,
    });
    expect(skyOf({ planet: "Red Planet" })).toMatchObject({
      skyColor: [0.353, 0.188, 0.878],
      fogColor: [0.816, 0.314, 0.235],
      cloudColor: [1, 0.604, 0.282],
    });
  });

  it("goes by the world's name before its lava, which Slate has too", () => {
    const slate = skyOf({
      planet: "Slate",
      water: { ...sea, lava: true },
    });
    expect(slate).toEqual({
      skyColor: [0.263, 0.353, 0.416],
      fogColor: [0.541, 0.608, 0.651],
      cloudColor: [0.463, 0.51, 0.541],
      cloudDensity: 0.55,
    });
  });

  it("gives each kingdom of TA: Kingdoms a sky of its own", () => {
    const skies = ["aramon", "taros", "veruna", "zhon"].map((planet) =>
      skyOf({ kingdoms: true, planet }),
    );
    expect(new Set(skies.map((sky) => String(sky.skyColor))).size).toBe(4);
    for (const sky of skies) {
      expect(sky.skyColor && sky.fogColor && sky.cloudColor).toBeDefined();
    }
    // No blue sky over lava, whoever's land it is.
    const water = { ...sea, lava: true };
    expect(skyOf({ kingdoms: true, planet: "aramon", water })).toEqual(lavaSky);
  });

  it("takes a map that names no world it knows for the green one", () => {
    const empyrrean = skyOf({ planet: "Green Planet" });
    expect(empyrrean.skyColor).toEqual([0.173, 0.424, 0.753]);
    expect(skyOf({ planet: "Cheese" })).toEqual(empyrrean);
    expect(skyOf({ water: sea })).toEqual(empyrrean);
  });

  it("gives a space map a black sky, unless it names its world", () => {
    const lunar = skyOf({ planet: "Lunar" });
    expect(skyOf({ space: true })).toEqual(lunar);
    expect(skyOf({ planet: "Cheese", space: true })).toEqual(lunar);
    expect(skyOf({ planet: "Desert", space: true })).toEqual(
      skyOf({ planet: "Desert" }),
    );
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
      void: true,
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

  it("lets only aircraft over lava, and anything into acid", () => {
    const types = (over: Partial<TaImported>) =>
      toMapinfoForm({
        ...defaultMapinfoDraft,
        ...taMapinfo({ ...bare, ...over }),
      }).terrainTypes;
    const none = { tank: 0, kbot: 0, hover: 0, ship: 0 };
    const typemap = "/maps/Made/typemap.png";
    const lava = { ...sea, lava: true, damage: 100 };
    expect(types({ typemap, water: lava })).toMatchObject([
      { index: 2, name: "Lava", ...none },
    ]);
    expect(types({ typemap, planet: "Slate", water: lava })).toMatchObject([
      { index: 2, name: "Cloud", ...none },
    ]);
    expect(types({ typemap, void: true, water: lava })).toMatchObject([
      { index: 1, name: "Void", ...none },
      { index: 2, name: "Lava", ...none },
    ]);
    expect(types({ water: { ...sea, damage: 6 } })).toBeUndefined();
  });

  it("gives metal ground a lower maxMetal", () => {
    const info = taMapinfo({ ...bare, metalmap: "/maps/Made/metalmap.png" });
    expect(info).toEqual({
      ...light,
      ...green,
      maxMetal: "0.073",
      extractorRadius: "100",
    });
  });
});
