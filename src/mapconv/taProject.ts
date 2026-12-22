import type { TaImported } from "./bindings";
import { GEO_VENT } from "./featureEdits";
import { emptyMapDoc, type MapDoc } from "./mapDoc";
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

/** The metal spots and vents of an imported map, or null when it has neither. */
export function taMapDoc(made: TaImported): MapDoc | null {
  if (made.spots.length === 0 && made.vents.length === 0) return null;
  return {
    ...emptyMapDoc(),
    metalSpots: made.spots,
    features: made.vents.map((at) => ({ ...at, name: GEO_VENT, rot: 0 })),
  };
}

/** What the map's own files say, as the map info starts with it. */
export function taMapinfo(made: TaImported): Partial<MapinfoDraft> {
  const info: Partial<MapinfoDraft> = {};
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
  // Type 1 of the type map is the void, which nothing can cross.
  if (made.typemap !== null) {
    info.terrainRows = [
      {
        ...emptyTerrainRow,
        index: "1",
        name: "Void",
        tank: "0",
        kbot: "0",
        hover: "0",
        ship: "0",
      },
    ];
  }
  return info;
}
