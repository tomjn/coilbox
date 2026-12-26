import { describe, expect, it, vi } from "vitest";
import { conquestIdentity, galaxyIdentity } from "../challenge/identity";
import {
  challengeSettingsFromGalaxy,
  decodeConquestChallenge,
  encodeConquestChallenge,
  galaxyFromChallenge,
} from "./challenge";
import { GENERATED_CITIES_IMAGE, generateCities } from "./cities";
import { terrainMarginPixels } from "./galaxy3d/terrain";
import type { TerrainPixels } from "./galaxy3d/terrainLoad";
import { type GenerateOptions, generateGalaxy } from "./generate";
import {
  drawsAsGalaxy,
  generatedTerrainPixels,
  generateMap,
  locationNoun,
  MAP_STYLE_OPTIONS,
  mapSkinFor,
  regenerateGalaxy,
} from "./mapStyle";
import {
  type GalaxyDoc,
  MAP_SKINS,
  type MapSkin,
  parseGalaxyJson,
} from "./model";
import { extendTerrain, TERRAIN_PIXELS } from "./terrainGen";
import {
  GENERATED_TERRITORIES_IMAGE,
  generatedTerrain,
  generatedTerrainWithMargin,
  generateTerritories,
} from "./territories";

// Wrap the land generators so one test can see the dispatch. Every other test
// gets the real generator.
vi.mock("./cities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./cities")>();
  return { ...actual, generateCities: vi.fn(actual.generateCities) };
});
vi.mock("./territories", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./territories")>();
  return { ...actual, generateTerritories: vi.fn(actual.generateTerritories) };
});

const maps = Array.from({ length: 12 }, (_, i) => ({
  name: `Map ${i}`,
  width: 4 + i,
  height: 4 + i,
}));

const base: GenerateOptions = {
  seed: 77,
  game: { shortname: "TG" },
  maps,
  nodeCount: 18,
  factionCount: 2,
  layout: "ring",
  id: "generated-77",
  title: "TG Conquest",
};

const NOW = "2026-01-01T00:00:00.000Z";
const LAND: MapSkin[] = ["cities", "territories"];

describe("generateMap", () => {
  it("offers every style there is, once", () => {
    expect(MAP_STYLE_OPTIONS.map((o) => o.value)).toEqual([...MAP_SKINS]);
  });

  it("builds a galaxy and a theatre with the galaxy generator", () => {
    expect(generateMap(base, NOW)).toEqual(generateGalaxy(base, NOW));
    for (const skin of ["galaxy", "theatre"] as const) {
      expect(generateMap({ ...base, skin }, NOW)).toEqual(
        generateGalaxy({ ...base, skin }, NOW),
      );
    }
  });

  it("builds each land style with its own generator", () => {
    // Each generator hands back a marker, so this checks the dispatch without
    // generating a map.
    const marker = { id: "marker" } as GalaxyDoc;
    vi.mocked(generateCities).mockReturnValueOnce(marker);
    expect(generateMap({ ...base, skin: "cities" }, NOW)).toBe(marker);
    expect(generateCities).toHaveBeenLastCalledWith(
      expect.objectContaining({ seed: 77, skin: "cities", layout: "ring" }),
      NOW,
    );
    vi.mocked(generateTerritories).mockReturnValueOnce(marker);
    expect(generateMap({ ...base, skin: "territories" }, NOW)).toBe(marker);
    expect(generateTerritories).toHaveBeenLastCalledWith(
      expect.objectContaining({
        seed: 77,
        skin: "territories",
        layout: "ring",
      }),
      NOW,
    );
  });

  for (const skin of LAND) {
    it(`records the ${skin} style on the document and in its knobs`, () => {
      const doc = generateMap({ ...base, skin }, NOW);
      expect(doc.theme?.skin).toBe(skin);
      expect(doc.generated?.skin).toBe(skin);
      expect(doc.terrain?.image).toBe(
        skin === "cities"
          ? GENERATED_CITIES_IMAGE
          : GENERATED_TERRITORIES_IMAGE,
      );
      // The style survives being saved and read back.
      expect(parseGalaxyJson(JSON.stringify(doc))).toEqual(doc);
    });

    it(`falls back to a galaxy when real stars are asked for with ${skin}`, () => {
      const opts = { ...base, layout: "realstars" as const, radiusLy: 12 };
      expect(mapSkinFor({ ...opts, skin })).toBe("galaxy");
      const doc = generateMap({ ...opts, skin }, NOW);
      expect(doc).toEqual(generateGalaxy({ ...opts, skin: "galaxy" }, NOW));
      expect(doc.terrain).toBeUndefined();
      expect(doc.generated?.skin).toBe("galaxy");
    });
  }

  it("leaves a theatre of real stars as the galaxy generator builds it", () => {
    const opts = {
      ...base,
      layout: "realstars" as const,
      radiusLy: 12,
      skin: "theatre" as const,
    };
    expect(generateMap(opts, NOW)).toEqual(generateGalaxy(opts, NOW));
  });
});

describe("regenerateGalaxy and the map style", () => {
  for (const skin of MAP_SKINS) {
    it(`rerolls a ${skin} map as a ${skin} map`, () => {
      const doc = generateMap({ ...base, skin }, NOW);
      const re = regenerateGalaxy(doc, { maps }, 999, "t1");
      // The title is not carried over: it follows the new player capital.
      expect(re).toEqual({
        ...generateMap({ ...base, title: undefined, skin, seed: 999 }, "t1"),
        createdAt: NOW,
      });
      expect(re?.generated?.skin).toBe(skin);
      expect(Boolean(re?.terrain)).toBe(LAND.includes(skin));
      expect(re?.nodes.map((n) => n.pos)).not.toEqual(
        doc.nodes.map((n) => n.pos),
      );
    });
  }

  it("keeps a globe on a reroll", () => {
    for (const skin of LAND) {
      const doc = generateMap({ ...base, skin, projection: "globe" }, NOW);
      const re = regenerateGalaxy(doc, { maps, names: undefined }, 5, NOW);
      expect(re?.terrain?.projection, skin).toBe("globe");
      expect(re?.generated?.projection, skin).toBe("globe");
    }
  });

  it("keeps the planet on a reroll", () => {
    const doc = generateMap(
      { ...base, skin: "territories", planet: "ice" },
      NOW,
    );
    const re = regenerateGalaxy(doc, { maps }, 999, "t1");
    expect(re?.generated?.planet).toBe("ice");
  });

  it("keeps a centre start through a reroll", () => {
    const doc = generateMap({ ...base, startPosition: "centre" }, NOW);
    const re = regenerateGalaxy(doc, { maps }, 999, "t1");
    expect(re?.generated?.startPosition).toBe("centre");
  });
});

describe("a challenge code on a land style", () => {
  // The importer has other maps and other names installed.
  const theirs = {
    maps: [{ name: "Elsewhere", width: 8, height: 8 }, ...maps.slice(0, 3)],
    names: { starNames: ["Aa", "Bb", "Cc"] },
  };

  for (const skin of LAND) {
    it(`rebuilds the same ${skin} map for another player`, () => {
      const doc = generateMap({ ...base, skin, startingSystems: 2 }, NOW);
      const decoded = decodeConquestChallenge(
        encodeConquestChallenge(doc) as string,
      );
      if (!decoded.ok) throw new Error("expected a successful decode");
      expect(decoded.settings.skin).toBe(skin);

      const rebuilt = galaxyFromChallenge(
        decoded.settings,
        theirs,
        doc.id,
        NOW,
      );
      expect(rebuilt.theme).toEqual(doc.theme);
      expect(rebuilt.terrain).toEqual(doc.terrain);
      expect(rebuilt.generated).toEqual(doc.generated);
      expect(rebuilt.links).toEqual(doc.links);
      expect(rebuilt.linkKinds).toEqual(doc.linkKinds);
      expect(rebuilt.nodes.map(({ battle: _b, ...node }) => node)).toEqual(
        doc.nodes.map(({ battle: _b, ...node }) => node),
      );
      // Their land is the sender's land, pixel for pixel. Compared as bytes,
      // because a deep comparison of a megabyte of pixels is slow.
      const bytes = (doc: GalaxyDoc) => {
        const terrain = generatedTerrain(doc);
        if (!terrain) throw new Error("expected generated land");
        return Buffer.concat([
          Buffer.from(terrain.land),
          Buffer.from(terrain.heightmap),
          Buffer.from(terrain.image),
        ]);
      };
      expect(bytes(rebuilt).equals(bytes(doc))).toBe(true);
      expect(galaxyIdentity(rebuilt)).toBe(galaxyIdentity(doc));
    });
  }

  it("gives each style an identity of its own", () => {
    const settings = challengeSettingsFromGalaxy(generateMap(base, NOW));
    if (!settings) throw new Error("expected settings");
    const ids = MAP_SKINS.map((skin) =>
      conquestIdentity({ ...settings, skin }),
    );
    expect(new Set(ids).size).toBe(MAP_SKINS.length);
    // The two styles that existed before keep the identity they had.
    expect(ids[0]).toBe(
      '["conquest","TG",77,18,2,"ring",null,"galaxy",null,false]',
    );
    expect(ids[1]).toBe(
      '["conquest","TG",77,18,2,"ring",null,"theatre",null,false]',
    );
  });

  it("reads a style it does not know as a galaxy", () => {
    const settings = challengeSettingsFromGalaxy(generateMap(base, NOW));
    const code = encodeConquestChallenge({
      ...generateMap(base, NOW),
      generated: { ...settings, seed: 77, skin: "globe" as MapSkin },
    });
    const decoded = decodeConquestChallenge(code as string);
    if (!decoded.ok) throw new Error("expected a successful decode");
    expect(decoded.settings.skin).toBe("galaxy");
  });
});

describe("drawsAsGalaxy", () => {
  it("is true for a galaxy alone", () => {
    expect(drawsAsGalaxy(generateMap(base, NOW))).toBe(true);
    for (const skin of ["theatre", "cities", "territories"] as const) {
      expect(drawsAsGalaxy(generateMap({ ...base, skin }, NOW))).toBe(false);
    }
  });

  it("is false for a document with land whatever its style says", () => {
    const land = generateMap({ ...base, skin: "cities" }, NOW);
    expect(drawsAsGalaxy({ ...land, theme: undefined })).toBe(false);
  });
});

describe("generatedTerrainPixels", () => {
  /** The pixels of one land for the tests that only read them. Building and eroding it
   *  takes seconds. */
  let drawn: { doc: GalaxyDoc; pixels: TerrainPixels } | undefined;
  const eroded = () => {
    if (drawn) return drawn;
    const doc = generateMap(
      { ...base, skin: "territories", planet: "temperate" },
      NOW,
    );
    const pixels = generatedTerrainPixels(doc);
    if (!pixels) throw new Error("no land");
    drawn = { doc, pixels };
    return drawn;
  };

  it("is undefined for a map with no generated land", () => {
    expect(generatedTerrainPixels(generateMap(base, NOW))).toBeUndefined();
  });

  it("hands the view the weights and the planet", () => {
    const px = generatedTerrainPixels(
      // Not the usual planet, and the quickest, because nothing erodes its land.
      generateTerritories({ ...base, planet: "moon" }),
    );
    expect(px?.biomes?.planet).toBe("moon");
    expect(px?.biomes?.a.length).toBe(512 * 512 * 4);
    const image = px?.extension?.image;
    expect(px?.extension?.biomes?.a.length).toBe(
      (image?.width ?? 0) * (image?.height ?? 0) * 4,
    );
  });

  it("hands the view the water line and the sea's depth, at the wide picture's size", () => {
    const px = eroded().pixels;
    const image = px?.extension?.image;
    const shore = px?.extension?.shore;
    const count = (image?.width ?? 0) * (image?.height ?? 0);
    expect(count).toBeGreaterThan(0);
    expect(shore?.width).toBe(image?.width);
    expect(shore?.height).toBe(image?.height);
    expect(shore?.distance).toHaveLength(count);
    expect(shore?.depth).toHaveLength(count);
    // Land is above the line and has no depth. The sea is below it.
    const heights = px?.extension?.heights.data;
    let wrong = 0;
    let sea = 0;
    for (let i = 0; i < count; i++) {
      const land = (heights?.[i] ?? 0) > 0;
      if (!land) sea++;
      // The margin's land is blended up from coarser pixels, so only pixels
      // well clear of the line are checked.
      const d = shore?.distance[i] ?? 0;
      if (d > 2 && !land) wrong++;
      if (d < -2 && land) wrong++;
      // A blend reaches one coarse pixel further for the depth, which is
      // large beside a coast where the bed falls away.
      if (d > 4 && (shore?.depth[i] ?? 0) !== 0) wrong++;
    }
    expect(sea).toBeGreaterThan(0);
    expect(wrong).toBe(0);
  });

  describe("display erosion", () => {
    /** The land as the generator makes it, before any erosion. */
    const generated = (doc: GalaxyDoc) => {
      const built = generatedTerrainWithMargin(
        doc,
        terrainMarginPixels(doc.nodes.length, TERRAIN_PIXELS),
      );
      if (!built) throw new Error("no land");
      return { built, wide: extendTerrain(built.terrain, built.margin) };
    };

    it("carves the shading heights and leaves the pinned heights alone", () => {
      const { doc, pixels } = eroded();
      const { built, wide } = generated(doc);
      expect(pixels?.extension?.heights.data).toEqual(wide.heights);
      expect(pixels?.height?.data).toEqual(built.terrain.heightmap);
      expect(pixels?.extension?.relief?.data).not.toEqual(wide.relief);
    });

    it("erodes a map the same way every time", () => {
      const { doc, pixels } = eroded();
      const a = pixels.extension?.relief?.data;
      const b = generatedTerrainPixels(doc)?.extension?.relief?.data;
      expect(a).toBeDefined();
      expect(
        Buffer.from(a?.buffer ?? new ArrayBuffer(0)).equals(
          Buffer.from(b?.buffer ?? new ArrayBuffer(1)),
        ),
      ).toBe(true);
    });

    it("leaves a cratered world's relief as the generator made it", () => {
      const doc = generateTerritories({ ...base, planet: "moon" });
      const pixels = generatedTerrainPixels(doc);
      expect(pixels?.extension?.relief?.data).toEqual(
        generated(doc).wide.relief,
      );
    });
  });

  for (const skin of LAND) {
    it(`gives the view a picture and heights for a ${skin} map`, () => {
      const pixels =
        skin === "territories"
          ? eroded().pixels
          : generatedTerrainPixels(generateMap({ ...base, skin }, NOW));
      const count = TERRAIN_PIXELS * TERRAIN_PIXELS;
      expect(pixels?.color).toMatchObject({
        width: TERRAIN_PIXELS,
        height: TERRAIN_PIXELS,
      });
      expect(pixels?.height?.data).toHaveLength(count);
    });
  }
});

describe("locationNoun", () => {
  it("names a location in the style's own word", () => {
    expect(locationNoun(undefined).many).toBe("systems");
    expect(locationNoun("galaxy").one).toBe("system");
    expect(locationNoun("theatre").many).toBe("locations");
    expect(locationNoun("cities")).toEqual({ one: "city", many: "cities" });
    expect(locationNoun("territories").many).toBe("provinces");
  });
});
