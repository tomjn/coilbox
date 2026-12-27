import type { PlanetId } from "../planets";
import { offShorePlaces } from "./offShore";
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
}

/**
 * One emitter to stand at `places` places on a map's sea, each `within` world
 * units of the shore. All its particles start on the sea.
 */
export interface OffShoreEmitter extends Omit<PointEmitter, "pos"> {
  places: number;
  within: number;
}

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

/** Every planet has an entry, so a new one has to choose its weather. */
export const WEATHER: Record<PlanetId, Weather> = {
  temperate: NO_WEATHER,
  desert: NO_WEATHER,
  ice: { emitters: SNOW },
  red: NO_WEATHER,
  // None for good. The Moon has no air.
  moon: NO_WEATHER,
  volcanic: { emitters: ASH, offShore: [EMBERS] },
  acid: NO_WEATHER,
};

/** The weather of a map on `planet`. A map with no planet has none. */
export function weatherFor(planet: PlanetId | undefined): Weather {
  return planet ? WEATHER[planet] : NO_WEATHER;
}

/**
 * The emitters that draw `weather` on one map. A map whose `extension` has no
 * shore gets nothing off its sea.
 */
export function weatherEmitters(
  weather: Weather,
  mapId: string,
  surface: TerrainSurface,
  extension: Pick<TerrainExtension, "margin" | "shore"> | undefined,
): ParticleEmitter[] {
  const offShore = weather.offShore ?? [];
  return [
    ...weather.emitters,
    ...offShore.flatMap(({ places, within, ...emitter }) =>
      offShorePlaces(mapId, surface, extension, {
        count: places,
        clear: emitter.spread,
        within,
      }).map((pos): PointEmitter => ({ ...emitter, pos })),
    ),
  ];
}
