/**
 * The sky, fog, sun and water of coilbox's own Looks (issue #7427), by the `planet` that a
 * map's look names. `looks.ts` has their grounds.
 */

import type { MapinfoDraft } from "./mapinfoForm";
import type { RoomStyle } from "./roomGround";
import { sunDirFromAngles } from "./sunAngles";

/** Every Look has a value for each, so that one leaves nothing of another. */
export type LookSky = Pick<
  MapinfoDraft,
  | "skyColor"
  | "fogColor"
  | "fogStart"
  | "fogEnd"
  | "cloudColor"
  | "cloudDensity"
  | "sunColor"
  | "sunDir"
  | "groundAmbientColor"
  | "groundDiffuseColor"
  | "groundSpecularColor"
  | "groundShadowDensity"
  | "waterSurfaceColor"
  | "waterSurfaceAlpha"
  | "waterAbsorb"
  | "waterBaseColor"
  | "waterMinColor"
  | "waterDamage"
  | "voidWater"
>;

/** The compass direction and the height of the sun, in degrees. */
const sunAt = (direction: number, height: number) =>
  sunDirFromAngles({ direction, height }).map(String) as LookSky["sunDir"];

const SAFE_WATER = { waterDamage: "0", voidWater: "false" };

/** Chosen by eye in the 3D view, on a map with a hill and a lake. The document has only the
 *  name, so after a change here a map with the old value counts as changed by its author. */
export const LOOK_SKIES = {
  "coilbox temperate": {
    skyColor: "#3f7fc4",
    fogColor: "#a4c4de",
    fogStart: "0.5",
    fogEnd: "1",
    cloudColor: "#e2e7ea",
    cloudDensity: "0.45",
    sunColor: "#fff4dc",
    sunDir: sunAt(285, 34),
    groundAmbientColor: "#727d8c",
    groundDiffuseColor: "#fbeac4",
    groundSpecularColor: "#1a1a1a",
    groundShadowDensity: "0.8",
    waterSurfaceColor: "#5a90b0",
    waterSurfaceAlpha: "0.4",
    waterAbsorb: ["0.02", "0.011", "0.008"],
    waterBaseColor: "#3f88a4",
    waterMinColor: "#0b2c48",
    ...SAFE_WATER,
  },
  "coilbox desert": {
    skyColor: "#6fa6cf",
    fogColor: "#e6cfa6",
    fogStart: "0.55",
    fogEnd: "1",
    cloudColor: "#f3e3c8",
    cloudDensity: "0.15",
    sunColor: "#ffd9a0",
    sunDir: sunAt(255, 20),
    groundAmbientColor: "#8c7f86",
    groundDiffuseColor: "#ffc98c",
    groundSpecularColor: "#1a1a1a",
    groundShadowDensity: "0.8",
    waterSurfaceColor: "#8fc0b4",
    waterSurfaceAlpha: "0.4",
    waterAbsorb: ["0.02", "0.009", "0.009"],
    waterBaseColor: "#6fc2b4",
    waterMinColor: "#1f6a6e",
    ...SAFE_WATER,
  },
  "coilbox snow": {
    skyColor: "#6f9ac8",
    fogColor: "#9eb5d1",
    fogStart: "0.5",
    fogEnd: "1",
    cloudColor: "#eef3f8",
    cloudDensity: "0.6",
    sunColor: "#e8f0ff",
    sunDir: sunAt(150, 30),
    groundAmbientColor: "#8496b4",
    groundDiffuseColor: "#c3ccd6",
    groundSpecularColor: "#1a1a1a",
    groundShadowDensity: "0.8",
    waterSurfaceColor: "#4a6478",
    waterSurfaceAlpha: "0.4",
    waterAbsorb: ["0.04", "0.03", "0.025"],
    waterBaseColor: "#2f4f63",
    waterMinColor: "#061420",
    ...SAFE_WATER,
  },
  "coilbox metal": {
    skyColor: "#020308",
    fogColor: "#080a11",
    fogStart: "0.3",
    fogEnd: "1",
    cloudColor: "#0c0f16",
    cloudDensity: "0.2",
    sunColor: "#fff8ee",
    sunDir: sunAt(220, 35),
    groundAmbientColor: "#707275",
    groundDiffuseColor: "#fffcf6",
    groundSpecularColor: "#1a1a1a",
    groundShadowDensity: "0.8",
    // Chosen in a game, which multiplies the ribbed metal under the water by these. It is
    // dark already, so darker water than this is nearly black there.
    waterSurfaceColor: "#146661",
    waterSurfaceAlpha: "0.6",
    waterAbsorb: ["0.001", "0.003", "0.003"],
    waterBaseColor: "#3dd5d0",
    waterMinColor: "#2aa39e",
    ...SAFE_WATER,
  },
} satisfies Record<string, LookSky>;

/** The sky and fog that a new Blank map starts with where its Look has none, in place of the
 *  engine's own, which are violet and hide the map from above (issue #7485). They are the
 *  author's from then on, so no other map gets them. */
export const PLAIN_SKY: Partial<LookSky> = {
  skyColor: "#5f7894",
  fogColor: "#b3c0ca",
  fogStart: "0.5",
  fogEnd: "1",
  cloudColor: "#e4e6e8",
  cloudDensity: "0.5",
};

export type LookPlanet = keyof typeof LOOK_SKIES;

/** The sky and the light of a style of rooms, which leaves the water to the author. */
export type StyleSky = Pick<
  MapinfoDraft,
  | "skyColor"
  | "fogColor"
  | "fogStart"
  | "fogEnd"
  | "cloudColor"
  | "cloudDensity"
  | "sunColor"
  | "sunDir"
  | "groundAmbientColor"
  | "groundDiffuseColor"
  | "groundSpecularColor"
  | "groundShadowDensity"
  | "unitAmbientColor"
  | "unitDiffuseColor"
>;

/** The light of a style. Walls and units get that of the floors, or the two would differ in games
 *  that take the map's light for units. The engine measures its fog from the camera, so it would
 *  lie over rooms as much as over drops, and this puts it out of sight. */
const styleSky = (
  sunDir: LookSky["sunDir"],
  sun: string,
  ambient: string,
  sky: string,
  below: string,
): StyleSky => ({
  ...{ skyColor: sky, fogColor: below, fogStart: "0.995", fogEnd: "1" },
  ...{ cloudColor: below, cloudDensity: "0", sunColor: sun, sunDir },
  ...{ groundAmbientColor: ambient, groundDiffuseColor: sun },
  ...{ unitAmbientColor: ambient, unitDiffuseColor: sun },
  ...{ groundSpecularColor: "#1a1a1a", groundShadowDensity: "0.8" },
});

/** The directions and the suns are those of the mockup (`scripts/indoor-kit/styles.mjs`). The rest
 *  is a guess that nobody has seen in a game yet. Splinter Faction makes a weak sun brighter, so
 *  the dark of Dim base comes from its colours. */
export const STYLE_SKIES = {
  "coilbox flagship": styleSky(
    ["-0.55", "1", "0.35"],
    ...(["#fff0dc", "#474e5e", "#030305", "#030305"] as const),
  ),
  "coilbox military": styleSky(
    ["-0.7", "0.85", "0.45"],
    ...(["#ffe2bd", "#707b87", "#1e2326", "#465259"] as const),
  ),
  "coilbox research": styleSky(
    ["-0.6", "0.9", "0.45"],
    ...(["#eaf6ff", "#66737d", "#17262b", "#35555e"] as const),
  ),
  "coilbox dim": styleSky(
    ["0.6", "0.8", "0.5"],
    ...(["#a9c0e6", "#5a6580", "#120e10", "#2a2229"] as const),
  ),
} satisfies Record<`coilbox ${RoomStyle}`, StyleSky>;

const skyIn = <T>(skies: Record<string, T>, planet: string): T | undefined => {
  const name = planet.toLowerCase();
  return Object.hasOwn(skies, name) ? skies[name] : undefined;
};

/** The sky of the Look with this name, or undefined for any other world. */
export const lookSky = (planet: string) => skyIn<LookSky>(LOOK_SKIES, planet);

/** The same for a style of rooms. */
export const styleSkyOf = (planet: string) =>
  skyIn<StyleSky>(STYLE_SKIES, planet);
