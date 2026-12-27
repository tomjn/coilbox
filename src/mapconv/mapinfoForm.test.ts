import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rgbToHex } from "../play/participants";
import {
  defaultMapinfoDraft,
  fromMapinfoForm,
  hexToRgb,
  readSavedMapinfo,
  toMapinfoForm,
  withFormAppearance,
} from "./mapinfoForm";

describe("toMapinfoForm", () => {
  it("sends nothing for an untouched form", () => {
    expect(toMapinfoForm(defaultMapinfoDraft)).toEqual({
      name: undefined,
      shortname: undefined,
      description: undefined,
      author: undefined,
      version: undefined,
      skyColor: undefined,
      fogColor: undefined,
      sunColor: undefined,
      sunDir: undefined,
      groundAmbientColor: undefined,
      groundDiffuseColor: undefined,
      waterSurfaceColor: undefined,
      waterSurfaceAlpha: undefined,
      terrainHardness: undefined,
      startPositions: undefined,
    });
  });

  it("trims text and parses numbers", () => {
    const form = toMapinfoForm({
      ...defaultMapinfoDraft,
      name: "  My map ",
      waterSurfaceAlpha: "0.4",
      terrainHardness: "2",
    });
    expect(form.name).toBe("My map");
    expect(form.waterSurfaceAlpha).toBe(0.4);
    expect(form.terrainHardness).toBe(2);
  });

  it("keeps a slot for a start position with a missing or invalid coordinate", () => {
    const draft = {
      ...defaultMapinfoDraft,
      startRows: [
        { x: "512", z: "" },
        { x: "abc", z: "5" },
        { x: "512", z: "1024" },
      ],
    };
    expect(toMapinfoForm(draft).startPositions).toEqual([
      null,
      null,
      { x: 512, z: 1024 },
    ]);
  });

  it("tells no start positions from leaving them alone", () => {
    const form = (startRows: { x: string; z: string }[] | null) =>
      toMapinfoForm({ ...defaultMapinfoDraft, startRows });
    expect(form(null).startPositions).toBeUndefined();
    expect(form([]).startPositions).toEqual([]);
    expect(form([{ x: "1", z: "2" }]).startPositions).toEqual([{ x: 1, z: 2 }]);
  });

  it("keeps an emptied list of start rows as it was saved", () => {
    expect(readSavedMapinfo(undefined).startRows).toBeNull();
    expect(readSavedMapinfo({ startRows: [] }).startRows).toEqual([]);
    expect(readSavedMapinfo({ startRows: null }).startRows).toBeNull();
  });

  it("reads a draft saved before startRows existed", () => {
    expect(readSavedMapinfo({ startPositions: [] }).startRows).toBeNull();
    const old = readSavedMapinfo({
      name: "a",
      startPositions: [{ x: "1", z: "2" }],
    });
    expect(old).toMatchObject({ name: "a", startRows: [{ x: "1", z: "2" }] });
    expect(old).not.toHaveProperty("startPositions");
  });

  it("leaves out a water opacity below 0", () => {
    const alpha = (waterSurfaceAlpha: string) =>
      toMapinfoForm({ ...defaultMapinfoDraft, waterSurfaceAlpha })
        .waterSurfaceAlpha;
    expect(alpha("-1")).toBeUndefined();
    expect(alpha("0")).toBe(0);
    expect(alpha("1")).toBe(1);
    // The engine covers half of what is under water at 4.
    expect(alpha("4")).toBe(4);
  });

  it("sends a sun direction only when all three parts are numbers and not all zero", () => {
    const base = defaultMapinfoDraft;
    expect(toMapinfoForm({ ...base, sunDir: ["1", "", "2"] }).sunDir).toBe(
      undefined,
    );
    expect(toMapinfoForm({ ...base, sunDir: ["0", "0", "0"] }).sunDir).toBe(
      undefined,
    );
    expect(toMapinfoForm({ ...base, sunDir: ["0", "1", "2"] }).sunDir).toEqual([
      0, 1, 2,
    ]);
  });

  it("converts a picked colour to values in 0 to 1", () => {
    const form = toMapinfoForm({ ...defaultMapinfoDraft, skyColor: "#ff8000" });
    expect(form.skyColor).toEqual([1, 0.502, 0]);
  });
});

describe("toMapinfoForm gameplay, look and terrain fields", () => {
  const form = (p: Partial<typeof defaultMapinfoDraft>) =>
    toMapinfoForm({ ...defaultMapinfoDraft, ...p });

  it("parses the gameplay numbers and leaves out values the engine would clamp away", () => {
    const f = form({
      gravity: "90",
      tidalStrength: "12",
      maxMetal: "0.03",
      extractorRadius: "100",
      minWind: "2",
      maxWind: "30",
    });
    expect(f).toMatchObject({
      gravity: 90,
      tidalStrength: 12,
      maxMetal: 0.03,
      extractorRadius: 100,
      minWind: 2,
      maxWind: 30,
    });
    const bad = form({ gravity: "0", tidalStrength: "-1", maxWind: "x" });
    expect(bad.gravity).toBeUndefined();
    expect(bad.tidalStrength).toBeUndefined();
    expect(bad.maxWind).toBeUndefined();
  });

  it("tells a map default flag from on and off", () => {
    expect(form({}).voidWater).toBeUndefined();
    expect(form({ voidWater: "true" }).voidWater).toBe(true);
    expect(form({ notDeformable: "false" }).notDeformable).toBe(false);
    expect(form({ autoShowMetal: "false" }).autoShowMetal).toBe(false);
  });

  it("sends absorption only when all three parts are numbers of 0 or more", () => {
    expect(form({ waterAbsorb: ["0.1", "", "0.1"] }).waterAbsorb).toBe(
      undefined,
    );
    expect(form({ waterAbsorb: ["0.1", "-1", "0.1"] }).waterAbsorb).toBe(
      undefined,
    );
  });

  it("reads a draft saved while absorption was a colour", () => {
    expect(
      readSavedMapinfo({
        waterAbsorb: "#000000",
      } as unknown as Partial<typeof defaultMapinfoDraft>).waterAbsorb,
    ).toEqual(["", "", ""]);
  });

  it("sends the atmosphere, water and lighting fields", () => {
    const f = form({
      fogStart: "0.3",
      fogEnd: "0.9",
      cloudColor: "#ff0000",
      cloudDensity: "0.7",
      waterAbsorb: ["0.0074", "0.009", "0.0035"],
      waterBaseColor: "#ffffff",
      waterMinColor: "#00ff00",
      waterPlaneColor: "#0000ff",
      waterDamage: "4",
      groundSpecularColor: "#ff0000",
      groundShadowDensity: "0.5",
      unitAmbientColor: "#ff0000",
      unitDiffuseColor: "#00ff00",
      unitSpecularColor: "#0000ff",
      unitShadowDensity: "0.6",
    });
    expect(f).toMatchObject({
      fogStart: 0.3,
      fogEnd: 0.9,
      cloudColor: [1, 0, 0],
      cloudDensity: 0.7,
      // Kept to the thousandth, finer than a colour picker could hold.
      waterAbsorb: [0.0074, 0.009, 0.0035],
      waterBaseColor: [1, 1, 1],
      waterMinColor: [0, 1, 0],
      waterPlaneColor: [0, 0, 1],
      waterDamage: 4,
      groundSpecularColor: [1, 0, 0],
      groundShadowDensity: 0.5,
      unitAmbientColor: [1, 0, 0],
      unitDiffuseColor: [0, 1, 0],
      unitSpecularColor: [0, 0, 1],
      unitShadowDensity: 0.6,
    });
    expect(
      form({ groundShadowDensity: "2" }).groundShadowDensity,
    ).toBeUndefined();
    expect(form({ unitShadowDensity: "-1" }).unitShadowDensity).toBeUndefined();
  });

  it("sends terrain types by index and drops rows with no valid index", () => {
    const row = {
      index: "7",
      name: " Mud ",
      hardness: "3",
      receiveTracks: "false",
      tank: "0.5",
      kbot: "",
      hover: "x",
      ship: "0",
    };
    const draft = {
      ...defaultMapinfoDraft,
      terrainRows: [
        row,
        { ...row, index: "" },
        { ...row, index: "256" },
        { ...row, index: "1.5" },
        { ...row, index: "255", name: "", hardness: "0", receiveTracks: "" },
      ],
    };
    expect(toMapinfoForm(draft).terrainTypes).toEqual([
      {
        index: 7,
        name: "Mud",
        hardness: 3,
        receiveTracks: false,
        tank: 0.5,
        kbot: undefined,
        hover: undefined,
        ship: 0,
      },
      {
        index: 255,
        name: undefined,
        hardness: undefined,
        receiveTracks: undefined,
        tank: 0.5,
        kbot: undefined,
        hover: undefined,
        ship: 0,
      },
    ]);
  });

  it("leaves terrain types alone when the page has no opinion", () => {
    expect(form({ terrainRows: null }).terrainTypes).toBeUndefined();
    expect(form({ terrainRows: [] }).terrainTypes).toEqual([]);
  });

  it("loads a draft saved before these fields existed with their defaults", () => {
    const old = readSavedMapinfo({ name: "a", skyColor: "#112233" });
    expect(old.gravity).toBe("");
    expect(old.voidWater).toBe("");
    expect(old.terrainRows).toBeNull();
    expect(old.skyColor).toBe("#112233");
  });
});

describe("withFormAppearance", () => {
  it("returns the map's own look when it has water and the form sets nothing", () => {
    const app = {
      waterColor: [0.2, 0.2, 0.2] as [number, number, number],
      waterAlpha: 0.9,
    };
    expect(withFormAppearance(app, toMapinfoForm(defaultMapinfoDraft))).toBe(
      app,
    );
  });

  it("draws the water the written map has when the fields are blank", () => {
    // Read from the writer itself, so the two cannot drift.
    const writer = readFileSync(
      "crates/tauri-plugin-coilbox-mapconv/src/mapinfo_write.rs",
      "utf8",
    );
    const colour = writer.match(/\("surfaceColor", rgb\(\[([^\]]+)\]\)\)/);
    const alpha = writer.match(/\("surfaceAlpha", Val::Num\(([^)]+)\)\)/);
    const written = {
      waterColor: colour?.[1].split(",").map(Number),
      waterAlpha: Number(alpha?.[1]),
    };
    const blank = toMapinfoForm(defaultMapinfoDraft);
    expect(withFormAppearance(null, blank)).toEqual(written);
    expect(withFormAppearance({ author: "kept" }, blank)).toEqual({
      author: "kept",
      ...written,
    });
  });

  it("lets every form field with a preview counterpart override the map", () => {
    const app = {
      waterAbsorb: [0.5, 0.5, 0.5] as [number, number, number],
      waterColor: [0.2, 0.2, 0.2] as [number, number, number],
      voidWater: false,
      extractorRadius: 500,
      author: "kept",
    };
    const out = withFormAppearance(app, {
      waterAbsorb: [0, 0, 0],
      waterBaseColor: [0.1, 0.1, 0.1],
      waterMinColor: [0.2, 0.2, 0.2],
      waterPlaneColor: [0, 0.4, 0],
      cloudColor: [1, 0, 0],
      cloudDensity: 0.9,
      voidWater: true,
      groundSpecularColor: [0.3, 0.3, 0.3],
      groundShadowDensity: 0.4,
      extractorRadius: 100,
    });
    expect(out).toEqual({
      author: "kept",
      waterAbsorb: [0, 0, 0],
      waterBaseColor: [0.1, 0.1, 0.1],
      waterMinColor: [0.2, 0.2, 0.2],
      waterPlaneColor: [0, 0.4, 0],
      // The plane colour does not touch the merged water colour.
      waterColor: [0.2, 0.2, 0.2],
      waterAlpha: 0.55,
      cloudColor: [1, 0, 0],
      cloudDensity: 0.9,
      voidWater: true,
      groundSpecularColor: [0.3, 0.3, 0.3],
      groundShadowDensity: 0.4,
      extractorRadius: 100,
    });
  });

  it("keeps an explicit off switch for void water", () => {
    const out = withFormAppearance({ voidWater: true }, { voidWater: false });
    expect(out?.voidWater).toBe(false);
  });
});

describe("colour conversion", () => {
  it("round trips the engine's default sky colour to within one step", () => {
    expect(rgbToHex([0.1, 0.15, 0.7])).toBe("#1a26b3");
    expect(hexToRgb("#1a26b3")).toEqual([0.102, 0.149, 0.702]);
  });

  it("rejects text that is not a hex colour", () => {
    expect(hexToRgb("")).toBeUndefined();
    expect(hexToRgb("red")).toBeUndefined();
  });
});

describe("fromMapinfoForm", () => {
  it("gives back the values it was given", () => {
    const form = {
      name: "Fixture",
      sunDir: [-0.5, 0.53, -0.79] as [number, number, number],
      skyColor: [0, 0.502, 1] as [number, number, number],
      waterAbsorb: [0.003, 0.004, 0.005] as [number, number, number],
      gravity: 130,
      voidWater: false,
      startPositions: [{ x: 1.5, z: 2 }, null],
      terrainTypes: [{ index: 0, hardness: 1.5, receiveTracks: true }],
    };
    expect(toMapinfoForm(fromMapinfoForm(form))).toEqual(form);
  });

  it("is an empty draft for a folder with no mapinfo.lua", () => {
    expect(fromMapinfoForm(null)).toEqual(defaultMapinfoDraft);
  });
});
