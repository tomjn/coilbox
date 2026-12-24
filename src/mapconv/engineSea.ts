import type { MapAppearance } from "./bindings";
import { COLOUR_DEFAULTS, WATER_ALPHA_DEFAULT } from "./mapinfoForm";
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
const SURFACE_DEPTH = 6;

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

/**
 * The colour of the sea the engine draws past the map's edge, or null where the
 * map has none there. The engine's own sky is `planeColor` below the horizon, half
 * mixed with the fog's colour however far off the fog is, and the sea goes over
 * that. A skybox has no fog in it.
 */
export function outerSea(
  app: MapAppearance | null | undefined,
  skyBox: boolean,
): Rgb | null {
  const plane = app?.waterPlaneColor;
  if (!plane || app.voidWater) return null;
  const fog = app.fogColor ?? COLOUR_DEFAULTS.fogColor;
  const surface = app.waterColor ?? COLOUR_DEFAULTS.waterSurfaceColor;
  const cover =
    COVER_STEP + COVER_STEP * (app.waterAlpha ?? WATER_ALPHA_DEFAULT);
  const mixed = (i: 0 | 1 | 2) => {
    const under = skyBox ? plane[i] : (plane[i] + fog[i]) / 2;
    return under * (1 - cover) + surface[i] * SURFACE_GAIN * cover;
  };
  return [mixed(0), mixed(1), mixed(2)];
}

function scaled([r, g, b]: Rgb, by: number): Rgb {
  return [r * by, g * by, b * by];
}

export const PAINTED_SEA_UNIFORMS = `
uniform float seaOn;
uniform vec2 seaFloor;
uniform vec3 seaLight;
uniform vec3 seaTint;
uniform float seaCover;`;

/**
 * Draws `raw`, the floor's own colour, as the engine shows it. `seaFloor` is the lowest height and the range above it, in elmos.
 */
export const PAINTED_SEA_CHUNK = `
  float seaDepth = -( seaFloor.x + texture2D( reliefMap, vMapUv ).x * seaFloor.y );
  if ( seaOn > 0.5 && seaDepth > 0.0 ) {
    raw *= mix( vec3( 1.0 ), seaLight, min( seaDepth / ${LIGHT_DEPTH}.0, 1.0 ) );
    raw = mix( raw, seaTint, mix( ${COVER_STEP}, seaCover, min( seaDepth / ${SURFACE_DEPTH}.0, 1.0 ) ) );
  }`;

/**
 * Lights a deep painted floor as level ground, whatever its slope, for after the
 * ground's own normal. The engine does the same up to a slope that no floor the
 * import makes goes past (`level_floor` in `ta_water.rs`).
 */
export const PAINTED_SEA_NORMAL_CHUNK = `
float seaFade = seaOn > 0.5
  ? clamp( -( seaFloor.x + texture2D( reliefMap, vMapUv ).x * seaFloor.y ) / ${LIGHT_DEPTH}.0, 0.0, 1.0 )
  : 0.0;
normal = normalize( mix( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz, seaFade ) );
`;

/**
 * The mean colour of a painted sea as it is shown, which is the colour the import
 * gives the map's water. {@link outerSea} cannot always reach it: a dark sea under
 * a pale sky would need a `planeColor` below 0. `pixels` is the ground's picture as
 * RGBA, `width` pixels across, and `heightAt` the ground's height in elmos at one
 * of them. Null where nothing is under water.
 */
export function meanSea(
  { light, tint, cover }: PaintedSea,
  pixels: Uint8ClampedArray,
  width: number,
  heightAt: (x: number, y: number) => number,
): Rgb | null {
  const sum: Rgb = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < pixels.length / 4; i++) {
    const depth = -heightAt(i % width, Math.floor(i / width));
    if (depth <= 0) continue;
    count++;
    const lit = Math.min(depth / LIGHT_DEPTH, 1);
    const covered =
      COVER_STEP + (cover - COVER_STEP) * Math.min(depth / SURFACE_DEPTH, 1);
    for (const c of [0, 1, 2]) {
      const floor = (pixels[i * 4 + c] / 255) * (1 + (light[c] - 1) * lit);
      sum[c] += floor * (1 - covered) + tint[c] * covered;
    }
  }
  return count > 0 ? scaled(sum, 1 / count) : null;
}
