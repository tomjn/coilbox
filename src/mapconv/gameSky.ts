/**
 * A sky that looks about as a game's does on a map with no sky picture (issue #7585). It is
 * coilbox's own, made to agree with a game in what an author sets by eye:
 *
 * - Fog colour shows through Sky colour. The two are even overhead and far below, and just
 *   under the horizon there is only fog.
 * - The sky glows in the colour of the sun for about 10 degrees round it.
 * - Clouds hide next to nothing up to a density of 0.2, less than half of the sky at 0.5 and
 *   most of it at 1. They thin out towards the horizon, and thick cloud is brighter than thin.
 *
 * The shapes of the clouds are not those of a game, where they also drift. The sky that Write
 * sky makes is another, `skyColourAt` in `skyPanorama.ts`.
 */

import {
  CLOUD_SCALE,
  fbm,
  type Rgb,
  type SkyInputs,
  smoothstep,
  type Vec3,
} from "./skyPanorama";

/** How much of what shows is sky and not fog, by the height of a direction from -1 for
 *  straight down to 1 for straight up. Between two heights it is on the line. */
const SKY_SHARE = [
  [-0.8, 0.5],
  [-0.6, 0.33],
  [-0.4, 0],
  [-0.1, 0],
  [0, 0.18],
  [0.15, 0.41],
  [0.3, 0.5],
] as const;

export function skyShare(height: number): number {
  const next = SKY_SHARE.findIndex(([at]) => at > height);
  if (next < 1) return 0.5;
  const [[low, from], [high, to]] = [SKY_SHARE[next - 1], SKY_SHARE[next]];
  return from + ((to - from) * (height - low)) / (high - low);
}

/** How wide the glow of the sun is, in radians. */
const GLOW = (10 * Math.PI) / 180;

/** How thick the cloud is in a direction, from 0 to 1. */
function cloudAt([x, y, z]: Vec3, density: number): number {
  if (y <= 0 || density <= 0) return 0;
  const lumps = fbm((x / y) * CLOUD_SCALE, (z / y) * CLOUD_SCALE);
  const clear = 0.68 - Math.min(density, 1);
  return smoothstep(clear, clear + 0.6, lumps);
}

/** The colour in one world direction, 0 to 1 per channel, on the values the screen shows. */
export function gameSkyColourAt(dir: Vec3, sky: SkyInputs): Rgb {
  const height = dir[1];
  const toSun = dir.reduce((sum, d, i) => sum + d * sky.sunDir[i], 0);
  const angle = Math.acos(Math.max(-1, Math.min(1, toSun)));
  const glow = Math.exp(-((angle / GLOW) ** 2));

  const thick = cloudAt(dir, sky.cloudDensity);
  const hidden = thick * (1 - (1 - Math.max(height, 0)) ** 1.8);
  const bright = 0.4 + 1.7 * thick;

  const share = skyShare(height);
  const channel = (i: 0 | 1 | 2) => {
    const clear = sky.skyColor[i] * (1 - glow) + sky.sunColor[i] * glow;
    const cloud = sky.cloudColor[i] * bright;
    const above = clear * (1 - hidden) + cloud * hidden;
    return Math.min(1, above) * share + sky.fogColor[i] * (1 - share);
  };
  return [channel(0), channel(1), channel(2)];
}
