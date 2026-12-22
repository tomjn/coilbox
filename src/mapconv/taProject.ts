import type { TaImported } from "./bindings";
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
 * default, or a slope is lit twice. Not yet checked in the engine.
 */
const LIGHT: Partial<MapinfoDraft> = {
  sunDir: ["-1", "1", "0"],
  groundAmbientColor: "#d9d9d9",
  groundDiffuseColor: "#595959",
  groundShadowDensity: "0.3",
};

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
