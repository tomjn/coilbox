import { describe, expect, it } from "vitest";
import type { GalaxyDoc, GalaxyNode } from "../model";
import type { PlanetId } from "../planets";
import { layoutLevelledMap } from "./levelledMap";
import { type HeightGrid, layoutStrategicMap } from "./terrain";

const node = (
  id: string,
  pos: [number, number],
  extra: Partial<GalaxyNode> = {},
): GalaxyNode =>
  ({
    id,
    name: id,
    pos,
    owner: "neutral",
    difficulty: 1,
    ...extra,
  }) as GalaxyNode;

const nodes = [
  node("a", [20, 20], { kind: "capital" }),
  node("b", [70, 25]),
  node("c", [45, 70]),
  node("d", [80, 80]),
];
const links: [string, string][] = [
  ["a", "b"],
  ["b", "c"],
  ["c", "d"],
  ["a", "c"],
];
const doc = {
  id: "map-1",
  factions: [],
  nodes,
  links,
  terrain: { width: 100, height: 100, heightScale: 10 },
} as unknown as GalaxyDoc;
const galaxyDoc = { ...doc, terrain: undefined } as unknown as GalaxyDoc;

// Slopes up in x and stays above sea level, so every town has dry land.
const SIDE = 101;
const slope: HeightGrid = {
  data: Float32Array.from(
    { length: SIDE * SIDE },
    (_, k) => 0.3 + 0.4 * ((k % SIDE) / (SIDE - 1)),
  ),
  width: SIDE,
  height: SIDE,
};

const opts = {
  maxSegments: 256,
  drawTowns: true,
  routeRivers: false,
  skip: new Set<number>(),
};

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} is missing`);
  return value;
}

describe("layoutLevelledMap", () => {
  it("stands a town on level ground", () => {
    const map = layoutLevelledMap(doc, slope, undefined, opts);
    const t = must(map.towns?.[0], "the first town");
    const surface = must(map.layout.surface, "the surface");
    const h = (dx: number) => surface.groundHeightAtWorld(t.x + dx, t.z);
    expect(h(t.radius * 0.5)).toBeCloseTo(h(-t.radius * 0.5), 3);
  });

  it("leaves a skipped location's ground as it was", () => {
    const raw = must(
      layoutStrategicMap(doc, slope, 256).surface,
      "the raw surface",
    );
    const map = layoutLevelledMap(doc, slope, undefined, {
      ...opts,
      skip: new Set([0]),
    });
    const t = must(
      map.towns?.find((town) => town.node === 0),
      "the town on node 0",
    );
    expect(
      must(map.layout.surface, "the surface").groundHeightAtWorld(t.x + 1, t.z),
    ).toBe(raw.groundHeightAtWorld(t.x + 1, t.z));
    const levelled = layoutLevelledMap(doc, slope, undefined, {
      ...opts,
      skip: new Set<number>(),
    });
    expect(
      must(levelled.layout.surface, "the levelled surface").groundHeightAtWorld(
        t.x + 1,
        t.z,
      ),
    ).not.toBe(raw.groundHeightAtWorld(t.x + 1, t.z));
  });

  it("hands the same heights on when no towns are drawn", () => {
    const map = layoutLevelledMap(doc, slope, undefined, {
      ...opts,
      drawTowns: false,
    });
    expect(map.heights).toBe(slope);
    expect(map.towns).toBeUndefined();
  });

  it("levels a map with no extension and does not throw", () => {
    expect(() => layoutLevelledMap(doc, slope, undefined, opts)).not.toThrow();
  });

  describe("ferry terminals", () => {
    // Land either side of a wide channel of sea, with a crossing over it.
    const channelDoc = {
      id: "map-2",
      factions: [],
      nodes: [node("a", [10, 50], { kind: "capital" }), node("b", [90, 50])],
      links: [["a", "b"]],
      linkKinds: [["a", "b", "crossing"]],
      terrain: {
        width: 100,
        height: 100,
        heightScale: 10,
        heightmap: "generated:test",
      },
    } as unknown as GalaxyDoc;
    const channel: HeightGrid = {
      data: Float32Array.from({ length: SIDE * SIDE }, (_, k) => {
        const x = (k % SIDE) / (SIDE - 1);
        return x > 0.25 && x < 0.75 ? 0 : 0.5;
      }),
      width: SIDE,
      height: SIDE,
    };
    const piersOn = (planet: PlanetId) =>
      layoutLevelledMap(channelDoc, channel, undefined, { ...opts, planet })
        .piers;

    it("puts a pair at the ends of a long crossing on a planet with a water sea", () => {
      expect(piersOn("temperate")).toHaveLength(2);
    });

    it("puts none on Mars, which has no water", () => {
      expect(piersOn("red")).toEqual([]);
    });

    it("puts none on an acid sea", () => {
      expect(piersOn("acid")).toEqual([]);
    });

    it("puts none on a lava sea", () => {
      expect(piersOn("volcanic")).toEqual([]);
    });
  });

  it("lays a map with no terrain out as before", () => {
    const map = layoutLevelledMap(galaxyDoc, undefined, undefined, opts);
    expect(map.layout.surface).toBeUndefined();
    expect(map.plan).toBeUndefined();
  });
});
