import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigOption } from "@/content/bindings";
import {
  hasPlacementOption,
  mapMetalAtLaunch,
  withMapMetal,
  withMapMetalDefault,
} from "./mapMetal";
import { effectiveValue, isChanged, resetOptionValues } from "./modOptions";

const h = vi.hoisted(() => ({ game: vi.fn(), map: vi.fn() }));
vi.mock("@/content/config", () => ({
  primeGameInfo: (...args: unknown[]) => h.game(...args),
  primeMapInfo: (...args: unknown[]) => h.map(...args),
}));

const items = (...keys: string[]) => keys.map((key) => ({ key, name: key }));

/** As Splinter Faction 0.2.26 declares it. */
const placement = (over: Partial<ConfigOption> = {}): ConfigOption =>
  ({
    key: "placementalgo",
    name: "Placement Algorithm",
    type: "list",
    default: "stratified_random",
    listItems: items("stratified_random", "mirrored_group", "map_defined"),
    ...over,
  }) as ConfigOption;

const ROOMS = { hasRooms: true, hasMetal: true };
const CHOSEN = { a: "1", placementalgo: "map_defined" };

describe("withMapMetal", () => {
  it("asks for the map's own spots on a map with rooms and metal", () => {
    expect(withMapMetal({ a: "1" }, [placement()], ROOMS)).toEqual(CHOSEN);
  });

  it.each([
    ["without rooms", { hasRooms: false }],
    ["with rooms and no metal", { hasRooms: true, hasMetal: false }],
    ["whose metal could not be read", { hasRooms: true }],
    ["that could not be read", null],
  ])("adds nothing on a map %s", (_, map) => {
    const values = { a: "1" };
    expect(withMapMetal(values, [placement()], map)).toBe(values);
    const schema = [placement()];
    expect(withMapMetalDefault(schema, map)).toBe(schema);
  });

  it.each([
    ["without the option", []],
    [
      "whose option has no map_defined",
      [placement({ listItems: items("stratified_random") })],
    ],
    ["with a section of that name", [placement({ type: "section" })]],
  ])("adds nothing for a game %s", (_, schema) => {
    expect(withMapMetal({}, schema, ROOMS)).toEqual({});
    expect(withMapMetalDefault(schema, ROOMS)).toBe(schema);
    expect(hasPlacementOption(schema)).toBe(false);
  });

  it.each(["mirrored_group", "stratified_random"])(
    "keeps %s when somebody set it, which is the default for one of them",
    (value) => {
      const values = { placementalgo: value };
      expect(withMapMetal(values, [placement()], ROOMS)).toBe(values);
    },
  );

  it("adds nothing to a game that takes the map's spots anyway", () => {
    expect(
      withMapMetal({}, [placement({ default: "map_defined" })], ROOMS),
    ).toEqual({});
  });
});

describe("withMapMetalDefault", () => {
  it("shows the value the match starts with, and goes back to it", () => {
    const other = placement({ key: "other" });
    const schema = withMapMetalDefault([placement(), other], ROOMS);
    expect(effectiveValue(schema[0])).toBe("map_defined");
    expect(schema[1]).toBe(other);
    const values = { placementalgo: "stratified_random" };
    expect(isChanged(schema[0], values.placementalgo)).toBe(true);
    expect(resetOptionValues(schema, values)).toEqual({});
  });
});

describe("mapMetalAtLaunch", () => {
  const match = {
    enginePath: "/engine",
    dataDir: "/data",
    gameArchive: "sf.sdz",
    mapName: "Base 1",
  };

  beforeEach(() => {
    h.game.mockReset().mockResolvedValue({ options: [placement()] });
    h.map.mockReset().mockResolvedValue(ROOMS);
  });

  it("reads the game and the map of the match", async () => {
    expect(await mapMetalAtLaunch({ a: "1" }, match)).toEqual(CHOSEN);
    expect(h.game).toHaveBeenCalledWith("/engine", "/data", "sf.sdz");
    expect(h.map).toHaveBeenCalledWith("/engine", "/data", "Base 1");
  });

  it("does not read the map for a game without the option", async () => {
    h.game.mockResolvedValue({ options: [] });
    expect(await mapMetalAtLaunch({}, match)).toEqual({});
    expect(h.map).not.toHaveBeenCalled();
  });

  it("reads nothing when somebody set the option", async () => {
    const values = { placementalgo: "stratified_random" };
    expect(await mapMetalAtLaunch(values, match)).toBe(values);
    expect(h.game).not.toHaveBeenCalled();
  });

  it("leaves the options as they are when a read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.map.mockRejectedValue(new Error("unreadable"));
    expect(await mapMetalAtLaunch({ a: "1" }, match)).toEqual({ a: "1" });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
