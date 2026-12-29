/**
 * The ground's normal in the 3D map preview, patched in after three's
 * `normal_fragment_maps`. Like `normalsTex` in the engine's SMFFragProg.glsl,
 * it comes from the relief on every map, so hills and cliffs take light and
 * shade from the sun. Detail normals, when the map has them, mix into it.
 * three does not recompute the normal of a displaced plane, so without this
 * the ground would stay flat to the light. `reliefUv` is as in `fineGrid.ts`.
 */
export const GROUND_NORMAL_CHUNK = `
// World axes here are the engine's: +x east, +y up, +z south.
vec3 ground = vec3( 0.0, 1.0, 0.0 );
if ( reliefOn > 0.5 ) {
  vec2 at = vMapUv * reliefUv.xy + reliefUv.zw;
  vec2 du = vec2( reliefTexel.x, 0.0 );
  vec2 dv = vec2( 0.0, reliefTexel.y );
  float dx = ( texture2D( reliefMap, at + du ).x - texture2D( reliefMap, at - du ).x )
    * reliefScale * reliefUv.x / ( 2.0 * reliefTexel.x * planeSize.x );
  // The map's v runs north, against +z.
  float dz = -( texture2D( reliefMap, at + dv ).x - texture2D( reliefMap, at - dv ).x )
    * reliefScale * reliefUv.y / ( 2.0 * reliefTexel.y * planeSize.y );
  ground = normalize( vec3( -dx, 1.0, -dz ) );
}
if ( dntsOn > 0.5 || blendOn > 0.5 ) {
  vec3 tTangent = normalize( cross( ground, vec3( -1.0, 0.0, 0.0 ) ) );
  vec3 sTangent = cross( ground, tTangent );
  mat3 stn = mat3( sTangent, tTangent, ground );
  if ( blendOn > 0.5 ) {
    vec4 dt = texture2D( blendNormal, vMapUv );
    ground = normalize( mix( ground, stn * ( dt.xyz * 2.0 - 1.0 ), dt.a ) );
  }
  if ( dntsOn > 0.5 ) {
    ground = normalize( mix( ground, normalize( stn * dntsSum.xyz ), dntsMix ) );
  }
}
normal = normalize( ( viewMatrix * vec4( ground, 0.0 ) ).xyz );
`;
