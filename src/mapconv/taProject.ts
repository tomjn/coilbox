import type { TaImported, TaMark } from "./bindings";
import { GEO_VENT } from "./featureEdits";
import { emptyMapDoc, type MapDoc, type MapFeature } from "./mapDoc";
import { emptyTerrainRow, type MapinfoDraft } from "./mapinfoForm";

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
 * default, or a slope is lit twice. The shadows TA painted for its upright lamps
 * and gas plants, whose heights it gives, fall about 0.4 of the height east and
 * 0.3 north, and so do the ones this sun casts. Not yet checked in the engine.
 */
const LIGHT: Partial<MapinfoDraft> = {
  sunDir: ["-0.4", "1", "0.3"],
  groundAmbientColor: "#d9d9d9",
  groundDiffuseColor: "#474747",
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
  >
>;

/**
 * The sky of each of TA's worlds, by the `.ota`'s `planet` in lower case. The
 * engine mixes the fog colour into the sky, half of it overhead and most of it
 * at the horizon, so a dark sky needs dark fog. It also draws thick cloud up to
 * about three times as bright as `cloudColor`, so smoke is set darker than it
 * looks. Fog starts further away than by default, so it does not wash the art
 * out from above.
 */
const SKIES: Record<string, Sky> = {
  acid: {
    skyColor: "#4c5a2a",
    fogColor: "#7a7f52",
    cloudColor: "#70764a",
    cloudDensity: "0.55",
    fogStart: "0.3",
  },
  archipelago: {
    skyColor: "#1f66b8",
    fogColor: "#a9cbdc",
    cloudColor: "#d8dde0",
    cloudDensity: "0.4",
    fogStart: "0.4",
  },
  crystal: {
    skyColor: "#160c3a",
    fogColor: "#46306a",
    cloudColor: "#604a90",
    cloudDensity: "0.45",
    fogStart: "0.35",
  },
  desert: {
    skyColor: "#2f78cc",
    fogColor: "#d2cab0",
    cloudColor: "#d8d4c8",
    cloudDensity: "0.3",
    fogStart: "0.35",
  },
  "green planet": {
    skyColor: "#2c6cc0",
    fogColor: "#aec4d2",
    cloudColor: "#d8dcde",
    cloudDensity: "0.45",
    fogStart: "0.4",
  },
  ice: {
    skyColor: "#7aa8e0",
    fogColor: "#d6e4f4",
    cloudColor: "#dfe6ee",
    cloudDensity: "0.5",
    fogStart: "0.35",
  },
  lava: {
    skyColor: "#4a1206",
    fogColor: "#78341a",
    cloudColor: "#50403a",
    cloudDensity: "0.6",
    fogStart: "0.3",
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
    fogStart: "0.35",
  },
  metal: {
    skyColor: "#1c2024",
    fogColor: "#484a49",
    cloudColor: "#4a4d4d",
    cloudDensity: "0.5",
    fogStart: "0.35",
  },
  "red planet": {
    skyColor: "#7c3a34",
    fogColor: "#96584e",
    cloudColor: "#a07060",
    cloudDensity: "0.45",
    fogStart: "0.35",
  },
  slate: {
    skyColor: "#435a6a",
    fogColor: "#8a9ba6",
    cloudColor: "#76828a",
    cloudDensity: "0.55",
    fogStart: "0.35",
  },
  urban: {
    skyColor: "#4c545c",
    fogColor: "#86837a",
    cloudColor: "#74716a",
    cloudDensity: "0.55",
    fogStart: "0.35",
  },
  "water world": {
    skyColor: "#1a50cc",
    fogColor: "#9cb8e4",
    cloudColor: "#d8dde4",
    cloudDensity: "0.5",
    fogStart: "0.4",
  },
  "wet desert": {
    skyColor: "#2470b4",
    fogColor: "#b6c0b2",
    cloudColor: "#d0d0c8",
    cloudDensity: "0.4",
    fogStart: "0.4",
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

/**
 * The engine's water over a map's sea bed. Under water the engine multiplies the
 * ground by `baseColor`, less `absorb` for each elmo of depth and never below
 * `minColor`. All three are black by default, which would hide the bed. Lava's
 * art is left in the ground, so it is not tinted or darkened, and the surface
 * over it is thin enough to show it.
 */
function water({ colour, lava, damage }: NonNullable<TaImported["water"]>) {
  const absorb = lava ? "0" : "0.004";
  const info: Partial<MapinfoDraft> = {
    waterSurfaceColor: hex(colour),
    waterPlaneColor: hex(colour),
    waterBaseColor: lava
      ? "#ffffff"
      : hex(colour.map((part) => 255 + (part - 255) * 0.4)),
    waterMinColor: lava ? "#ffffff" : hex(colour.map((part) => part * 0.5)),
    waterAbsorb: [absorb, absorb, absorb],
  };
  if (lava) info.waterSurfaceAlpha = "0.2";
  if (damage !== null) info.waterDamage = String(damage);
  return info;
}

/** `item` without its list of marks where that is empty. */
function marked<T extends { marks: TaMark[] }>({ marks, ...item }: T) {
  return { ...item, ...(marks.length > 0 && { marks }) };
}

/** The metal spots, vents, marks and `scenery` of an imported map, or null when it has
 *  none of them. */
export function taMapDoc(
  made: TaImported,
  scenery: readonly MapFeature[] = [],
): MapDoc | null {
  const { painted } = made;
  const isPainted = ({ name }: MapFeature) => Object.hasOwn(painted, name);
  const features = [
    ...made.vents.map((at) => ({ ...marked(at), name: GEO_VENT, rot: 0 })),
    ...scenery.filter((feature) => !isPainted(feature)),
  ];
  const { spots, markPictures } = made;
  const groundMarks = [
    ...made.groundMarks,
    ...scenery.filter(isPainted).map(({ name, x, z }) => {
      const mark = painted[name];
      return { picture: mark.picture, x: x + mark.x, z: z + mark.z };
    }),
  ];
  if (spots.length + features.length + groundMarks.length === 0) return null;
  return {
    ...emptyMapDoc(),
    metalSpots: spots.map(marked),
    features,
    ...(Object.keys(markPictures).length > 0 && { markPictures }),
    ...(groundMarks.length > 0 && { groundMarks }),
  };
}

/** What the map's own files say, as the map info starts with it. */
export function taMapinfo(made: TaImported): Partial<MapinfoDraft> {
  const info: Partial<MapinfoDraft> = {
    ...LIGHT,
    ...sky(made),
    ...(made.water && water(made.water)),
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
