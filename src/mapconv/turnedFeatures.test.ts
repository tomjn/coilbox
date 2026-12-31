import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MapFeature } from "./mapDoc";
import { facesSideways, splitFeatures, ventsOf } from "./turnedFeatures";

const m = vi.hoisted(() => ({ left: vi.fn() }));
vi.mock("./bindings", () => ({ mcResizeLeft: m.left }));

/** One step of the engine's heading, in degrees. */
const STEP = 360 / 65536;

const feature = (name: string, rot: number): MapFeature => ({
  name,
  x: 1,
  z: 2,
  rot,
});
const type = (
  name: string,
  footprintX: number,
  footprintZ: number,
  blocking = true,
) => [name, { name, footprintX, footprintZ, blocking }] as const;
const types = async () =>
  new Map([
    type("fence", 8, 2),
    type("rock", 3, 3),
    type("shadow", 8, 2, false),
    // The engine cuts a side to a whole number.
    type("nearly", 2.9, 2),
    [
      "steam",
      {
        ...{ name: "steam", footprintX: 1, footprintZ: 1 },
        ...{ blocking: false, geoThermal: true },
      },
    ],
    type("geoventless", 1, 1),
  ]);
const split = (...features: MapFeature[]) =>
  splitFeatures(features, "/out", "/proj", types);

beforeEach(() => {
  m.left.mockReset();
  m.left.mockResolvedValue({ places: [], scripts: [], runsGaia: false });
});

describe("facesSideways", () => {
  // `GetFacingFromHeading`: 8192 and -24576 are sideways, 24576 and -8192 are not.
  it.each([
    [0, false],
    [45 - STEP, false],
    [45, true],
    [90, true],
    [135 - STEP, true],
    [135, false],
    [180, false],
    [225 - STEP, false],
    [225, true],
    [270, true],
    [315 - STEP, true],
    [315, false],
    [360, false],
    [-90, true],
    [-45, false],
    [-135, true],
    [450, true],
  ])("answers for %f degrees as the engine does", (rot, sideways) => {
    expect(facesSideways(rot)).toBe(sideways);
  });
});

describe("splitFeatures", () => {
  it("leaves to Lua the long ones that block and are turned", async () => {
    const turned = feature("Fence", 90);
    const straight = feature("fence", 0);
    const rest = ["rock", "shadow", "nearly", "unknown"].map((name) =>
      feature(name, 90),
    );
    expect(await split(straight, turned, ...rest)).toEqual({
      inFile: [straight, ...rest],
      withLua: [turned],
      ...{ vents: [], runsGaia: false },
      wrong: [],
      why: null,
    });
  });

  it("keeps the same list where none is turned and none is a vent", async () => {
    const all = [feature("fence", 180), feature("rock", 90)];
    const { inFile, vents } = await split(...all);
    expect(inFile).toEqual(all);
    expect(vents).toEqual([]);
    expect(m.left).not.toHaveBeenCalled();
  });

  it("does not read the types for the engine's own vents", async () => {
    const read = vi.fn();
    const all = [feature("GeoVent", 0)];
    const { vents } = await splitFeatures(all, "/out", "/proj", read);
    expect(vents).toEqual(all);
    expect(read).not.toHaveBeenCalled();
  });

  it("leaves the vents to Lua beside a turned one, in the order they were in", async () => {
    const all = [
      feature("GeoVent", 0),
      feature("rock", 0),
      feature("fence", 90),
      feature("Steam", 30),
    ];
    const { inFile, withLua, vents } = await split(...all);
    expect(inFile).toEqual([all[1]]);
    expect(withLua).toEqual([all[0], all[2], all[3]]);
    expect(vents).toEqual([]);
  });

  it("leaves the pieces of indoor maps to Lua, whichever way they face", async () => {
    const all = [feature("rock", 0), feature("Cbi_wall_plain_a", 0)];
    const { inFile, withLua } = await split(...all);
    expect(inFile).toEqual([all[0]]);
    expect(withLua).toEqual([all[1]]);
  });

  it("keeps vents in the map file where none is turned, and names them for Compile", async () => {
    m.left.mockResolvedValue({ places: [], scripts: [], runsGaia: true });
    const all = [feature("rock", 0), feature("GeoVent", 0)];
    const { inFile, withLua, vents, runsGaia } = await split(...all);
    expect(inFile).toEqual(all);
    expect(withLua).toEqual([]);
    expect(vents).toEqual([all[1]]);
    expect(runsGaia).toBe(true);
  });

  it("offers Compile no vents where the author's file is in the way", async () => {
    m.left.mockResolvedValue({
      places: [],
      scripts: ["LuaGaia/main.lua"],
      runsGaia: true,
    });
    const all = [feature("GeoVent", 0), feature("fence", 90)];
    const { inFile, vents, why } = await split(...all);
    expect(inFile).toEqual(all);
    expect(vents).toEqual([]);
    expect(why).toContain("LuaGaia/main.lua");
  });

  it.each([
    ["mapconfig/featureplacer/config.lua", "places"],
    ["luagaia/Main.lua", "scripts"],
  ])("keeps all in the map file beside the author's %s", async (file, kind) => {
    m.left.mockResolvedValue({ places: [], scripts: [], [kind]: [file] });
    const all = [feature("fence", 90), feature("rock", 0)];
    const { inFile, withLua, wrong, why } = await split(...all);
    expect(inFile).toEqual(all);
    expect(withLua).toEqual([]);
    expect(wrong).toEqual([all[0]]);
    expect(why).toContain(file);
  });

  it("does not mind the author's start boxes, gadgets or rules", async () => {
    m.left.mockResolvedValue({
      places: ["mapconfig/map_startboxes.lua"],
      scripts: ["LuaGaia/Gadgets/lava.lua", "LuaRules/main.lua"],
    });
    expect((await split(feature("fence", 90))).withLua).toHaveLength(1);
  });

  it("keeps all in the map file where the map's folder cannot be read", async () => {
    m.left.mockRejectedValue(new Error("no such drive"));
    const { withLua, why } = await split(feature("fence", 90));
    expect(withLua).toEqual([]);
    expect(why).toBe("no such drive");
  });
});

describe("ventsOf", () => {
  it("goes by the definition, and by the name where there is none", async () => {
    const all = ["Steam", "geoventless", "GeoVent", "geovent2", "rock"].map(
      (name) => feature(name, 0),
    );
    expect(ventsOf(all, await types()).map((f) => f.name)).toEqual([
      "Steam",
      "GeoVent",
      "geovent2",
    ]);
  });
});
