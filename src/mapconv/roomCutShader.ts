/**
 * The part of the 3D view's ground shader that takes land away where rooms lie (issue #7508), from
 * the mask of `RoomGroundCut`. Without `ROOMS_CUT` it does nothing.
 */

/** Set on the ground's material while rooms take land away. */
export const CUT_DEFINE = "ROOMS_CUT";

const CUT_AT = /* glsl */ `
uniform sampler2D roomsCut;
uniform vec2 roomSquares;
varying vec2 vRoomsAt;
float roomsCutAt( vec2 at ) {
  vec2 part = fract( at );
  vec4 cut = texture2D( roomsCut, ( floor( at ) + 0.5 ) / roomSquares );
  if ( part.y < part.x ) return part.y < 1.0 - part.x ? cut.r : cut.g;
  return part.y > 1.0 - part.x ? cut.b : cut.a;
}`;

export const CUT_VERTEX_HEAD = /* glsl */ `
#ifdef ROOMS_CUT
${CUT_AT}
uniform float roomsBottom;
bool goesDown( vec2 at ) {
  return abs( roomsCutAt( at ) - 0.5 ) < 0.1;
}
#endif`;

/** Goes before the place is projected. A place on the line of land that goes down goes along, so
 *  that the slope starts there. `uv` has the place on the map. */
export const cutVertexChunk = (uv: string) => /* glsl */ `
#ifdef ROOMS_CUT
vRoomsAt = vec2( ${uv}.x, 1.0 - ${uv}.y ) * roomSquares;
if (
  goesDown( vRoomsAt + vec2( 0.01, 0.02 ) ) || goesDown( vRoomsAt + vec2( -0.02, 0.01 ) ) ||
  goesDown( vRoomsAt + vec2( -0.01, -0.02 ) ) || goesDown( vRoomsAt + vec2( 0.02, -0.01 ) )
) transformed.y = roomsBottom;
#endif
`;

export const CUT_FRAGMENT_HEAD = /* glsl */ `
#ifdef ROOMS_CUT
${CUT_AT}
#endif`;

export const CUT_FRAGMENT_CHUNK = /* glsl */ `
#ifdef ROOMS_CUT
if ( roomsCutAt( vRoomsAt ) > 0.9 ) discard;
#endif`;
