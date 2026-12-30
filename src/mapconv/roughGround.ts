/**
 * How a rough material lies on the ground (issue #7483), which Rock and Soil are, and how the
 * tone of grass and sand changes from place to place (issue #7484). `rough.rs` gives Compile the
 * same, and `shared/ground-materials.json` tests both.
 *
 * On steep ground the picture of a rough material is laid on from the side, so that it is not
 * pulled into strips, and layers of stone run along the slope. Where a rule of Automatic ground
 * lays it, its edge goes in and out, and what is above a cliff lies on its ledges too.
 *
 * All of it goes by the place on the map and the height there, in elmos. The layers are only in
 * the shader, because nothing else on the page needs them.
 */

import { smooth } from "./shore";

/** `hash` of `splat.rs`, for whole numbers. */
function hash(x: number, y: number, seed: number): number {
  let n =
    Math.imul(x, 0x8da6b343) ^
    Math.imul(y, 0xd8163841) ^
    Math.imul(seed, 0xcb1ab31f);
  n = Math.imul(n ^ (n >>> 13), 0x5bd1e995);
  return (n ^ (n >>> 15)) >>> 0;
}

/** Noise from 0 to 1, whose shapes are about `side` elmos wide. */
export function noise(
  x: number,
  z: number,
  side: number,
  seed: number,
): number {
  const [across, down] = [x / side, z / side];
  const [column, row] = [Math.floor(across), Math.floor(down)];
  const share = smooth(0, 1, across - column);
  const at = (i: number, j: number) =>
    hash(column + i, row + j, seed) / 0xffffffff;
  const north = at(0, 0) + (at(1, 0) - at(0, 0)) * share;
  const south = at(0, 1) + (at(1, 1) - at(0, 1)) * share;
  return north + (south - north) * smooth(0, 1, down - row);
}

/** How much of a slope that starts at `from` degrees and is whole at `to` there is, at `angle`. */
export function roughSlope(
  { from, to }: { from: number; to: number },
  angle: number,
  x: number,
  z: number,
): number {
  const bays = 0.65 * noise(x, z, 110, 21) + 0.35 * noise(x, z, 27, 22) - 0.5;
  return smooth(from, Math.max(to, from + 0.01), angle + 16 * bays);
}

/** The least that a shore goes up, in elmos, for one that ends at the water. */
const LOWEST = 0.001;

/** How much of a shore there is that ends `top` elmos above the water. `near` is how close the
 *  waterline is, from 0 to 1. */
export function roughShore(
  { near, height, top }: { near: number; height: number; top: number },
  /** About how much of the shore is not there at all, from 0 to 1. */
  gaps: number,
  x: number,
  z: number,
): number {
  const bays = 1.7 * noise(x, z, 190, 23);
  const small = 0.6 * noise(x, z, 41, 24) + 0.3 * noise(x, z, 11, 25);
  const share = Math.min(1, Math.max(0.05, bays + small - 0.75));
  const wide = Math.max(LOWEST, top * share);
  const from = 0.25 + 0.5 * gaps;
  const own =
    0.6 * noise(x, z, 95, 27) +
    0.25 * noise(x, z, 29, 28) +
    0.15 * noise(x, z, 9, 29);
  const there = gaps > 0 ? smooth(from - 0.07, from + 0.07, own) : 1;
  return near * there * (1 - smooth(0.3 * wide, wide, height));
}

/**
 * The rule in the shader, where `ruleHeight` answers the height of a place. `laidRough` says
 * which layers of `materialMap` are rough, and `laidTones` has the tones of each, a column for
 * each tone. They are all 0 for one without any. `laidGaps` has the gaps in a shore of each, or
 * -1 for one with a smooth edge.
 *
 * `roughLayer` answers for a place in the layers of stone how far it is up from the foot of its
 * own and down from the top, how wide the ledge there is, and how much of it there is. `own` is
 * how light the stone is.
 *
 * Where the ground is steeper than 45 degrees, `roughColour` reads the picture as sharp as at 45,
 * because Compile has no smaller pictures to read there.
 */
export const ROUGH_CHUNK = `
uniform float laidRough[ GROUND_LAID ];
uniform mat3 laidTones[ GROUND_LAID ];
uniform float laidGaps[ GROUND_LAID ];
float roughHash( ivec2 at, uint seed ) {
  uint n = ( uint( at.x ) * 0x8da6b343u ) ^ ( uint( at.y ) * 0xd8163841u ) ^ ( seed * 0xcb1ab31fu );
  n = ( n ^ ( n >> 13 ) ) * 0x5bd1e995u;
  return float( n ^ ( n >> 15 ) ) / 4294967295.0;
}
float roughNoise( vec2 place, float side, uint seed ) {
  vec2 at = place / side;
  vec2 corner = floor( at );
  vec2 share = at - corner;
  share *= share * ( 3.0 - 2.0 * share );
  ivec2 cell = ivec2( corner );
  float north = mix( roughHash( cell, seed ), roughHash( cell + ivec2( 1, 0 ), seed ), share.x );
  float south = mix( roughHash( cell + ivec2( 0, 1 ), seed ), roughHash( cell + ivec2( 1, 1 ), seed ), share.x );
  return mix( north, south, share.y );
}
float roughSlope( vec2 slopes, float angle, vec2 place ) {
  float bays = 0.65 * roughNoise( place, 110.0, 21u ) + 0.35 * roughNoise( place, 27.0, 22u ) - 0.5;
  return smoothstep( slopes.x, max( slopes.y, slopes.x + 0.01 ), angle + 16.0 * bays );
}
float roughShore( float near, float height, float top, float gaps, vec2 place ) {
  float bays = 1.7 * roughNoise( place, 190.0, 23u );
  float small = 0.6 * roughNoise( place, 41.0, 24u ) + 0.3 * roughNoise( place, 11.0, 25u );
  float wide = max( ${LOWEST}, top * clamp( bays + small - 0.75, 0.05, 1.0 ) );
  if ( gaps > 0.0 ) {
    float own = 0.6 * roughNoise( place, 95.0, 27u ) + 0.25 * roughNoise( place, 29.0, 28u ) + 0.15 * roughNoise( place, 9.0, 29u );
    float from = 0.25 + 0.5 * gaps;
    near *= smoothstep( from - 0.07, from + 0.07, own );
  }
  return near * ( 1.0 - smoothstep( 0.3 * wide, wide, height ) );
}
vec2 roughRise( vec2 place ) {
  return vec2(
    ruleHeight( place + vec2( 8.0, 0.0 ) ) - ruleHeight( place - vec2( 8.0, 0.0 ) ),
    ruleHeight( place + vec2( 0.0, 8.0 ) ) - ruleHeight( place - vec2( 0.0, 8.0 ) )
  ) / 16.0;
}
float roughFoot( int n ) {
  return float( n ) + 0.8 * ( roughHash( ivec2( n, 0 ), 15u ) - 0.5 );
}
bool roughIsFoot( int n ) {
  return roughHash( ivec2( n, 1 ), 15u ) >= 0.4;
}
vec4 roughLayer( vec2 place, float height, out float own ) {
  float near = roughNoise( place, 37.0, 12u ) - 0.5;
  float push = 90.0 * ( roughNoise( place, 83.0, 13u ) - 0.5 );
  float rag = 34.0 * near + 9.0 * roughNoise( place, 9.0, 19u );
  vec2 block = ( place + vec2( push, - push ) + rag ) / 190.0;
  float slip = roughHash( ivec2( floor( block ) ), 14u );
  vec2 side = min( block - floor( block ), ceil( block ) - block );
  float inside = smoothstep( 0.02, 0.17, min( side.x, side.y ) );
  float bent = height + 0.09 * place.x + 0.05 * place.y
    + 100.0 * ( roughNoise( place, 310.0, 11u ) - 0.5 ) + 9.0 * near + 40.0 * slip;
  float at = bent / 27.0;
  int first = int( floor( at ) ) + 1;
  if ( at < roughFoot( first ) ) first --;
  if ( at < roughFoot( first ) ) first --;
  int last = first + 1;
  for ( int n = 1; n < 4; n ++ ) {
    if ( ! roughIsFoot( first ) ) first --;
    if ( ! roughIsFoot( last ) ) last ++;
  }
  float ledge = roughNoise( place + vec2( 71.0 * float( last & 63 ), 0.0 ), 88.0, 17u );
  int bed = int( floor( ( bent + 5.0 * near ) / 9.0 ) );
  own = 0.6 * roughHash( ivec2( first, 0 ), 16u ) + 0.4 * roughHash( ivec2( bed, 0 ), 18u );
  return vec4(
    ( at - roughFoot( first ) ) * 27.0,
    ( roughFoot( last ) - at ) * 27.0,
    4.0 + 13.0 * roughHash( ivec2( last, 2 ), 15u ),
    smoothstep( 0.38, 0.62, ledge ) * inside
  );
}
float roughDust( vec2 place, float height, float slope ) {
  float steep = smoothstep( 0.5, 0.9, slope );
  if ( steep <= 0.0 ) return 0.0;
  float own;
  vec4 layer = roughLayer( place, height, own );
  float on = 1.0 - smoothstep( 0.45 * layer.z, 0.8 * layer.z, layer.y );
  float here = smoothstep( 0.35, 0.6, roughNoise( place, 21.0, 26u ) );
  return steep * 0.9 * on * layer.w * here * ( 1.0 - smoothstep( 1.2, 2.2, slope ) );
}
vec3 roughRead( float layer, mat2 lie, vec2 place, vec2 stepX, vec2 stepY ) {
  return textureGrad( materialMap, vec3( lie * place, layer ), lie * stepX, lie * stepY ).rgb;
}
vec3 roughColour( float layer, mat2 lie, vec2 place, vec2 stepX, vec2 stepY ) {
  vec2 rise = roughRise( place );
  float slope = length( rise );
  float steep = smoothstep( 0.5, 0.9, slope );
  float side = smoothstep( 0.75, 1.15, slope );
  vec3 colour = vec3( 0.0 );
  if ( side < 1.0 ) colour += ( 1.0 - side ) * roughRead( layer, lie, place, stepX, stepY );
  if ( steep <= 0.0 ) return colour;
  float height = ruleHeight( place );
  float upX = - dot( rise, stepX ) / max( slope, 1.0 );
  float upY = - dot( rise, stepY ) / max( slope, 1.0 );
  float east = smoothstep( 0.35, 0.65, rise.x * rise.x / max( dot( rise, rise ), 1e-6 ) );
  if ( side * east > 0.0 )
    colour += side * east * roughRead( layer, lie, vec2( place.y, - height ), vec2( stepX.y, upX ), vec2( stepY.y, upY ) );
  if ( side * ( 1.0 - east ) > 0.0 )
    colour += side * ( 1.0 - east ) * roughRead( layer, lie, vec2( place.x, - height ), vec2( stepX.x, upX ), vec2( stepY.x, upY ) );
  float own;
  vec4 at = roughLayer( place, height, own );
  float lip = ( 1.0 - smoothstep( 0.5 * at.z, at.z, at.y ) ) * at.w;
  float foot = ( 1.0 - smoothstep( 0.0, 11.0, at.x ) ) * ( 0.3 + 0.7 * at.w );
  float shade = 0.8 + 0.4 * own + 0.18 * lip - 0.26 * foot;
  return colour * mix( 1.0, shade, steep );
}
vec3 roughTone( mat3 tones, vec2 place ) {
  float large = roughNoise( place, 640.0, 31u );
  float small = roughNoise( place, 170.0, 32u );
  float fine = roughNoise( place, 48.0, 33u );
  float up = smoothstep( 20.0, 260.0, ruleHeight( place ) ) - 0.3;
  float light = smoothstep( 0.28, 0.72, 0.55 * large + 0.3 * small + 0.15 * fine + 0.25 * up );
  float slope = length( roughRise( place ) );
  float bare = smoothstep( 0.3, 0.52, slope + 0.5 * ( 0.6 * small + 0.4 * fine - 0.5 ) );
  return mix( mix( tones[ 0 ], tones[ 1 ], light ), tones[ 2 ], 0.75 * bare );
}`;
