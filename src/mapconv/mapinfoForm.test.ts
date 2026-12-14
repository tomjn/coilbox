import { describe, expect, it } from "vitest";
import {
  countMapinfo,
  defaultMapinfoDraft,
  hexToRgb,
  readSavedMapinfo,
  rgbToHex,
  toMapinfoForm,
} from "./mapinfoForm";

describe("toMapinfoForm", () => {
  it("sends nothing for an untouched form", () => {
    expect(toMapinfoForm(defaultMapinfoDraft)).toEqual({
      name: undefined,
      shortname: undefined,
      description: undefined,
      author: undefined,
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
    expect(countMapinfo(defaultMapinfoDraft)).toBe(0);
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
    expect(countMapinfo(draft)).toBe(1);
    expect(countMapinfo(draft, ["startPositions"])).toBe(1);
    expect(countMapinfo(draft, ["name"])).toBe(0);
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

  it("leaves out a water opacity outside 0 to 1", () => {
    const alpha = (waterSurfaceAlpha: string) =>
      toMapinfoForm({ ...defaultMapinfoDraft, waterSurfaceAlpha })
        .waterSurfaceAlpha;
    expect(alpha("-1")).toBeUndefined();
    expect(alpha("2")).toBeUndefined();
    expect(alpha("0")).toBe(0);
    expect(alpha("1")).toBe(1);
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
    expect(countMapinfo({ ...defaultMapinfoDraft, skyColor: "#ff8000" })).toBe(
      1,
    );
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
