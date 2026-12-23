import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import { parseMapDoc, serializeMapDoc } from "./mapDoc";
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
      sunDir: [-1, 1, 0],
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
