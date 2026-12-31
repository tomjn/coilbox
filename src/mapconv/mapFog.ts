/**
 * The haze of a map as a game shows it (issue #7523). Fog start and Fog end are shares of how
 * far the game sees, which goes with the camera and the size of the map.
 */

import * as THREE from "three";
import type { MapAppearance } from "./bindings";
import { COLOUR_DEFAULTS, NUMBER_DEFAULTS } from "./mapinfoForm";
import { clearOfFog } from "./noFog";
import type { Rgb } from "./skyPanorama";

/** No game sees further than this, in elmos. */
const FURTHEST = 32768;

/**
 * How far a game sees, in elmos. What an author notices of it:
 *
 * - High over the map, the way down to the lowest ground is half of it. The sea counts as
 *   ground.
 * - Low down it is the way to the corner of the map that is furthest off, measured flat. The
 *   more the camera tilts down, the further it goes, up to twice as far straight down.
 *
 * The longer of the two counts. `x` and `z` are from the north west corner of the map, and
 * `down` is how far the camera tilts, from 0 for level to 1 for straight down.
 */
export function sightRange(
  camera: { x: number; y: number; z: number; down: number },
  map: { width: number; height: number; lowest: number },
): number {
  const corners = [0, map.width].flatMap((x) =>
    [0, map.height].map((z) => Math.hypot(camera.x - x, camera.z - z)),
  );
  const low = Math.max(...corners) * (1 + camera.down);
  const high = (camera.y - Math.max(map.lowest, 0)) * 2;
  return Math.min(FURTHEST, Math.max(low, high));
}

export interface MapFog {
  colour: Rgb;
  start: number;
  end: number;
}

/** The fog of a map, with what a game takes where the map sets none. Null for a map with
 *  nothing known of it, and for fog that starts further off than a game sees. */
export function mapFog(app?: MapAppearance | null): MapFog | null {
  if (!app || clearOfFog(app.fogStart)) return null;
  return {
    colour: app.fogColor ?? COLOUR_DEFAULTS.fogColor,
    start: app.fogStart ?? NUMBER_DEFAULTS.fogStart,
    end: app.fogEnd ?? NUMBER_DEFAULTS.fogEnd,
  };
}

let chunksSet = false;

/**
 * Has three.js draw fog by the straight distance from the camera, evenly from start to end,
 * as a game does. three.js goes by the depth into the picture, which leaves the corners
 * clearer, and eases in and out. This changes three's shaders for the whole app, and no other
 * scene in it has fog.
 */
export function drawFogByDistance(): void {
  if (chunksSet) return;
  chunksSet = true;
  const chunks = THREE.ShaderChunk as Record<string, string>;
  chunks.fog_pars_vertex = `
#ifdef USE_FOG
  varying vec3 vFogPlace;
#endif`;
  chunks.fog_vertex = `
#ifdef USE_FOG
  vFogPlace = mvPosition.xyz;
#endif`;
  chunks.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogNear;
  uniform float fogFar;
  varying vec3 vFogPlace;
#endif`;
  chunks.fog_fragment = `
#ifdef USE_FOG
  float haze = ( length( vFogPlace ) - fogNear ) / ( fogFar - fogNear );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, clamp( haze, 0.0, 1.0 ) );
#endif`;
}
