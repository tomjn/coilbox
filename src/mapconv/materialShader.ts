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
/** Defined for a map with paint, as the number of layers that has. Each has four materials. */
export const PAINT_DEFINE = "GROUND_PAINT";

export const COVER_UNIFORMS = `
#if defined( ${COVER_DEFINE} ) || defined( ${PAINT_DEFINE} )
uniform sampler2DArray materialMap;
#endif
#ifdef ${COVER_DEFINE}
uniform float coverLayer;
uniform mat2 coverLie;
#endif
#ifdef ${PAINT_DEFINE}
uniform sampler2DArray paintMap;
uniform float paintLayers[ ${PAINT_DEFINE} * 4 ];
uniform mat2 paintLies[ ${PAINT_DEFINE} * 4 ];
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
#if defined( ${COVER_DEFINE} ) || defined( ${PAINT_DEFINE} )
  vec2 groundPlace = vec2( vMapUv.x, 1.0 - vMapUv.y ) * mapWorld;
  vec2 groundStepX = dFdx( groundPlace );
  vec2 groundStepY = dFdy( groundPlace );
#endif
#ifdef ${COVER_DEFINE}
  if ( texture2D( tileSeas, vec2( vMapUv.x, 1.0 - vMapUv.y ) ).x < 0.5 ) {
    groundStepX /= min( 1.0, max( length( groundStepX ), 1e-6 ) );
    groundStepY /= min( 1.0, max( length( groundStepY ), 1e-6 ) );
    raw = textureGrad( materialMap, vec3( coverLie * groundPlace, coverLayer ),
      coverLie * groundStepX, coverLie * groundStepY ).rgb;
  }
#endif`;

/**
 * Paints `raw` after `PATCH_CHUNK`, in the values of the pictures, as Compile does. `paintMap`
 * is the whole map with its north in the first row. It has how much there is of each material
 * for every 4 elmos, and four materials to a layer. A material whose layer is below 0 cannot
 * be shown. Under a painted sea the paint goes on what the floor is seen as, as a patch does.
 */
export const PAINT_CHUNK = `
#ifdef ${PAINT_DEFINE}
  groundStepX /= min( 1.0, max( length( groundStepX ), 1e-6 ) );
  groundStepY /= min( 1.0, max( length( groundStepY ), 1e-6 ) );
  vec3 paintSum = vec3( 0.0 );
  float paintAll = 0.0;
  for ( int layer = 0; layer < ${PAINT_DEFINE}; layer ++ ) {
    vec4 amounts = texture( paintMap, vec3( vMapUv.x, 1.0 - vMapUv.y, float( layer ) ) );
    for ( int n = 0; n < 4; n ++ ) {
      int plane = layer * 4 + n;
      if ( amounts[ n ] <= 0.0 || paintLayers[ plane ] < 0.0 ) continue;
      mat2 lie = paintLies[ plane ];
      paintSum += amounts[ n ] * textureGrad( materialMap,
        vec3( lie * groundPlace, paintLayers[ plane ] ),
        lie * groundStepX, lie * groundStepY ).rgb;
      paintAll += amounts[ n ];
    }
  }
  if ( paintAll > 0.0 ) {
    if ( seaOn > 0.5 && seaDepth > 0.0 ) {
      vec3 seen = mix( min( raw * floorLight, 1.0 ), seaTint, floorCover );
      seen = seen * ( 1.0 - paintAll ) + paintSum;
      raw = ( seen - floorCover * seaTint ) / ( 1.0 - floorCover ) / floorLight;
      raw = clamp( raw, 0.0, 1.0 );
    } else {
      raw = raw * ( 1.0 - paintAll ) + paintSum;
    }
  }
#endif`;
