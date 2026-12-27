import { type PlanetId, planetOf, type Rgb } from "../planets";
import { lowPlaces, offShorePlaces } from "./offShore";
import type {
  AirEmitter,
  ParticleEmitter,
  PointEmitter,
} from "./particleLayer";
import type { TerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";

/** The weather over a land map. It is only drawn, and changes nothing in play. */
export interface Weather {
  /** What fills the air. See particleLayer.ts. */
  emitters: readonly AirEmitter[];
  /** What rises off the sea, near its shore. */
  offShore?: readonly OffShoreEmitter[];
  /**
   * What rises off the lowest ground in place of `offShore`, on a map that does
   * not know where its shore is. Only a generated map does.
   */
  onLowGround?: readonly LowGroundEmitter[];
  /** The shadows of drifting clouds cross the map. See cloudShadowLayer.ts. */
  cloudShadows?: true;
  /** The air wavers over the sea, which is hot. See heatHazeLayer.ts. */
  heatHaze?: true;
}

/**
 * One emitter to stand at `places` places on a map's sea, each `within` world
 * units of the shore. All its particles start on the sea.
 */
export interface OffShoreEmitter extends Omit<PointEmitter, "pos"> {
  places: number;
  within: number;
}

/** One emitter to stand at `places` places on a map's lowest ground. */
export type LowGroundEmitter = Omit<OffShoreEmitter, "within">;

export const NO_WEATHER: Weather = { emitters: [] };

const FLAKES = {
  kind: "air",
  sprite: "flake",
  blend: "alpha",
  color: "#ffffff",
} as const;

/**
 * Two boxes of air, because flakes thick enough to see close up would hide the
 * map in a box wide enough for a tilted view. The small one goes as the camera
 * pulls back. Both are gone before the whole map shows, where a flake is a
 * speck.
 */
const SNOW: readonly AirEmitter[] = [
  {
    ...FLAKES,
    box: [44, 30],
    count: 2000,
    fall: 2.5,
    drift: 1.5,
    size: [0.18, 0.44],
    opacity: 0.9,
    fade: [30, 50],
  },
  {
    ...FLAKES,
    box: [150, 30],
    count: 2400,
    fall: 3,
    drift: 2,
    size: [0.36, 0.75],
    opacity: 0.85,
    fade: [70, 105],
  },
];

const ASH_FLAKES = {
  kind: "air",
  sprite: "flake",
  blend: "alpha",
  color: "#8c8680",
} as const;

/** Two boxes of air, for the reason {@link SNOW} has two. */
const ASH: readonly AirEmitter[] = [
  {
    ...ASH_FLAKES,
    box: [44, 30],
    count: 900,
    fall: 1.2,
    drift: 1.2,
    size: [0.16, 0.42],
    opacity: 0.8,
    fade: [30, 50],
  },
  {
    ...ASH_FLAKES,
    box: [150, 30],
    count: 1200,
    fall: 1.5,
    drift: 1.6,
    size: [0.34, 0.7],
    opacity: 0.7,
    fade: [70, 105],
  },
];

/** How many places on a map's lava embers rise from. */
const EMBER_PLACES = 60;

/**
 * They start yellow, because an orange spark cannot be seen against orange
 * melt.
 */
const EMBERS: OffShoreEmitter = {
  kind: "point",
  places: EMBER_PLACES,
  within: 5,
  sprite: "soft",
  blend: "add",
  count: 26,
  life: 4.5,
  rise: 6,
  drift: 3,
  spread: 1.6,
  size: [0.75, 0.4],
  color: ["#ffd884", "#ff6410"],
  opacity: 1,
  flicker: 0.8,
  fade: [60, 95],
};

/** One of a planet's colours, `white` of the way to white. */
function paled(color: Rgb, white: number): string {
  const [r, g, b] = color.map((c) => Math.round(c + (255 - c) * white));
  return `rgb(${r}, ${g}, ${b})`;
}

/** The colour of one of a planet's kinds of ground. */
function groundColour(planet: PlanetId, name: string): Rgb {
  const biome = planetOf(planet).biomes.find((b) => b.name === name);
  if (!biome) throw new Error(`${planet} has no ${name}`);
  return biome.colour;
}

/**
 * Streaks low over the ground, seen only in gusts. The two boxes of a planet
 * share their gusts, so the wide one takes over from the small one with each
 * gust where it was.
 */
const DUST = {
  kind: "air",
  sprite: "soft",
  blend: "alpha",
  fall: 0,
  low: true,
} as const;

/** It stays off the sea, which is water. */
const DESERT_DUST = {
  ...DUST,
  color: paled(groundColour("desert", "beach"), 0.15),
  drift: 7,
  gusts: [26, 18],
  keepTo: "land",
} as const;

const SAND: readonly AirEmitter[] = [
  {
    ...DESERT_DUST,
    box: [48, 1.2],
    count: 1400,
    size: [0.25, 0.7],
    streak: 14,
    opacity: 0.5,
    fade: [30, 50],
  },
  {
    ...DESERT_DUST,
    box: [150, 1.2],
    count: 3000,
    size: [0.5, 1.2],
    streak: 12,
    opacity: 0.5,
    fade: [70, 105],
  },
];

/** The air is thin, so there is less of it. It crosses the dry sea beds. */
const RED_DUST = {
  ...DUST,
  color: paled(groundColour("red", "pale dunes"), 0.45),
  drift: 9,
  gusts: [22, 14],
} as const;

const RED_HAZE: readonly AirEmitter[] = [
  {
    ...RED_DUST,
    box: [48, 1.2],
    count: 600,
    size: [0.2, 0.5],
    streak: 18,
    opacity: 0.4,
    fade: [30, 50],
  },
  {
    ...RED_DUST,
    box: [150, 1.2],
    count: 1300,
    size: [0.4, 0.9],
    streak: 16,
    opacity: 0.4,
    fade: [70, 105],
  },
];

const MIST = {
  kind: "point",
  sprite: "puff",
  blend: "alpha",
  rise: 0.4,
  size: [9, 14],
  color: [
    paled(planetOf("acid").sea.shallow, 0.6),
    paled(planetOf("acid").sea.shallow, 0.6),
  ],
  flat: 1.4,
  keepTo: "sea",
  fade: [150, 200],
} as const;

/** Thickest near the shore, with a little further out. */
const SEA_MIST: readonly OffShoreEmitter[] = [
  {
    ...MIST,
    places: 45,
    within: 6,
    count: 5,
    life: 22,
    drift: 5,
    spread: 1.5,
    opacity: 0.3,
  },
  {
    ...MIST,
    places: 25,
    within: 20,
    count: 4,
    life: 26,
    drift: 7,
    spread: 4,
    opacity: 0.22,
  },
];

/** Wider and fainter than {@link SEA_MIST}, with no shore to gather at. */
const LOW_MIST: readonly LowGroundEmitter[] = [
  {
    ...MIST,
    keepTo: "low",
    places: 60,
    count: 5,
    life: 24,
    drift: 6,
    spread: 3,
    opacity: 0.26,
  },
];

/** Every planet has an entry, so a new one has to choose its weather. */
export const WEATHER: Record<PlanetId, Weather> = {
  // Rain would hide the map.
  temperate: { emitters: [], cloudShadows: true },
  desert: { emitters: SAND },
  ice: { emitters: SNOW },
  red: { emitters: RED_HAZE },
  // None for good. The Moon has no air.
  moon: NO_WEATHER,
  volcanic: { emitters: ASH, offShore: [EMBERS], heatHaze: true },
  acid: { emitters: [], offShore: SEA_MIST, onLowGround: LOW_MIST },
};

/**
 * The weather of a generated map on `planet`, or of a hand-made map that names
 * it. A map with neither has none.
 */
export function weatherFor(planet: PlanetId | undefined): Weather {
  return planet ? WEATHER[planet] : NO_WEATHER;
}

/**
 * The emitters that draw `weather` on one map. A map whose `extension` has no
 * shore gets what the weather has for low ground, and nothing off its sea.
 */
export function weatherEmitters(
  weather: Weather,
  mapId: string,
  surface: TerrainSurface,
  extension: Pick<TerrainExtension, "margin" | "shore"> | undefined,
): ParticleEmitter[] {
  const { offShore = [], onLowGround = [] } = weather;
  return [
    ...weather.emitters,
    ...offShore.flatMap(({ places, within, ...emitter }) =>
      offShorePlaces(mapId, surface, extension, {
        count: places,
        clear: emitter.spread,
        within,
      }).map((pos): PointEmitter => ({ ...emitter, pos })),
    ),
    ...(extension?.shore ? [] : onLowGround).flatMap(({ places, ...emitter }) =>
      lowPlaces(mapId, surface, { count: places, clear: emitter.spread }).map(
        (pos): PointEmitter => ({ ...emitter, pos }),
      ),
    ),
  ];
}
