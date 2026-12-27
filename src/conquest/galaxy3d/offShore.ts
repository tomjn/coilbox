import { hashString, mulberry32 } from "../rng";
import type { TerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";

/** How many places to pick on a map's sea, and how far off its shore. */
export interface OffShoreBand {
  count: number;
  /** World units round a place that are sea, and on the map. */
  clear: number;
  /** The furthest a place may be from the shore, in world units. */
  within: number;
}

/**
 * How much further than it is the generator can count a pixel from the shore.
 * It steps 1 pixel along a row and 4/3 along a diagonal, which overshoots by at
 * most `sqrt(1 + 1/9)`.
 */
const STEP_ERROR = Math.sqrt(10) / 3;

/**
 * Map pixels to keep off the shore on top of that. The distance is from a
 * pixel's middle, whose corner is 0.71 nearer, and the terrain shader wavers
 * the line it draws by up to 0.36.
 */
const SHORE_SLACK = 1.1;

/** How many places are tried for each one kept. */
const TRIES = 8;

/**
 * Places on a map's sea near its shore, lakes included, in map units as a
 * node's `pos`. The same map always gives the same ones, spread along the shore
 * rather than bunched. The sea is the one the terrain shader draws.
 *
 * Only the map's own sea is used. The land drawn past its edge has no ground
 * height to stand on, and the distance does not count it.
 *
 * There are none on a map that has no `shore`, which only a generated map has,
 * and none where no sea is wide enough.
 */
export function offShorePlaces(
  mapId: string,
  surface: Pick<TerrainSurface, "width" | "height" | "worldWidth">,
  extension: Pick<TerrainExtension, "margin" | "shore"> | undefined,
  { count, clear, within }: OffShoreBand,
): [number, number][] {
  const shore = extension?.shore;
  if (!shore) return [];
  const { margin } = extension;
  const across = shore.width - 2 * margin;
  const down = shore.height - 2 * margin;
  const pixel = surface.worldWidth / across;
  const edge = Math.ceil(clear / pixel);
  const near = (clear / pixel) * STEP_ERROR + SHORE_SLACK;
  const far = within / pixel;
  /** Pixels of the map, numbered row by row. */
  const sea: number[] = [];
  for (let y = edge; y < down - edge; y++) {
    for (let x = edge; x < across - edge; x++) {
      // Below 0 at sea.
      const off = -shore.distance[(y + margin) * shore.width + x + margin];
      if (off >= near && off <= far) sea.push(y * across + x);
    }
  }
  return spreadOut(`${mapId}:off-shore`, count, sea.length, (i) => [
    (((sea[i] % across) + 0.5) / across) * surface.width,
    ((Math.floor(sea[i] / across) + 0.5) / down) * surface.height,
  ]);
}

/** Steps along a map's longer side at which its lowest ground is looked for. */
const LOW_STEPS = 96;

/** How much of a map counts as its lowest ground. */
const LOW_SHARE = 0.25;

/**
 * Places on the lowest quarter of a map's ground, in map units as a node's
 * `pos`, for a map that knows no shore. That is its sea where the heightmap has
 * one, and anywhere on a flat map. The same map always gives the same ones.
 */
export function lowPlaces(
  mapId: string,
  surface: Pick<
    TerrainSurface,
    "width" | "height" | "worldWidth" | "worldDepth" | "groundHeightAtWorld"
  >,
  /** `clear` is how far each place is from the map's edge, in world units. */
  { count, clear }: Pick<OffShoreBand, "count" | "clear">,
): [number, number][] {
  const { worldWidth, worldDepth } = surface;
  const step = Math.max(worldWidth, worldDepth) / LOW_STEPS;
  const ground: { x: number; z: number; height: number }[] = [];
  for (let z = clear; z <= worldDepth - clear; z += step) {
    for (let x = clear; x <= worldWidth - clear; x += step) {
      const height = surface.groundHeightAtWorld(
        x - worldWidth / 2,
        z - worldDepth / 2,
      );
      ground.push({ x, z, height });
    }
  }
  if (!ground.length) return [];
  const heights = ground.map((g) => g.height).sort((a, b) => a - b);
  const most = heights[Math.floor((heights.length - 1) * LOW_SHARE)];
  const low = ground.filter((g) => g.height <= most);
  return spreadOut(`${mapId}:low`, count, low.length, (i) => [
    (low[i].x / worldWidth) * surface.width,
    (low[i].z / worldDepth) * surface.height,
  ]);
}

/**
 * Up to `count` of the `choices` places that `placeOf` gives, spread out rather
 * than bunched. The same `seed` always picks the same ones.
 */
function spreadOut(
  seed: string,
  count: number,
  choices: number,
  placeOf: (choice: number) => [number, number],
): [number, number][] {
  if (!choices) return [];
  const random = mulberry32(hashString(seed));
  const places: [number, number][] = [];
  while (places.length < count) {
    let best: [number, number] | undefined;
    let room = -1;
    for (let i = 0; i < TRIES; i++) {
      const at = placeOf(Math.floor(random() * choices));
      const nearest = Math.min(
        ...places.map(([x, y]) => Math.hypot(x - at[0], y - at[1])),
      );
      if (nearest > room) {
        best = at;
        room = nearest;
      }
    }
    // Too few choices for them all are used up once a place comes up twice.
    if (!best || room === 0) break;
    places.push(best);
  }
  return places;
}
