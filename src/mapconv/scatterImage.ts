/**
 * Scattering features over the whole map from an image that marks where each
 * kind goes (issue #6085).
 *
 * The image is stretched over the map, and a pixel's place is its centre. Each
 * of the red, green and blue channels has its own feature types and chance: a
 * pixel gets a feature with a probability of the channel's value, from 0 to 1,
 * times the chance. The brush's rules for slope, water, metal and starts apply.
 * Its spacing does not, and nothing is mirrored, because the image already says
 * what goes where.
 *
 * Every pixel draws the same random numbers whatever it holds, so for one seed
 * a changed chance or rule only adds or takes away features. Pure arithmetic.
 */

import { mulberry32 } from "@/conquest/rng";
import { GEO_VENT, randomRot } from "./featureEdits";
import type { MapFeature, MapPoint } from "./mapDoc";
import {
  groundRule,
  MIN_SPACING,
  type ScatterGround,
  type ScatterSettings,
} from "./scatter";

export const CHANNELS = ["red", "green", "blue"] as const;

export type Channel = (typeof CHANNELS)[number];

/** What one colour channel of the image places. */
export interface ImageChannel {
  types: string[];
  /** As a percentage. */
  chance: number;
}

export type ImageChannels = Record<Channel, ImageChannel>;

export const DEFAULT_CHANNELS: ImageChannels = {
  red: { types: [], chance: 100 },
  green: { types: [], chance: 100 },
  blue: { types: [], chance: 100 },
};

/** An image's four channels, one byte per pixel, rows from the north. */
export interface ImagePlanes {
  width: number;
  height: number;
  red: Uint8Array;
  green: Uint8Array;
  blue: Uint8Array;
  alpha: Uint8Array;
}

/** Alpha below this, less than half opaque, marks a vent. */
export const VENT_ALPHA = 128;

/**
 * The size to read an image at: its own, and no more than one pixel for each
 * heightmap square of the map, the least spacing features are given.
 */
export function imageGridSize(
  image: { width: number; height: number },
  worldWidth: number,
  worldHeight: number,
): { width: number; height: number } {
  const capped = (pixels: number, world: number) =>
    Math.max(1, Math.min(pixels, Math.floor(world / MIN_SPACING)));
  return {
    width: capped(image.width, worldWidth),
    height: capped(image.height, worldHeight),
  };
}

export function hasLowAlpha(image: ImagePlanes): boolean {
  return image.alpha.some((a) => a < VENT_ALPHA);
}

/**
 * The centre of each group of low alpha pixels that touch, by a side or a
 * corner, in elmos.
 */
export function ventPlaces(
  image: ImagePlanes,
  worldWidth: number,
  worldHeight: number,
): MapPoint[] {
  const { width, height, alpha } = image;
  const seen = new Uint8Array(width * height);
  const places: MapPoint[] = [];
  const stack: number[] = [];
  const visit = (i: number) => {
    if (seen[i] || alpha[i] >= VENT_ALPHA) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let start = 0; start < alpha.length; start++) {
    visit(start);
    if (stack.length === 0) continue;
    let cols = 0;
    let rows = 0;
    let count = 0;
    for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
      const col = i % width;
      const row = (i - col) / width;
      cols += col;
      rows += row;
      count++;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = col + dx;
          const z = row + dz;
          if (x >= 0 && x < width && z >= 0 && z < height) visit(z * width + x);
        }
      }
    }
    places.push({
      x: Math.round(((cols / count + 0.5) * worldWidth) / width),
      z: Math.round(((rows / count + 0.5) * worldHeight) / height),
    });
  }
  return places;
}

export interface ImageScatter {
  image: ImagePlanes;
  channels: ImageChannels;
  /** Place a vent at each group of low alpha pixels. */
  vents: boolean;
  /** The brush's settings, of which the rules for the ground are used. */
  settings: ScatterSettings;
  ground: ScatterGround;
  worldWidth: number;
  worldHeight: number;
  seed: number;
}

/** `placed` without what already stands there, so applying the same image
 *  twice does not stack a second copy on the first. */
export function withoutStanding(
  placed: MapFeature[],
  standing: MapFeature[],
): MapFeature[] {
  const key = (f: MapFeature) => `${f.name.toLowerCase()} ${f.x} ${f.z}`;
  const taken = new Set(standing.map(key));
  return placed.filter((f) => !taken.has(key(f)));
}

/** The features an image places. */
export function scatterFromImage({
  image,
  channels,
  vents,
  settings,
  ground,
  worldWidth,
  worldHeight,
  seed,
}: ImageScatter): MapFeature[] {
  const random = mulberry32(seed);
  const allowed = groundRule(settings, ground);
  const placed: MapFeature[] = [];
  const used = CHANNELS.filter((c) => channels[c].types.length > 0);
  for (let row = 0; row < image.height; row++) {
    const z = Math.round(((row + 0.5) * worldHeight) / image.height);
    for (let col = 0; col < image.width; col++) {
      const x = Math.round(((col + 0.5) * worldWidth) / image.width);
      for (const channel of used) {
        const { types, chance } = channels[channel];
        const roll = random();
        const type = random();
        const rot = randomRot(random);
        const value = image[channel][row * image.width + col];
        if (roll >= (value / 255) * (chance / 100)) continue;
        if (!allowed({ x, z })) continue;
        const name = types[Math.floor(type * types.length)];
        placed.push({ name, x, z, rot });
      }
    }
  }
  if (vents) {
    for (const at of ventPlaces(image, worldWidth, worldHeight)) {
      if (allowed(at)) placed.push({ name: GEO_VENT, ...at, rot: 0 });
    }
  }
  return placed;
}
