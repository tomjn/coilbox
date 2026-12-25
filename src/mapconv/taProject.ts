import type { TaImported, TaMark } from "./bindings";
import { GEO_VENT } from "./featureEdits";
import { emptyMapDoc, type MapDoc, type MapFeature } from "./mapDoc";
import {
  emptyTerrainRow,
  type MapinfoDraft,
  type TerrainRow,
} from "./mapinfoForm";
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
 * extractor covers some 123 cells here against the 9 of TA's.
 */
const GROUND_MAX_METAL = "0.073";

/**
 * TA painted its light and shadow into the art, from the west. So the engine's
 * sun comes from there too. The shadows TA painted for its upright lamps
 * and gas plants, whose heights it gives, fall about 0.4 of the height east and
 * 0.3 north, and so do the ones this sun casts.
 *
 * The two colours together draw level ground exactly as bright as the art. The
 * engine's shadow only takes the diffuse light away, so that has to be strong enough
 * for a tree's shadow to show: here it leaves 0.6 of the ground's brightness, where
 * TA leaves about half (#6573). More diffuse light would shade slopes more, which
 * TA's art has the light of already.
 */
const LIGHT: Partial<MapinfoDraft> = {
  sunDir: ["-0.4", "1", "0.3"],
  groundAmbientColor: "#bababa",
  groundDiffuseColor: "#8a8a8a",
  groundShadowDensity: "1",
  groundSpecularColor: "#000000",
};

/**
 * TA and TA: Kingdoms drew no fog. The engine has no switch for it, so it starts
 * further off than anything the engine draws, whose furthest is at 1.
 */
const NO_FOG: Partial<MapinfoDraft> = { fogStart: "10", fogEnd: "11" };

/** The parts of an imported map, or of the settings of a tile set, that say how its
 *  world looks. */
export type TaWorld = Pick<
  TaImported,
  "kingdoms" | "planet" | "space" | "skyBox" | "water"
>;

type Sky = Partial<
  Pick<
    MapinfoDraft,
    "skyColor" | "fogColor" | "cloudColor" | "cloudDensity" | "sunColor"
  >
>;

/**
 * The sky of each of TA's worlds, by the `.ota`'s `planet` in lower case, and of
 * each of the kingdoms in TA: Kingdoms, by its name. The
 * engine mixes the fog colour into the sky, half of it overhead and most of it
 * at the horizon, so a dark sky needs dark fog. It also draws thick cloud up to
 * about three times as bright as `cloudColor`, so smoke is set darker than it
 * looks.
 */
const SKIES: Record<string, Sky> = {
  acid: {
    skyColor: "#4c5a2a",
    fogColor: "#7a7f52",
    cloudColor: "#70764a",
    cloudDensity: "0.55",
  },
  archipelago: {
    skyColor: "#1f66b8",
    fogColor: "#a9cbdc",
    cloudColor: "#d8dde0",
    cloudDensity: "0.4",
  },
  crystal: {
    skyColor: "#0c0428",
    fogColor: "#1e0c3c",
    cloudColor: "#2a1650",
    cloudDensity: "0.45",
  },
  desert: {
    skyColor: "#2f78cc",
    fogColor: "#d2cab0",
    cloudColor: "#d8d4c8",
    cloudDensity: "0.3",
  },
  "green planet": {
    skyColor: "#2c6cc0",
    fogColor: "#aec4d2",
    cloudColor: "#d8dcde",
    cloudDensity: "0.45",
  },
  ice: {
    skyColor: "#7aa8e0",
    fogColor: "#d6e4f4",
    cloudColor: "#dfe6ee",
    cloudDensity: "0.5",
  },
  // From TA's own picture of Barathrum: amber cloud in a murky olive sky.
  lava: {
    skyColor: "#1c1c0a",
    fogColor: "#3c3e23",
    cloudColor: "#d0923a",
    cloudDensity: "0.5",
    sunColor: "#ffcf70",
  },
  lunar: {
    skyColor: "#000004",
    fogColor: "#0c0c10",
    cloudColor: "#000000",
    cloudDensity: "0",
  },
  lush: {
    skyColor: "#2a7486",
    fogColor: "#8cb4aa",
    cloudColor: "#b4c4bc",
    cloudDensity: "0.5",
  },
  // Core Prime, from TA's own pictures: black space. The stars and the violet sun
  // are in a picture the import makes (`ta_sky.rs`), and this is what shows if
  // the picture is taken out.
  metal: {
    skyColor: "#000004",
    fogColor: "#05040c",
    cloudColor: "#000000",
    cloudDensity: "0",
    sunColor: "#ffc8f0",
  },
  // From TA's own pictures of Rougpelt: orange cloud in a violet sky that turns
  // red at the horizon.
  "red planet": {
    skyColor: "#5a30e0",
    fogColor: "#d0503c",
    cloudColor: "#ff9a48",
    cloudDensity: "0.5",
    sunColor: "#ffd0a0",
  },
  slate: {
    skyColor: "#435a6a",
    fogColor: "#8a9ba6",
    cloudColor: "#76828a",
    cloudDensity: "0.55",
  },
  urban: {
    skyColor: "#4c545c",
    fogColor: "#86837a",
    cloudColor: "#74716a",
    cloudDensity: "0.55",
  },
  "water world": {
    skyColor: "#1a50cc",
    fogColor: "#9cb8e4",
    cloudColor: "#d8dde4",
    cloudDensity: "0.5",
  },
  "wet desert": {
    skyColor: "#2470b4",
    fogColor: "#b6c0b2",
    cloudColor: "#d0d0c8",
    cloudDensity: "0.4",
  },

  // The demo of TA: Kingdoms has no picture of a sky. So these go by the art of
  // each kingdom's ground, rocks and plants.
  // Green fields and grey stone.
  aramon: {
    skyColor: "#3a72b8",
    fogColor: "#a6b6b0",
    cloudColor: "#d4d9d8",
    cloudDensity: "0.45",
  },
  // Dry brown earth, dark red rock and black thorns.
  taros: {
    skyColor: "#3a1a14",
    fogColor: "#6a4c3a",
    cloudColor: "#6e4838",
    cloudDensity: "0.55",
    sunColor: "#ffbe90",
  },
  // A dark teal sea, pale sand and mauve rock.
  veruna: {
    skyColor: "#1e6e98",
    fogColor: "#a4bcc2",
    cloudColor: "#dcdadb",
    cloudDensity: "0.4",
  },
  // Golden sand and olive grass.
  zhon: {
    skyColor: "#5a8a80",
    fogColor: "#c6b48a",
    cloudColor: "#d8ccac",
    cloudDensity: "0.4",
    sunColor: "#ffe6b4",
  },
};

/**
 * The sky of the map's world. Its name comes before the lava flag, because
 * Slate's maps set the flag for their white pools. A kingdom is a people and not a
 * kind of ground, so there the lava comes first. A map that names no world coilbox
 * knows may be of space, by its art. Else it is taken for Empyrrean, the green one,
 * as are maps that mix tilesets.
 */
function sky({ kingdoms, planet, space, water }: TaWorld): Sky {
  if (kingdoms && water?.lava) return SKIES.lava;
  const name = planet?.toLowerCase() ?? "";
  // The name can come from a stranger, "constructor" included.
  if (Object.hasOwn(SKIES, name)) return SKIES[name];
  if (water?.lava) return SKIES.lava;
  return space ? SKIES.lunar : SKIES["green planet"];
}

/** What a sea that only aircraft can cross is called, or null for any other. The lava
 *  of Slate's maps, such as Temblor's, is white cloud. */
export function deadlySea({
  planet,
  water,
}: Pick<TaWorld, "planet" | "water">): "Lava" | "Cloud" | null {
  if (!water?.lava) return null;
  return planet?.toLowerCase() === "slate" ? "Cloud" : "Lava";
}

/** A terrain type that only aircraft can cross. */
export const aircraftOnly = (index: string, name: string): TerrainRow => ({
  ...emptyTerrainRow,
  index,
  name,
  tank: "0",
  kbot: "0",
  hover: "0",
  ship: "0",
});

const hex = (colour: number[]) =>
  `#${colour.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

/**
 * What the engine's water does by default and TA's never did: haze, waves,
 * highlights, caustics, reflection, foam, and bending what is under it by the
 * slopes of its normal map.
 */
const NO_WATER_EFFECTS: OtherEdit[] = [
  ...[
    "ambientFactor",
    "diffuseFactor",
    "specularFactor",
    "causticsStrength",
    "fresnelMin",
    "fresnelMax",
  ].map(
    (key): OtherEdit => ({ path: ["water", key], kind: "number", raw: "0" }),
  ),
  { path: ["water", "shoreWaves"], kind: "bool", raw: "false" },
  // A level one, which the import writes in `ta_import.rs`.
  { path: ["water", "normalTexture"], kind: "text", raw: "flat_water.png" },
  // One tile, or the engine mixes the picture with copies of itself.
  { path: ["water", "numTiles"], kind: "number", raw: "1" },
];

/** The engine draws `surfaceColor` at 0.4 of its brightness. */
const SURFACE_GAIN = 1 / 0.4;

/**
 * The engine's water as TA's: a plain tint over whatever is under it, a unit or
 * the floor. The import painted the floor for this tint and this light
 * (`ta_water.rs`), so a change to either changes the colour of the sea.
 */
function water(made: NonNullable<TaImported["water"]>, fogColor?: string) {
  // How much of what is under it the engine's surface covers.
  const cover = 0.1 + 0.1 * made.alpha;
  const fog = fogColor
    ?.match(/[\da-f]{2}/gi)
    ?.map((part) => Number.parseInt(part, 16));
  const colour = (key: string, parts: number[]): OtherEdit => ({
    path: ["water", key],
    kind: "float3",
    raw: parts.map((part) => part.toFixed(4)),
  });
  const info: Partial<MapinfoDraft> = {
    waterSurfaceAlpha: made.alpha.toFixed(2),
    // What shows past the map's edge is under the tint too, and the engine's own
    // sky draws it half in the colour of the fog.
    waterPlaneColor: hex(
      made.colour.map((part, i) => {
        const under = (part - cover * made.tint[i]) / (1 - cover);
        const shown = fog ? 2 * under - fog[i] : under;
        return Math.min(255, Math.max(0, shown));
      }),
    ),
    other: [
      ...NO_WATER_EFFECTS,
      // Here and not in the Water section, whose colours stop at 1.
      colour(
        "surfaceColor",
        made.tint.map((part) => (part / 255) * SURFACE_GAIN),
      ),
      colour("baseColor", made.base),
    ],
  };
  if (made.damage !== null) info.waterDamage = String(made.damage);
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
  const moved = new Map(made.moved.map(({ x, z, by }) => [`${x},${z}`, by]));
  const placed = scenery.map((feature) => {
    const by = moved.get(`${feature.x},${feature.z}`);
    return by === undefined ? feature : { ...feature, z: feature.z + by };
  });
  const features = [
    ...made.vents.map((at) => ({ ...marked(at), name: GEO_VENT, rot: 0 })),
    ...placed.filter((feature) => !isPainted(feature)),
  ];
  const { spots, markPictures } = made;
  const groundMarks = [
    ...made.groundMarks,
    ...placed.filter(isPainted).map(({ name, x, z }) => {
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

/** The light, sky and water of a world. The Tiles tool gives a map the same for its
 *  tiles (`tileLook.ts`). */
export function taLook(made: TaWorld): Partial<MapinfoDraft> {
  const above = sky(made);
  const info: Partial<MapinfoDraft> = {
    ...LIGHT,
    ...NO_FOG,
    ...above,
    // A picture of the sky has no fog in it.
    ...(made.water &&
      water(made.water, made.skyBox ? undefined : above?.fogColor)),
  };
  if (made.skyBox) {
    info.other = [
      ...(info.other ?? []),
      { path: ["atmosphere", "skyBox"], kind: "text", raw: made.skyBox },
    ];
  }
  return info;
}

/** What the map's own files say, as the map info starts with it. */
export function taMapinfo(made: TaImported): Partial<MapinfoDraft> {
  const info = taLook(made);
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
  // The types of the type map that only aircraft can cross: 1 is TA's space, or
  // TA:K's cliffs, and 2 is lava.
  const uncrossable: TerrainRow[] = [];
  if (made.void)
    uncrossable.push(aircraftOnly("1", made.kingdoms ? "Impassable" : "Void"));
  const deadly = deadlySea(made);
  if (deadly) uncrossable.push(aircraftOnly("2", deadly));
  if (uncrossable.length > 0) info.terrainRows = uncrossable;
  return info;
}
