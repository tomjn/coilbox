import * as THREE from "three";
import type { Material } from "./mapDoc";
import { turnOf } from "./tileTurn";

/** How a material lies on the ground: what takes a place in elmos from the map's north west
 *  corner to its place in the material's picture, where 1 is the picture's whole side. */
export function materialLie(
  { tileSize, angle }: Pick<Material, "tileSize" | "angle">,
  { width, height }: { width: number; height: number },
): THREE.Matrix2 {
  const { cos, sin } = turnOf(angle);
  const down = (tileSize * height) / width;
  return new THREE.Matrix2(
    cos / tileSize,
    sin / tileSize,
    -sin / down,
    cos / down,
  );
}

/** Defined for a map with a cover. Without one the ground's shader is what it is without this
 *  code, to the last bit of each colour. */
export const COVER_DEFINE = "GROUND_COVER";

export const COVER_UNIFORMS = `
#ifdef ${COVER_DEFINE}
uniform float coverLayer;
uniform mat2 coverLie;
uniform sampler2DArray materialMap;
#endif`;

/**
 * Makes `raw`, the colour of the ground's picture, that of the material that covers it,
 * wherever the map shows no terrain tile. It comes before `TILE_FLOOR_CHUNK`, as Compile
 * covers the picture before all that goes on it. Each layer of `materialMap` is a material
 * with its north in the first row.
 *
 * The slopes are those of the place on the map, which has no step where the picture starts
 * again. They are an elmo long at least, which is a pixel of the compiled ground.
 */
export const COVER_CHUNK = `
#ifdef ${COVER_DEFINE}
  vec2 groundPlace = vec2( vMapUv.x, 1.0 - vMapUv.y ) * mapWorld;
  vec2 groundStepX = dFdx( groundPlace );
  vec2 groundStepY = dFdy( groundPlace );
  if ( texture2D( tileSeas, vec2( vMapUv.x, 1.0 - vMapUv.y ) ).x < 0.5 ) {
    groundStepX /= min( 1.0, max( length( groundStepX ), 1e-6 ) );
    groundStepY /= min( 1.0, max( length( groundStepY ), 1e-6 ) );
    raw = textureGrad( materialMap, vec3( coverLie * groundPlace, coverLayer ),
      coverLie * groundStepX, coverLie * groundStepY ).rgb;
  }
#endif`;
