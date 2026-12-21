import { select, t } from "@lingui/core/macro";
import { generateCities } from "./cities";
import { erodeLand } from "./displayErosion";
import { playExtentFor } from "./galaxy3d/layout";
import { terrainMarginPixels } from "./galaxy3d/terrain";
import type { TerrainPixels } from "./galaxy3d/terrainLoad";
import { type GenerateOptions, type GenMap, generateGalaxy } from "./generate";
import type { GalaxyDoc, MapSkin } from "./model";
import type { ConquestNames } from "./names";
import { planetOf } from "./planets";
import {
  carveRiverValleys,
  findRivers,
  halfDryness,
  riverFieldPixels,
  riverFieldSize,
  widenForField,
} from "./rivers";
import { extendTerrain, TERRAIN_PIXELS } from "./terrainGen";
import { generatedTerrainWithMargin, generateTerritories } from "./territories";

/**
 * The four map styles a player can generate (issue #3507), and the one place
 * that turns a style into the generator that builds it. The wizard, a reroll,
 * a challenge import and the hub's preview all generate through
 * {@link generateMap}, so a style means the same map in each of them.
 */

/** The style choices, in the order both setup forms offer them. */
export const MAP_STYLE_OPTIONS: { value: MapSkin; label: string }[] = [
  {
    value: "galaxy",
    // Read when the picker draws, so it follows the language.
    get label() {
      return t`Galaxy (starfield)`;
    },
  },
  {
    value: "theatre",
    get label() {
      return t`Theatre (flat chart)`;
    },
  },
  {
    value: "cities",
    get label() {
      return t`Cities (roads across generated land)`;
    },
  },
  {
    value: "territories",
    get label() {
      return t`Territories (provinces on generated land)`;
    },
  },
];

/** What a style calls one of its locations, for player-facing text. */
export interface LocationNoun {
  one: string;
  many: string;
}

/** The English plural for each style, which `sizeOptions` selects its wording by. */
const LOCATION_KEYS: Record<MapSkin, string> = {
  galaxy: "systems",
  theatre: "locations",
  cities: "cities",
  territories: "provinces",
};

export function locationNounKey(skin: MapSkin | undefined): string {
  return LOCATION_KEYS[skin ?? "galaxy"];
}

/**
 * The words are for text that stands alone, such as a heading or a table label.
 * A sentence that holds one selects on the style instead, so each language words
 * the whole sentence around the noun.
 */
export function locationNoun(skin: MapSkin | undefined): LocationNoun {
  const style = skin ?? "galaxy";
  return {
    get one() {
      return select(style, {
        galaxy: "system",
        theatre: "location",
        cities: "city",
        territories: "province",
        other: "location",
      });
    },
    get many() {
      return select(style, {
        galaxy: "systems",
        theatre: "locations",
        cities: "cities",
        territories: "provinces",
        other: "locations",
      });
    },
  };
}

/**
 * A number of a style's locations, as a phrase: "18 systems", "28 provinces".
 * The style picks the whole phrase, so each language can word the noun and the
 * number together.
 */
export function locationCount(
  skin: MapSkin | undefined,
  count: number,
): string {
  return select(skin ?? "galaxy", {
    galaxy: `${count} systems`,
    theatre: `${count} locations`,
    cities: `${count} cities`,
    territories: `${count} provinces`,
    other: `${count} locations`,
  });
}

/**
 * The style a set of options builds. Real stars are a galaxy whatever style
 * was asked for alongside them, because the catalogue has no land to draw.
 * `generateGalaxy` has always built a Theatre map of real stars when handed
 * one, so that pairing is left as it is.
 */
export function mapSkinFor(
  opts: Pick<GenerateOptions, "skin" | "layout">,
): MapSkin {
  const skin = opts.skin ?? "galaxy";
  if (opts.layout !== "realstars") return skin;
  return skin === "theatre" ? "theatre" : "galaxy";
}

/** Generate a complete, playable map in the style the options ask for. */
export function generateMap(
  opts: GenerateOptions,
  now: string = new Date().toISOString(),
): GalaxyDoc {
  const skin = mapSkinFor(opts);
  const { layout } = opts;
  if (layout !== "realstars") {
    if (skin === "territories") {
      return generateTerritories({ ...opts, layout }, now);
    }
    if (skin === "cities") return generateCities({ ...opts, layout }, now);
  }
  return generateGalaxy({ ...opts, skin }, now);
}

/**
 * True when a document is drawn as stars in space: no land under it, and no
 * style that says otherwise. A hand-made land map is a Theatre document with a
 * terrain, so the style alone does not answer this.
 */
export function drawsAsGalaxy(
  doc: Pick<GalaxyDoc, "theme" | "terrain">,
): boolean {
  return !doc.terrain && (doc.theme?.skin ?? "galaxy") === "galaxy";
}

/**
 * The land of a generated Cities or Territories document, as the pixels the
 * strategic view takes in place of the document's `generated:` markers.
 * Undefined for every other document. Rebuilding the land is slow enough to
 * notice, so callers memoise this on the document.
 *
 * It carries the land on past the map's edge too, as far as the view's
 * furthest zoom needs. The map's own pixels are the same as without it.
 */
export function generatedTerrainPixels(
  doc: GalaxyDoc,
): TerrainPixels | undefined {
  const built = generatedTerrainWithMargin(
    doc,
    terrainMarginPixels(doc.nodes.length, TERRAIN_PIXELS),
  );
  if (!built) return undefined;
  const { terrain } = built;
  const { width, height } = terrain;
  const wide = extendTerrain(terrain, built.margin);
  // Shading only: the heights above stay the pinned ones. A cratered world is
  // dry, and gullies would cut through the rims.
  const planet = planetOf(terrain.planet);
  const eroded = planet.craters
    ? undefined
    : erodeLand(wide.relief, wide.width, wide.height, doc.generated?.seed ?? 0);
  let relief = eroded?.relief ?? wide.relief;
  // Rivers down the channels the erosion cut, on a world that has them, each
  // in a valley of its own. The sheet's world units a pixel, as the view
  // lays the map out.
  let rivers: NonNullable<TerrainPixels["extension"]>["rivers"];
  if (planet.rivers && eroded?.network) {
    const perPixel = playExtentFor(doc.nodes.length) / (width - 1);
    const lines = findRivers(
      eroded.network,
      planet.rivers.drained,
      halfDryness(
        wide.biomes.a,
        wide.biomes.b,
        wide.width,
        wide.height,
        planet,
      ),
    );
    widenForField(
      lines,
      riverFieldSize(wide.width, wide.height, perPixel).texel,
    );
    relief = carveRiverValleys(
      relief,
      wide.width,
      wide.height,
      lines,
      perPixel,
    );
    rivers = {
      lines,
      field: riverFieldPixels(lines, wide.width, wide.height, perPixel),
      look: planet.rivers.look,
    };
  }
  return {
    color: { data: terrain.image, width, height },
    height: { data: terrain.heightmap, width, height },
    biomes: { ...terrain.biomes, width, height, planet: terrain.planet },
    extension: {
      margin: wide.margin,
      image: { data: wide.image, width: wide.width, height: wide.height },
      heights: { data: wide.heights, width: wide.width, height: wide.height },
      relief: { data: relief, width: wide.width, height: wide.height },
      drainage: eroded?.drainage,
      rivers,
      shore: {
        distance: wide.shore,
        depth: wide.seaDepth,
        width: wide.width,
        height: wide.height,
      },
      biomes: {
        ...wide.biomes,
        width: wide.width,
        height: wide.height,
        planet: terrain.planet,
      },
    },
  };
}

/** The content environment a reroll resolves at call time (never persisted). */
export interface RegenerateEnv {
  maps: GenMap[];
  names?: ConquestNames;
}

/**
 * Reroll a generated map in place: same id, style and generation knobs, new
 * seed, content environment re-resolved by the caller. The title follows the
 * new player capital, as it does for a new map. Returns null
 * for docs without persisted knobs (authored maps, or generated ones saved
 * before the knobs existed).
 */
export function regenerateGalaxy(
  galaxy: GalaxyDoc,
  env: RegenerateEnv,
  seed: number,
  now: string = new Date().toISOString(),
): GalaxyDoc | null {
  const g = galaxy.generated;
  if (!g || g.nodeCount === undefined || g.factionCount === undefined) {
    return null;
  }
  const doc = generateMap(
    {
      seed,
      game: galaxy.game,
      maps: env.maps,
      nodeCount: g.nodeCount,
      factionCount: g.factionCount,
      layout: g.layout,
      radiusLy: g.radiusLy,
      skin: g.skin,
      startingSystems: g.startingSystems,
      fogOfWar: g.fogOfWar,
      threatLevel: g.threatLevel,
      startPosition: g.startPosition,
      planet: g.planet,
      projection: g.projection,
      names: env.names,
      id: galaxy.id,
    },
    now,
  );
  return { ...doc, createdAt: galaxy.createdAt };
}
