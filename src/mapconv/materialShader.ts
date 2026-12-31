import * as THREE from "three";
import type { Material } from "./mapDoc";
import { CELL_CHUNK, CELLS } from "./materialCells";
import { ROUGH_CHUNK } from "./roughGround";
import { SLANTED_CHUNK } from "./slantedWalls";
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

/** Defined for a map where a rule of Automatic ground is on. */
export const RULES_DEFINE = "GROUND_RULES";

/** Defined for a map where a material with `cells` shows. Without one, and without one that is
 *  turned on walls, `materialAt` is the read of `materialMap` that it was before there were any. */
export const CELLS_DEFINE = "GROUND_CELLS";

/** Defined for a map where a material shows that is turned on slanted walls. */
export const WALLS_DEFINE = "GROUND_WALLS";

/** Defined for a map where a material shows that is rough or has tones, as the number of layers
 *  that `materialMap` has. */
export const LAID_DEFINE = "GROUND_LAID";

const ANY = [COVER_DEFINE, PAINT_DEFINE, RULES_DEFINE]
  .map((name) => `defined( ${name} )`)
  .join(" || ");

/**
 * The rules read the height of the ground from `reliefMap`, so they follow a stroke of the
 * Sculpt brush. What rooms make of the land is added to that, as Compile does. `rulesPlane` is the layer of `paintMap` that has where each rule is kept off
 * and, in the last channel, how close the waterline is. `ruleLayers` has the materials of
 * Slopes, Shore and Sea bed, and one that is off is below 0.
 */
export const COVER_UNIFORMS = `
#if ${ANY}
uniform sampler2DArray materialMap;
#if defined( ${RULES_DEFINE} ) || defined( ${WALLS_DEFINE} ) || defined( ${LAID_DEFINE} )
float ruleHeight( vec2 place ) {
  vec2 at = vec2( place.x, mapWorld.y - place.y ) / mapWorld;
  vec2 own = texture2D( reliefMap, at * reliefUv.xy + reliefUv.zw ).xy;
  return seaFloor.x + own.x * seaFloor.y + own.y;
}
#endif
#ifdef ${CELLS_DEFINE}${CELL_CHUNK}
#endif
#ifdef ${WALLS_DEFINE}${SLANTED_CHUNK}
#endif
#ifdef ${LAID_DEFINE}${ROUGH_CHUNK}
#endif
#if defined( ${CELLS_DEFINE} ) || defined( ${WALLS_DEFINE} ) || defined( ${LAID_DEFINE} )
vec3 materialAt( float layer, mat2 lie, vec2 place, vec2 stepX, vec2 stepY ) {
#ifdef ${WALLS_DEFINE}
  if ( layer == wallLayer && isSlanted( place ) ) lie = slantedLie( lie );
#endif
#ifdef ${CELLS_DEFINE}
  if ( layer == cellLayer )
    return cellColour( lie * place * ${CELLS}.0, lie * stepX * ${CELLS}.0, lie * stepY * ${CELLS}.0 );
#endif
#ifdef ${LAID_DEFINE}
  bool isLaid = laidRough[ int( layer ) ] > 0.5;
  bool isToned = laidTones[ int( layer ) ][ 0 ].x > 0.0;
  if ( isLaid || isToned ) {
    vec3 colour = isLaid ? roughColour( layer, lie, place, stepX, stepY ) : roughRead( layer, lie, place, stepX, stepY );
    if ( isToned ) colour *= roughTone( laidTones[ int( layer ) ], place );
    return min( colour, 1.0 );
  }
#endif
  return textureGrad( materialMap, vec3( lie * place, layer ), lie * stepX, lie * stepY ).rgb;
}
#else
#define materialAt( layer, lie, place, stepX, stepY ) textureGrad( materialMap, vec3( lie * place, layer ), lie * stepX, lie * stepY ).rgb
#endif
#endif
#if defined( ${PAINT_DEFINE} ) || defined( ${RULES_DEFINE} )
uniform sampler2DArray paintMap;
#endif
#ifdef ${RULES_DEFINE}
uniform float rulesPlane;
uniform vec3 ruleLayers;
uniform mat2 ruleLies[ 3 ];
uniform vec2 ruleSlopes;
uniform vec2 ruleShore;
float ruleStep( float a, float b, float x ) {
  if ( b <= a ) return x >= b ? 1.0 : 0.0;
  float t = clamp( ( x - a ) / ( b - a ), 0.0, 1.0 );
  return t * t * ( 3.0 - 2.0 * t );
}
#endif
#ifdef ${COVER_DEFINE}
uniform float coverLayer;
uniform mat2 coverLie;
#endif
#ifdef ${PAINT_DEFINE}
uniform float paintLayers[ ${PAINT_DEFINE} * 4 ];
uniform mat2 paintLies[ ${PAINT_DEFINE} * 4 ];
#endif`;

/**
 * Makes `raw`, the colour of the ground's picture, that of the material that covers it, and
 * lays the rules of Automatic ground over that by the contract of issue #7359, wherever the map shows no terrain tile. It comes before `TILE_FLOOR_CHUNK`, as Compile
 * covers the picture before all that goes on it. Each layer of `materialMap` is a material
 * with its north in the first row.
 *
 * The slopes are those of the place on the map, which has no step where the picture starts
 * again. They are an elmo long at least, which is a pixel of the compiled ground.
 */
export const COVER_CHUNK = `
#if ${ANY}
  vec2 groundPlace = vec2( vMapUv.x, 1.0 - vMapUv.y ) * mapWorld;
  vec2 groundStepX = dFdx( groundPlace );
  vec2 groundStepY = dFdy( groundPlace );
#endif
#ifdef ${COVER_DEFINE}
  if ( texture2D( tileSeas, vec2( vMapUv.x, 1.0 - vMapUv.y ) ).x < 0.5 ) {
    groundStepX /= min( 1.0, max( length( groundStepX ), 1e-6 ) );
    groundStepY /= min( 1.0, max( length( groundStepY ), 1e-6 ) );
    raw = materialAt( coverLayer, coverLie, groundPlace, groundStepX, groundStepY );
  }
#endif
#ifdef ${RULES_DEFINE}
  if ( texture2D( tileSeas, vec2( vMapUv.x, 1.0 - vMapUv.y ) ).x < 0.5 ) {
    groundStepX /= min( 1.0, max( length( groundStepX ), 1e-6 ) );
    groundStepY /= min( 1.0, max( length( groundStepY ), 1e-6 ) );
    vec4 rulesOff = texture( paintMap, vec3( vMapUv.x, 1.0 - vMapUv.y, rulesPlane ) );
    float ruleAt = ruleHeight( groundPlace );
    vec2 ruleRise = vec2(
      ruleHeight( groundPlace + vec2( 8.0, 0.0 ) ) - ruleHeight( groundPlace - vec2( 8.0, 0.0 ) ),
      ruleHeight( groundPlace + vec2( 0.0, 8.0 ) ) - ruleHeight( groundPlace - vec2( 0.0, 8.0 ) )
    ) / 16.0;
    float ruleAngle = degrees( atan( length( ruleRise ) ) );
    vec3 ruleAmounts = vec3(
      ruleStep( ruleSlopes.x, ruleSlopes.y, ruleAngle ),
      rulesOff.a * ( 1.0 - ruleStep( ruleShore.x * 0.75, ruleShore.x, ruleAt ) )
        * ( 1.0 - ruleStep( ruleShore.y - 5.0, ruleShore.y, ruleAngle ) ),
      ruleStep( 0.0, 4.0, - ruleAt )
    );
#ifdef ${LAID_DEFINE}
    if ( ruleLayers.x >= 0.0 && laidRough[ int( ruleLayers.x ) ] > 0.5 ) {
      ruleAmounts.x = roughSlope( ruleSlopes, ruleAngle, groundPlace );
      if ( ruleAmounts.x > 0.0 )
        ruleAmounts.x *= 1.0 - roughDust( groundPlace, ruleAt, length( ruleRise ) );
    }
    float shoreGaps = ruleLayers.y < 0.0 ? - 1.0 : laidGaps[ int( ruleLayers.y ) ];
    if ( shoreGaps >= 0.0 )
      ruleAmounts.y = roughShore( rulesOff.a, ruleAt, ruleShore.x, shoreGaps, groundPlace )
        * ( 1.0 - ruleStep( ruleShore.y - 5.0, ruleShore.y, ruleAngle ) );
#endif
    ruleAmounts *= 1.0 - rulesOff.rgb;
    for ( int n = 2; n >= 0; n -- ) {
      if ( ruleLayers[ n ] < 0.0 || ruleAmounts[ n ] <= 0.0 ) continue;
      mat2 lie = ruleLies[ n ];
      raw = mix( raw, materialAt( ruleLayers[ n ], lie, groundPlace, groundStepX, groundStepY ),
        ruleAmounts[ n ] );
    }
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
      paintSum += amounts[ n ]
        * materialAt( paintLayers[ plane ], lie, groundPlace, groundStepX, groundStepY );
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
