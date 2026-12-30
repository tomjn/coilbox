import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MapFeature } from "./mapDoc";
import { facesSideways, splitFeatures } from "./turnedFeatures";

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
  ]);
const split = (...features: MapFeature[]) =>
  splitFeatures(features, "/out", "/proj", types);

beforeEach(() => {
  m.left.mockReset();
  m.left.mockResolvedValue({ places: [], scripts: [] });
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
      wrong: [],
      why: null,
    });
  });

  it("reads nothing where none is turned", async () => {
    const read = vi.fn();
    const all = [feature("fence", 180)];
    const { inFile } = await splitFeatures(all, "/out", "/proj", read);
    expect(inFile).toBe(all);
    expect(read).not.toHaveBeenCalled();
    expect(m.left).not.toHaveBeenCalled();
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
