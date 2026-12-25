/**
 * Paints the sea floor in the 3D view as `sea_floor.rs` does for Compile (issue #6687).
 */

import lavaFloor from "../../shared/sea-floor/lava-floor.png";
import seaSpeckle from "../../shared/sea-floor/sea-speckle.png";
import type { SeaFloor } from "./bindings";

/** The depth in elmos at which nothing is left of the author's floor. As in
 *  `sea_floor.rs`, like the two below. */
const FADE = 4;
/** How much brighter and darker the speckle is at most. */
const SPECKLE = 0.208;
/** The mean colour of the picture of lava. */
const LAVA = [178, 28, 0];

/** The pictures that repeat over the floor, with a pixel to each elmo. */
export const SEA_PATTERNS = {
  water: { src: seaSpeckle, side: 128 },
  lava: { src: lavaFloor, side: 512 },
} as const;

/** How much of the floor at `depth` is the sea's. */
export function seaShare(depth: number): number {
  const t = Math.min(1, Math.max(0, depth / FADE));
  return t * t * (3 - 2 * t);
}

export const SEA_FLOOR_UNIFORMS = `
uniform float floorOn;
uniform vec3 floorColour;
uniform float floorPattern;
uniform sampler2D floorMap;`;

/** The number of a pattern for the shader, 0 for a flat colour. */
export const patternNumber = (
  kind: SeaFloor["kind"] | null | undefined,
): number => (kind === "water" ? 1 : kind === "lava" ? 2 : 0);

/**
 * Paints `raw`, the bare floor at `seaDepth`, as `sea_floor.rs` does. It goes in
 * `TILE_FLOOR_CHUNK`, which has worked out the light and the tint there.
 */
export const SEA_FLOOR_CHUNK = `
      vec2 floorAt = vec2( vMapUv.x, 1.0 - vMapUv.y ) * mapWorld;
      vec3 seaSeen = floorColour;
      if ( floorPattern > 1.5 ) {
        seaSeen += texture2D( floorMap, floorAt / ${SEA_PATTERNS.lava.side}.0 ).rgb
          - vec3( ${LAVA.map((part) => `${part}.0`).join(", ")} ) / 255.0;
      } else if ( floorPattern > 0.5 ) {
        float speckle = ( texture2D( floorMap, floorAt / ${SEA_PATTERNS.water.side}.0 ).r * 255.0 - 128.0 ) / 127.0;
        seaSeen += speckle * min( floorColour * ${SPECKLE}, 1.0 - floorColour );
      }
      seaSeen = clamp( seaSeen, 0.0, 1.0 );
      vec3 seaPut = clamp( ( seaSeen - floorCover * seaTint ) / ( 1.0 - floorCover ) / floorLight, 0.0, 1.0 );
      raw = mix( raw, seaPut, smoothstep( 0.0, ${FADE}.0, seaDepth ) );`;
