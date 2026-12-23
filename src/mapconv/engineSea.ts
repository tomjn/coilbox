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
 * Draws `raw`, the floor's own colour, as the engine shows it: lit over the first
 * 10 elmos of depth and tinted over the first 6, as `Paint::shown` in
 * `ta_water.rs`. `seaFloor` is the lowest height and the range above it, in elmos.
 */
export const PAINTED_SEA_CHUNK = `
  float seaDepth = -( seaFloor.x + texture2D( reliefMap, vMapUv ).x * seaFloor.y );
  if ( seaOn > 0.5 && seaDepth > 0.0 ) {
    raw *= mix( vec3( 1.0 ), seaLight, min( seaDepth / 10.0, 1.0 ) );
    raw = mix( raw, seaTint, mix( ${COVER_STEP}, seaCover, min( seaDepth / 6.0, 1.0 ) ) );
  }`;
