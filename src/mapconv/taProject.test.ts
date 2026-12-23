import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import { parseMapDoc, serializeMapDoc } from "./mapDoc";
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
  starts: [],
  spots: [],
  vents: [],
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
  sunDir: ["-1", "1", "0"],
  groundAmbientColor: "#d9d9d9",
  groundDiffuseColor: "#595959",
  groundShadowDensity: "0.3",
  groundSpecularColor: "#000000",
};

describe("taMapDoc", () => {
  it("holds the spots and vents, and reads back", () => {
    const doc = taMapDoc({
      ...bare,
      spots: [{ x: 184, z: 344, metal: 2.007 }],
      vents: [{ x: 664, z: 152 }],
    });
    if (!doc) throw new Error("no document");
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
    expect(doc.metalSpots).toEqual([{ x: 184, z: 344, metal: 2.007 }]);
    expect(doc.features).toEqual([{ x: 664, z: 152, name: "GeoVent", rot: 0 }]);
  });

  it("is not made for a map with neither", () => {
    expect(taMapDoc(bare)).toBeNull();
  });
});

describe("taMapinfo", () => {
  it("lights a dry map from the west and leaves its water alone", () => {
    expect(taMapinfo(bare)).toEqual(light);
  });

  /** The `water` settings a map's info writes from Other settings. */
  const waterOther = (info: Partial<MapinfoDraft>) =>
    Object.fromEntries(
      toSettingEdits(info.other ?? []).map(({ path, value }) => {
        expect(path[0]).toBe("water");
        return [path[1], value];
      }),
    );

  it("tints the sea with the colour the art had, with no white haze", () => {
    const info = taMapinfo({
      ...bare,
      planet: "Red Planet",
      water: { colour: [67, 31, 99], lava: false, damage: null },
    });
    expect(info).toMatchObject({
      waterSurfaceColor: "#a84ef8",
      waterSurfaceAlpha: "6",
      waterPlaneColor: "#431f63",
      waterBaseColor: "#7519ff",
      waterMinColor: "#7519ff",
      waterAbsorb: ["0", "0", "0"],
    });
    expect(info.waterDamage).toBeUndefined();
    expect(waterOther(info)).toEqual({
      ambientFactor: 0,
      fresnelMin: 0.05,
      fresnelMax: 0.5,
      causticsStrength: 0.02,
      diffuseColor: [0.677, 0.313, 1],
    });
    expect(toMapinfoForm({ ...defaultMapinfoDraft, ...info })).toMatchObject({
      sunDir: [-1, 1, 0],
      groundShadowDensity: 0.3,
    });
  });

  it("shows lava's own art with no reflection or highlights", () => {
    const info = taMapinfo({
      ...bare,
      planet: "Lava",
      water: { colour: [200, 60, 0], lava: true, damage: 100 },
    });
    expect(info).toMatchObject({
      waterSurfaceColor: "#ff4d00",
      waterSurfaceAlpha: "0",
      waterBaseColor: "#ffffff",
      waterMinColor: "#ffffff",
      waterAbsorb: ["0", "0", "0"],
      waterDamage: "100",
    });
    expect(waterOther(info)).toEqual({
      ambientFactor: 0,
      diffuseFactor: 0,
      specularFactor: 0,
      fresnelMin: 0,
      fresnelMax: 0,
      causticsStrength: 0,
      shoreWaves: false,
    });
  });

  it("keeps a little reflection on Slate's pools, which are not hot", () => {
    const info = taMapinfo({
      ...bare,
      planet: "Slate",
      water: { colour: [220, 235, 245], lava: true, damage: 100 },
    });
    expect(info.waterBaseColor).toBe("#ffffff");
    expect(waterOther(info)).toMatchObject({ fresnelMin: 0.05 });
    expect(waterOther(info).shoreWaves).toBeUndefined();
  });

  it("copes with water painted black", () => {
    const info = taMapinfo({
      ...bare,
      water: { colour: [0, 0, 0], lava: false, damage: null },
    });
    expect(info.waterSurfaceColor).toBe("#000000");
  });

  it("keeps the hue of a sea too bright for the colour field", () => {
    const info = taMapinfo({
      ...bare,
      planet: "Green Planet",
      water: { colour: [51, 102, 204], lava: false, damage: null },
    });
    expect(info.waterSurfaceColor).toBe("#4080ff");
    expect(
      toMapinfoForm({ ...defaultMapinfoDraft, ...info }).waterSurfaceAlpha,
    ).toBe(6);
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
    skyColor: [0.11, 0.11, 0.039],
    fogColor: [0.235, 0.243, 0.137],
    cloudColor: [0.816, 0.573, 0.227],
    cloudDensity: 0.5,
    fogStart: 0.6,
    fogEnd: undefined,
  };

  it("gives a lava world the amber cloud and olive sky of Barathrum", () => {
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

  it("gives Core Prime and Rougpelt the skies of the game's own pictures", () => {
    expect(skyOf({ planet: "Metal" })).toMatchObject({
      skyColor: [0.016, 0.012, 0.047],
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
      water: { colour: [220, 235, 245], lava: true, damage: 100 },
    });
    expect(slate).toEqual({
      skyColor: [0.263, 0.353, 0.416],
      fogColor: [0.541, 0.608, 0.651],
      cloudColor: [0.463, 0.51, 0.541],
      cloudDensity: 0.55,
      fogStart: 0.6,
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
      spots: [{ x: 184, z: 344, metal: 2.007 }],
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
