import type { PlanetId } from "../planets";
import type { AirEmitter, ParticleEmitter } from "./particleLayer";

/** The weather over a land map. It is only drawn, and changes nothing in play. */
export interface Weather {
  /** What fills the air. See particleLayer.ts. */
  emitters: readonly ParticleEmitter[];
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

/** Every planet has an entry, so a new one has to choose its weather. */
export const WEATHER: Record<PlanetId, Weather> = {
  temperate: NO_WEATHER,
  desert: NO_WEATHER,
  ice: { emitters: SNOW },
  red: NO_WEATHER,
  // None for good. The Moon has no air.
  moon: NO_WEATHER,
  volcanic: NO_WEATHER,
  acid: NO_WEATHER,
};

/** The weather of a map on `planet`. A map with no planet has none. */
export function weatherFor(planet: PlanetId | undefined): Weather {
  return planet ? WEATHER[planet] : NO_WEATHER;
}
