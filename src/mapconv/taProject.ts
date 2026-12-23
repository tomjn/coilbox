import type { TaImported } from "./bindings";
import { GEO_VENT } from "./featureEdits";
import { emptyMapDoc, type MapDoc, type MapFeature } from "./mapDoc";
import { emptyTerrainRow, type MapinfoDraft } from "./mapinfoForm";
import type { OtherEdit } from "./mapinfoSettings";

/**
 * The extractor reach, in elmos, of a map imported from Total Annihilation. The
 * engine's 500 would let one extractor take several of TA's deposits.
 */
const EXTRACTOR_RADIUS = "100";

/**
 * `maxMetal` where the metal is in spots. At 1 each byte of the metal map is one
 * of TA's units of metal, so the disc drawn for a spot covers about the cells
 * TA's deposit did.
 */
const SPOT_MAX_METAL = "1";

/**
 * `maxMetal` where the whole ground is metal. The bytes are TA's own, and an
 * extractor covers some 123 cells here against the 9 of TA's. This has not been
 * tried in a game.
 */
const GROUND_MAX_METAL = "0.1";

/**
 * TA painted its light and shadow into the art, from the west. So the engine's
 * sun comes from there too, and shades the ground much less than it would by
 * default, or a slope is lit twice. Not yet checked in the engine.
 */
const LIGHT: Partial<MapinfoDraft> = {
  sunDir: ["-1", "1", "0"],
  groundAmbientColor: "#d9d9d9",
  groundDiffuseColor: "#595959",
  groundShadowDensity: "0.3",
  groundSpecularColor: "#000000",
};

type Sky = Partial<
  Pick<
    MapinfoDraft,
    | "skyColor"
    | "fogColor"
    | "cloudColor"
    | "cloudDensity"
    | "fogStart"
    | "fogEnd"
    | "sunColor"
  >
>;

/**
 * The sky of each of TA's worlds, by the `.ota`'s `planet` in lower case. The
 * engine mixes the fog colour into the sky, half of it overhead and most of it
 * at the horizon, so a dark sky needs dark fog. It also draws thick cloud up to
 * about three times as bright as `cloudColor`, so smoke is set darker than it
 * looks. Fog starts further away than by default, so it does not wash the art
 * out when the whole map is in view.
 */
const SKIES: Record<string, Sky> = {
  acid: {
    skyColor: "#4c5a2a",
    fogColor: "#7a7f52",
    cloudColor: "#70764a",
    cloudDensity: "0.55",
    fogStart: "0.6",
  },
  archipelago: {
    skyColor: "#1f66b8",
    fogColor: "#a9cbdc",
    cloudColor: "#d8dde0",
    cloudDensity: "0.4",
    fogStart: "0.6",
  },
  crystal: {
    skyColor: "#160c3a",
    fogColor: "#46306a",
    cloudColor: "#604a90",
    cloudDensity: "0.45",
    fogStart: "0.6",
  },
  desert: {
    skyColor: "#2f78cc",
    fogColor: "#d2cab0",
    cloudColor: "#d8d4c8",
    cloudDensity: "0.3",
    fogStart: "0.6",
  },
  "green planet": {
    skyColor: "#2c6cc0",
    fogColor: "#aec4d2",
    cloudColor: "#d8dcde",
    cloudDensity: "0.45",
    fogStart: "0.6",
  },
  ice: {
    skyColor: "#7aa8e0",
    fogColor: "#d6e4f4",
    cloudColor: "#dfe6ee",
    cloudDensity: "0.5",
    fogStart: "0.6",
  },
  // From TA's own picture of Barathrum: amber cloud in a murky olive sky.
  lava: {
    skyColor: "#1c1c0a",
    fogColor: "#3c3e23",
    cloudColor: "#d0923a",
    cloudDensity: "0.5",
    fogStart: "0.6",
    sunColor: "#ffcf70",
  },
  lunar: {
    skyColor: "#000004",
    fogColor: "#0c0c10",
    cloudColor: "#000000",
    cloudDensity: "0",
    fogStart: "0.7",
  },
  lush: {
    skyColor: "#2a7486",
    fogColor: "#8cb4aa",
    cloudColor: "#b4c4bc",
    cloudDensity: "0.5",
    fogStart: "0.6",
  },
  // Core Prime, from TA's own pictures: space, with a violet sun and no cloud.
  metal: {
    skyColor: "#04030c",
    fogColor: "#19152e",
    cloudColor: "#000000",
    cloudDensity: "0",
    fogStart: "0.6",
    sunColor: "#ffc8f0",
  },
  // From TA's own pictures of Rougpelt: orange cloud in a violet sky that turns
  // red at the horizon.
  "red planet": {
    skyColor: "#5a30e0",
    fogColor: "#d0503c",
    cloudColor: "#ff9a48",
    cloudDensity: "0.5",
    fogStart: "0.6",
    sunColor: "#ffd0a0",
  },
  slate: {
    skyColor: "#435a6a",
    fogColor: "#8a9ba6",
    cloudColor: "#76828a",
    cloudDensity: "0.55",
    fogStart: "0.6",
  },
  urban: {
    skyColor: "#4c545c",
    fogColor: "#86837a",
    cloudColor: "#74716a",
    cloudDensity: "0.55",
    fogStart: "0.6",
  },
  "water world": {
    skyColor: "#1a50cc",
    fogColor: "#9cb8e4",
    cloudColor: "#d8dde4",
    cloudDensity: "0.5",
    fogStart: "0.6",
  },
  "wet desert": {
    skyColor: "#2470b4",
    fogColor: "#b6c0b2",
    cloudColor: "#d0d0c8",
    cloudDensity: "0.4",
    fogStart: "0.6",
  },
};

/**
 * The sky of the map's world. Its name comes before the lava flag, because
 * Slate's maps set the flag for their white pools. A world with no entry gets
 * none, which leaves the engine's defaults.
 */
function sky({ planet, water }: TaImported): Sky | undefined {
  const known = SKIES[planet?.toLowerCase() ?? ""];
  return known ?? (water?.lava ? SKIES.lava : undefined);
}

const hex = (colour: number[]) =>
  `#${colour.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

/** The engine's water settings that only Other settings has fields for. */
const waterNumbers = (values: Record<string, number>): OtherEdit[] =>
  Object.entries(values).map(([key, value]) => ({
    path: ["water", key],
    kind: "number",
    raw: String(value),
  }));

/** Hot lava has nothing white over its art: no haze, waves, highlights, foam
 *  or sky. */
const LAVA_SURFACE: OtherEdit[] = [
  ...waterNumbers({
    ambientFactor: 0,
    diffuseFactor: 0,
    specularFactor: 0,
    fresnelMin: 0,
    fresnelMax: 0,
    causticsStrength: 0,
  }),
  { path: ["water", "shoreWaves"], kind: "bool", raw: "false" },
];

/**
 * How much the surface of a sea covers its bed. The engine mixes them by
 * `0.1 + 0.1 * surfaceAlpha`, so this is seven tenths. The bed is brown, and
 * under a thinner surface a purple sea came out nearly black.
 */
const SEA_ALPHA = "6";

/** The engine draws `surfaceColor` at 0.4 of its brightness. */
const SURFACE_GAIN = 1 / 0.4;

/**
 * The engine's water over a map's sea bed. By default the engine adds white to
 * the surface, by `ambientFactor`, which greys every colour from above. So that
 * is off, and the sky shows mostly at a low angle. Under water the engine
 * multiplies the ground by `baseColor`. Lava's art is left in the ground, so it
 * is not tinted or covered.
 */
function water(
  { colour, lava, damage }: NonNullable<TaImported["water"]>,
  planet: string | null,
) {
  const brightest = Math.max(...colour, 1);
  const pure = colour.map((part) => part / brightest);
  const tint = lava ? "#ffffff" : hex(pure.map((part) => part ** 2 * 255));
  // As bright as the art was, or as near as a colour field goes.
  const gain = Math.min(SURFACE_GAIN, 255 / brightest);
  const info: Partial<MapinfoDraft> = {
    waterSurfaceColor: hex(colour.map((part) => part * gain)),
    waterSurfaceAlpha: lava ? "0" : SEA_ALPHA,
    waterPlaneColor: hex(colour),
    waterBaseColor: tint,
    waterMinColor: tint,
    waterAbsorb: ["0", "0", "0"],
    // Slate's maps set the lava flag for pools that are not hot.
    other:
      lava && planet?.toLowerCase() !== "slate"
        ? LAVA_SURFACE
        : [
            ...waterNumbers({
              ambientFactor: 0,
              fresnelMin: 0.05,
              fresnelMax: 0.5,
              causticsStrength: 0.02,
            }),
            {
              path: ["water", "diffuseColor"],
              kind: "float3",
              raw: pure.map((part) => part.toFixed(3)),
            },
          ],
  };
  if (damage !== null) info.waterDamage = String(damage);
  return info;
}

/** The metal spots, vents and `scenery` of an imported map, or null when it has
 *  none of them. */
export function taMapDoc(
  made: TaImported,
  scenery: readonly MapFeature[] = [],
): MapDoc | null {
  const features = [
    ...made.vents.map((at) => ({ ...at, name: GEO_VENT, rot: 0 })),
    ...scenery,
  ];
  if (made.spots.length === 0 && features.length === 0) return null;
  return { ...emptyMapDoc(), metalSpots: made.spots, features };
}

/** What the map's own files say, as the map info starts with it. */
export function taMapinfo(made: TaImported): Partial<MapinfoDraft> {
  const info: Partial<MapinfoDraft> = {
    ...LIGHT,
    ...sky(made),
    ...(made.water && water(made.water, made.planet)),
  };
  if (made.starts.length > 0) {
    info.startRows = made.starts.map((at) => ({
      x: String(at.x),
      z: String(at.z),
    }));
  }
  for (const key of [
    "gravity",
    "tidalStrength",
    "minWind",
    "maxWind",
  ] as const) {
    const value = made[key];
    if (value !== null) info[key] = String(value);
  }
  if (made.metalmap !== null || made.spots.length > 0) {
    info.extractorRadius = EXTRACTOR_RADIUS;
    info.maxMetal = made.metalmap === null ? SPOT_MAX_METAL : GROUND_MAX_METAL;
  }
  // Type 1 of the type map is ground nothing can cross: TA's space, or TA:K's
  // cliffs.
  if (made.typemap !== null) {
    info.terrainRows = [
      {
        ...emptyTerrainRow,
        index: "1",
        name: made.kingdoms ? "Impassable" : "Void",
        tank: "0",
        kbot: "0",
        hover: "0",
        ship: "0",
      },
    ];
  }
  return info;
}
