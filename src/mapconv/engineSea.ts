import type { MapAppearance, SeaPaint } from "./bindings";
import { COLOUR_DEFAULTS, WATER_ALPHA_DEFAULT } from "./mapinfoForm";
import { SEA_FLOOR_CHUNK, SEA_FLOOR_UNIFORMS } from "./seaFloorShader";
import type { Rgb } from "./skyPanorama";

/** The engine draws `surfaceColor` at 0.4 of its brightness (`BumpWater.cpp`). */
const SURFACE_GAIN = 0.4;

/** How bright the engine draws a `baseColor` of 1 (`SMF_INTENSITY_MULT`). */
const FLOOR_GAIN = 210 / 255;

/** What the engine's surface covers of what is under it whatever its
 * `surfaceAlpha`, and what each 1 of that adds (`BumpWaterFS.glsl`). */
const COVER_STEP = 0.1;

/** Elmos of depth over which the light on the floor, and what `surfaceAlpha` adds,
 * come in. As in `ta_water.rs`. */
const LIGHT_DEPTH = 10;
const SURFACE_DEPTH = 5.3;

/** The water of a map as the engine takes it from `mapinfo.lua`, where a value that the
 *  map does not set has the engine's own default (`MapInfo.cpp`). */
export interface EngineSea {
  /** `baseColor`, `minColor` and `absorb`, which light the ground under water. */
  base: Rgb;
  min: Rgb;
  absorb: Rgb;
  /** `surfaceColor` and `surfaceAlpha`, which are the surface over it. */
  surface: Rgb;
  alpha: number;
  /** The engine's own sky as the water mirrors it: `skyColor`, half in the colour of the
   *  fog (`ModernSkyFS.glsl`). The clouds in it drift, and are left out. */
  sky: Rgb;
}

/** Null where the engine's rule is not for the view to draw: for a map with nothing known
 *  of it, one with void for water, and one whose sea floor is painted. */
export function engineSea(app?: MapAppearance | null): EngineSea | null {
  if (!app || app.voidWater || paintedSea(app)) return null;
  const sky = app.skyColor ?? COLOUR_DEFAULTS.skyColor;
  const fog = app.fogColor ?? COLOUR_DEFAULTS.fogColor;
  return {
    base: app.waterBaseColor ?? [0, 0, 0],
    min: app.waterMinColor ?? [0, 0, 0],
    absorb: app.waterAbsorb ?? [0, 0, 0],
    surface: app.waterColor ?? COLOUR_DEFAULTS.waterSurfaceColor,
    alpha: app.waterAlpha ?? WATER_ALPHA_DEFAULT,
    sky: mean(sky, fog),
  };
}

/**
 * What the engine does to the floor of a sea imported from Total Annihilation,
 * which the import paints to come out right under it (`ta_water.rs`). On the
 * scale of the floor's own picture.
 */
export interface PaintedSea {
  /** The light on a deep floor, where 1 is that of dry ground. */
  light: Rgb;
  tint: Rgb;
  /** How much of a deep floor the tint covers. */
  cover: number;
}

/** Null for a map whose sea floor is not painted. The import marks one that is by
 * a `surfaceAlpha` above 1. */
export function paintedSea(app?: MapAppearance | null): PaintedSea | null {
  const { waterAlpha, waterColor, waterBaseColor } = app ?? {};
  if (!waterAlpha || waterAlpha <= 1 || !waterColor || !waterBaseColor)
    return null;
  return {
    light: scaled(waterBaseColor, FLOOR_GAIN),
    tint: scaled(waterColor, SURFACE_GAIN),
    cover: COVER_STEP + COVER_STEP * waterAlpha,
  };
}

/** The same as Compile takes it, or undefined for a map whose floor is not painted. */
export function seaPaint(app?: MapAppearance | null): SeaPaint | undefined {
  const sea = paintedSea(app);
  return sea ? { ...sea, tint: scaled(sea.tint, 255) } : undefined;
}

/**
 * How far apart two colours can be, of 255, to be taken for one. The sea of an imported
 * map and that of its world's tiles were up to 3.6 apart on four maps of three worlds, and
 * those of Archipelago and Greenworld are 39.
 */
const SAME_COLOUR = 8;

/** Whether a floor painted for `own` comes out in other colours in the water of `now`. */
export function otherPaint(own: SeaPaint, now?: SeaPaint): boolean {
  if (!now) return true;
  // The colours a black and a white floor would have if light did not stop at white. Any
  // other is between them.
  const shown = ({ light, tint, cover }: SeaPaint) =>
    [0, 1, 2].flatMap((c) => {
      const black = cover * tint[c];
      return [black, black + 255 * light[c] * (1 - cover)];
    });
  const theirs = shown(now);
  return shown(own).some((part, i) => Math.abs(part - theirs[i]) > SAME_COLOUR);
}

/** Whether some floor comes out in the colour `wanted`, of 255, in deep water. */
export function canShow(
  wanted: readonly number[],
  { cover, tint, light }: SeaPaint,
): boolean {
  return wanted.every((part, c) => {
    const black = cover * tint[c];
    const white = black + 255 * light[c] * (1 - cover);
    return part >= black - SAME_COLOUR && part <= white + SAME_COLOUR;
  });
}

/** How a terrain tile covers a place on the map. */
export interface TileSea {
  /** Where the water that the tile was made for is on the map, in elmos above the map's. */
  level: number;
  /** Whether its picture shows a sea there, and not the ground itself. */
  hasSea: boolean;
}

/** A square of the map as the shader takes it: 0 for the author's ground, 1 for a tile
 *  with no sea and 2 for one with a sea, then the level of the tile's own water. */
export const tileSeaTexel = (tile: TileSea | null): [number, number] =>
  tile ? [tile.hasSea ? 2 : 1, tile.level] : [0, 0];

/**
 * What is under the sea past the map's edge, or null where the map has none there. The
 * engine's own sky is `planeColor` below the horizon, half mixed with the fog's colour
 * however far off the fog is. A skybox has no fog in it.
 */
export function outerFloor(
  app: MapAppearance | null | undefined,
  skyBox: boolean,
): Rgb | null {
  const plane = app?.waterPlaneColor;
  if (!plane || app.voidWater) return null;
  if (skyBox) return plane;
  const fog = app.fogColor ?? COLOUR_DEFAULTS.fogColor;
  return mean(plane, fog);
}

/** The colour of the sea the engine draws past the map's edge, or null where the map has
 *  none there: its surface over {@link outerFloor}. */
export function outerSea(
  app: MapAppearance | null | undefined,
  skyBox: boolean,
): Rgb | null {
  const under = outerFloor(app, skyBox);
  if (!app || !under) return null;
  const surface = app.waterColor ?? COLOUR_DEFAULTS.waterSurfaceColor;
  const cover =
    COVER_STEP + COVER_STEP * (app.waterAlpha ?? WATER_ALPHA_DEFAULT);
  const mixed = (i: 0 | 1 | 2) =>
    under[i] * (1 - cover) + surface[i] * SURFACE_GAIN * cover;
  return [mixed(0), mixed(1), mixed(2)];
}

function mean(a: Rgb, b: Rgb): Rgb {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function scaled([r, g, b]: Rgb, by: number): Rgb {
  return [r * by, g * by, b * by];
}

export const PAINTED_SEA_UNIFORMS = `
uniform float seaOn;
uniform vec2 seaFloor;
uniform vec3 seaLight;
uniform vec3 seaTint;
uniform float seaCover;
uniform sampler2D tileSeas;${SEA_FLOOR_UNIFORMS}`;

/**
 * Makes `raw`, the colour of the ground's picture, what Compile puts on the floor where a
 * terrain tile is under water (`Floor::paint` in `tile_ground.rs`). The tile's own sea is
 * to come out as it is in the picture. With no kind of sea it is the ground itself, and
 * stays as the author's own does. The tile's land is for the water to tint, or a field put
 * in the sea would look dry. All but the tile's own sea is painted over where the author
 * wants the sea floor painted. `tileSeas` has a texel for each square of the map, from
 * {@link tileSeaTexel}, with the north in its first row.
 */
export const TILE_FLOOR_CHUNK = `
  float seaDepth = -( seaFloor.x + texture2D( reliefMap, vMapUv * reliefUv.xy + reliefUv.zw ).x * seaFloor.y );
  vec3 floorLight = mix( vec3( 1.0 ), seaLight, clamp( seaDepth / ${LIGHT_DEPTH}.0, 0.0, 1.0 ) );
  float floorCover = mix( ${COVER_STEP}, seaCover, clamp( seaDepth / ${SURFACE_DEPTH}, 0.0, 1.0 ) );
  if ( seaOn > 0.5 && seaDepth > 0.0 ) {
    float heightStep = seaFloor.y / 65535.0;
    vec2 tileSea = texture2D( tileSeas, vec2( vMapUv.x, 1.0 - vMapUv.y ) ).xy;
    if ( tileSea.x > 1.5 && -seaDepth <= tileSea.y ) {
      raw = ( raw - floorCover * seaTint ) / ( 1.0 - floorCover ) / floorLight;
      raw = clamp( raw, 0.0, 1.0 );
    } else if ( tileSea.x > 1.5 || ( tileSea.x > 0.5 && seaDepth >= heightStep
      && -seaDepth >= tileSea.y - heightStep ) ) {
      raw /= floorLight;
      raw = min( raw * sqrt( 1.0 / max( 1.0, max( raw.r, max( raw.g, raw.b ) ) ) ), 1.0 );
    }
    if ( floorOn > 0.5 && !( tileSea.x > 1.5 && -seaDepth <= tileSea.y ) ) {${SEA_FLOOR_CHUNK}
    }
  }`;

export const PATCH_UNIFORMS = `
uniform float patchOn;
uniform sampler2D patchMap;`;

/**
 * Puts the patches on `raw`, the ground's own colour, after {@link TILE_FLOOR_CHUNK}, as
 * Compile does (`mix` in `patch_ground.rs`). Under a painted sea they go on what the floor
 * is seen as, and that is painted again. The floor can be no darker than black and no
 * brighter than white, so a very bright patch in deep water comes out darker. `patchMap` is
 * the whole map, its colours multiplied by the alpha.
 */
export const PATCH_CHUNK = `
  if ( patchOn > 0.5 ) {
    vec4 over = texture2D( patchMap, vMapUv );
    if ( over.a > 0.0 && seaOn > 0.5 && seaDepth > 0.0 ) {
      vec3 seen = mix( min( raw * floorLight, 1.0 ), seaTint, floorCover );
      seen = seen * ( 1.0 - over.a ) + over.rgb;
      raw = ( seen - floorCover * seaTint ) / ( 1.0 - floorCover ) / floorLight;
      raw = clamp( raw, 0.0, 1.0 );
    } else {
      raw = raw * ( 1.0 - over.a ) + over.rgb;
    }
  }`;

/**
 * Draws `raw`, the floor's own colour, as the engine shows it, after
 * {@link TILE_FLOOR_CHUNK}. The floor is drawn first, and stops at white before the tint
 * goes over it. `seaFloor` is the lowest height and the range above it, in elmos.
 */
export const PAINTED_SEA_CHUNK = `
  if ( seaOn > 0.5 && seaDepth > 0.0 )
    raw = mix( min( raw * floorLight, 1.0 ), seaTint, floorCover );`;

/**
 * Lights a deep painted floor as level ground, whatever its slope, for after the
 * ground's own normal. The engine does the same up to a slope that no floor the
 * import makes goes past (`level_floor` in `ta_water.rs`).
 */
export const PAINTED_SEA_NORMAL_CHUNK = `
float seaFade = seaOn > 0.5
  ? clamp( -( seaFloor.x + texture2D( reliefMap, vMapUv * reliefUv.xy + reliefUv.zw ).x * seaFloor.y ) / ${LIGHT_DEPTH}.0, 0.0, 1.0 )
  : 0.0;
normal = normalize( mix( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz, seaFade ) );
`;

/**
 * The mean colour of a painted sea as it is shown, which is the colour the import
 * gives the map's water. {@link outerSea} cannot always reach it: a dark sea under
 * a pale sky would need a `planeColor` below 0. `pixels` is the ground's picture as
 * RGBA, `width` pixels across, and `heightAt` the ground's height in elmos at one
 * of them. A terrain tile does not count, because it can be from another world. Null
 * where nothing else is under water.
 */
export function meanSea(
  { light, tint, cover }: PaintedSea,
  pixels: Uint8ClampedArray,
  width: number,
  heightAt: (x: number, y: number) => number,
  isTile: (x: number, y: number) => boolean = () => false,
): Rgb | null {
  const sum: Rgb = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < pixels.length / 4; i++) {
    const [x, y] = [i % width, Math.floor(i / width)];
    const depth = -heightAt(x, y);
    if (depth <= 0 || isTile(x, y)) continue;
    count++;
    const lit = Math.min(depth / LIGHT_DEPTH, 1);
    const covered =
      COVER_STEP + (cover - COVER_STEP) * Math.min(depth / SURFACE_DEPTH, 1);
    for (const c of [0, 1, 2]) {
      const floor = (pixels[i * 4 + c] / 255) * (1 + (light[c] - 1) * lit);
      const shown = Math.min(floor, 1);
      sum[c] += shown * (1 - covered) + tint[c] * covered;
    }
  }
  return count > 0 ? scaled(sum, 1 / count) : null;
}

export const ENGINE_FLOOR_UNIFORMS = `
uniform float waterOn;
uniform float waterScale;
uniform vec3 waterBase;
uniform vec3 waterMin;
uniform vec3 waterAbsorb;`;

/**
 * Draws the ground under water as the engine does (`GetShadeInt` in `SMFFragProg.glsl`), for
 * after the ground is lit. The ground's own colour is multiplied by `waterBase` less what the
 * water took on the way down, and by the sun until that is 17 degrees high. It is not lit as
 * the ground above water is, which it comes in over from the waterline down. The sum is made
 * on the values the screen shows, as the engine's is. `waterScale` is an elmo in the scene.
 */
export const ENGINE_FLOOR_CHUNK = `
  float waterDepth = -( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).y / waterScale;
  if ( waterOn > 0.5 && waterDepth > 0.0 ) {
    vec3 waterShade = max( waterMin, waterBase - waterAbsorb * min( waterDepth, 1023.0 ) );
#if NUM_DIR_LIGHTS > 0
    waterShade *= min( clamp( dot( normal, directionalLights[ 0 ].direction ), 0.0, 1.0 ) * 2.0 + 0.4, 1.0 );
#endif
    vec3 sunk = sRGBTransferOETF( diffuseColor ).rgb * waterShade * ${FLOOR_GAIN.toFixed(6)};
    vec3 seen = mix( sRGBTransferOETF( gl_FragColor ).rgb, sunk, min( waterDepth / ${LIGHT_DEPTH}.0, 1.0 ) );
    gl_FragColor.rgb = sRGBTransferEOTF( vec4( seen, 1.0 ) ).rgb;
  }`;

export const ENGINE_SURFACE_UNIFORMS = `
varying vec3 vWaterPos;
uniform sampler2D wHeightTex;
uniform float wHeightScale;
uniform float wHeightBias;
uniform vec2 wPlane;
uniform vec4 reliefUv;
uniform vec3 wSurface;
uniform float wSurfaceAlpha;
uniform vec3 wSky;
uniform float wOwnSky;`;

/**
 * Draws the surface of the water as the engine does (`BumpWaterFS.glsl`) with the settings
 * that the view does not read at the engine's defaults. The surface covers a little of what
 * is under it, more so from a low camera, and mirrors the sky over both. Written for the
 * canvas to blend, on the values the screen shows. `wOwnSky` is 1 for a map with no
 * skybox, whose water mirrors `wSky`. The engine leaves the ground out of what it mirrors.
 */
export const ENGINE_SURFACE_CHUNK = `
  vec2 wuv = vec2( 0.5 + vWaterPos.x / wPlane.x, 0.5 - vWaterPos.z / wPlane.y );
  float depth = -( texture2D( wHeightTex, wuv * reliefUv.xy + reliefUv.zw ).x * wHeightScale + wHeightBias );
  // Past the map's edge the sea is as deep as any.
  if ( wuv != clamp( wuv, 0.0, 1.0 ) ) depth = 1000.0;
  float shallow = clamp( depth / ${SURFACE_DEPTH}, 0.0, 1.0 );
  float facing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float slant = 1.0 - facing;
  vec3 surface = wSurface * ${SURFACE_GAIN} + smoothstep( -1.3, 0.0, -facing );
  float cover = ${COVER_STEP} + ${COVER_STEP} * wSurfaceAlpha * shallow;
  float mirrored = clamp( ( 0.2 + 0.8 * pow( slant, 4.0 ) ) * shallow, 0.0, 1.0 );
  vec3 mirror = vec3( 0.0 );
#ifdef USE_ENVMAP
  mirror = mix( sRGBTransferOETF( vec4( radiance, 1.0 ) ).rgb, wSky, wOwnSky );
#endif
  vec3 glint = vec3( 0.0 );
#if NUM_DIR_LIGHTS > 0
  vec3 bounced = reflect( - directionalLights[ 0 ].direction, normal );
  glint = vec3( slant * pow( max( dot( bounced, normalize( vViewPosition ) ), 0.0 ), 20.0 ) * shallow );
#endif
  float solid = 1.0 - ( 1.0 - cover ) * ( 1.0 - mirrored );
  vec3 shown = ( surface * cover * ( 1.0 - mirrored ) + mirror * mirrored + glint ) / solid;
  gl_FragColor = sRGBTransferEOTF( vec4( shown, solid ) );`;
