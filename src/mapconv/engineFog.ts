/**
 * The haze of a map as the engine draws it (issue #7523). Fog start and Fog end are shares of
 * how far the engine sees, which goes with the camera and the size of the map.
 */

import * as THREE from "three";
import type { MapAppearance } from "./bindings";
import { COLOUR_DEFAULTS, NUMBER_DEFAULTS } from "./mapinfoForm";
import { clearOfFog } from "./noFog";
import type { Rgb } from "./skyPanorama";

/** The furthest the engine sees, in elmos, whatever the camera (`GlobalRendering.cpp`). */
const FURTHEST = 32768;

/**
 * How far the engine sees, in elmos, as `UpdateViewRange` in `Camera.cpp` has it. `x` and `z`
 * are from the north west corner of the map. `down` is 1 for a camera that looks straight
 * down and 0 for one that looks level or up. `lowest` is the lowest ground.
 */
export function viewRange(
  camera: { x: number; y: number; z: number; down: number },
  map: { width: number; height: number; lowest: number },
): number {
  const { x, y, z, down } = camera;
  const edge = Math.hypot(
    Math.max(x, map.width - x),
    Math.max(z, map.height - z),
  );
  const above = 2 * (y - Math.max(0, map.lowest));
  return Math.min(Math.max(above, (1 + down) * edge), FURTHEST);
}

export interface MapFog {
  colour: Rgb;
  start: number;
  end: number;
}

/** The fog of a map, with the engine's own values where it sets none. Null for a map with
 *  nothing known of it, and for fog that starts further off than the engine sees. */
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
 * as the engine does. three.js goes by the depth into the picture, which leaves the corners
 * clearer, and eases in and out. This changes three's shaders for the whole app, and no other
 * scene in it has fog.
 */
export function drawFogAsEngine(): void {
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
  float fogFactor = clamp( ( length( vFogPlace ) - fogNear ) / ( fogFar - fogNear ), 0.0, 1.0 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;
}
