/**
 * What takes the place of a Total Annihilation map's scenery (#6439): TA's own
 * 3D models (#6500) and pictures (#6496), the game's features or grass, kind by
 * kind. A kind is the `category` of TA's definition.
 */
import { hashString, mulberry32 } from "@/conquest/rng";
import type { TaScenery } from "./bindings";
import { randomRot } from "./featureEdits";
import type { MapFeature } from "./mapDoc";

/** What one kind becomes. */
export interface Swap {
  to: "own" | "features" | "grass" | "none";
  /** The features each place takes one of. */
  types: string[];
  /** The percentage of the places kept. */
  share: number;
}

/** Elmos along a side of a grass map cell. */
const GRASS_CELL = 32;

/** The names of the kinds that the import can make as TA has them. */
export function ownKinds({ kinds, places }: TaScenery): Set<string> {
  return new Set(
    places.filter((at) => at.own !== null).map((at) => kinds[at.kind].name),
  );
}

/** The names of the kinds that need a choice, as the import cannot make all of
 *  their places as TA has them. */
export function askedKinds({ kinds, places }: TaScenery): Set<string> {
  return new Set(
    places.filter((at) => at.own === null).map((at) => kinds[at.kind].name),
  );
}

/** The first choice for each kind, by its name: TA's own scenery where there is
 *  any. Coilbox picks none of a game's features (#6493). Ground cover starts as
 *  grass, which is not one, and every kind starts with all of its places. */
export function firstSwaps(scenery: TaScenery): Record<string, Swap> {
  const own = ownKinds(scenery);
  return Object.fromEntries(
    scenery.kinds.map(({ name }) => {
      const other = name === "foliage" ? "grass" : "none";
      const to = own.has(name) ? "own" : other;
      return [name, { to, types: [], share: 100 }];
    }),
  );
}

/**
 * The features and the grass cells the choices make of the places. Each place
 * is drawn for by itself, so the answer is the same every time, a lower share
 * only takes places away, and one kind's choice leaves the others as they were.
 * `models` names the features that are TA's own, which the import has to make.
 */
export function placeScenery(
  scenery: TaScenery,
  swaps: Record<string, Swap>,
): {
  features: MapFeature[];
  grass: [number, number][];
  models: string[];
} {
  const features: MapFeature[] = [];
  const grass = new Map<string, [number, number]>();
  const models = new Set<string>();
  for (const { kind, x, z, own } of scenery.places) {
    const name = scenery.kinds[kind].name;
    // A TA category can be any word, `constructor` among them.
    const swap = Object.hasOwn(swaps, name) ? swaps[name] : undefined;
    if (!swap || swap.to === "none") continue;
    const random = mulberry32(hashString(`${name} ${x} ${z}`));
    const kept = random() * 100 < swap.share;
    const which = random();
    const rot = randomRot(random);
    if (!kept) continue;
    if (swap.to === "own") {
      if (own === null) continue;
      models.add(own);
      // TA stands every model of a map the way it was made, and draws every
      // picture from the south.
      features.push({ name: own, x, z, rot: 0 });
    } else if (swap.to === "grass") {
      const cell: [number, number] = [
        Math.floor(x / GRASS_CELL),
        Math.floor(z / GRASS_CELL),
      ];
      grass.set(cell.join(), cell);
    } else if (swap.types.length > 0) {
      const type = swap.types[Math.floor(which * swap.types.length)];
      features.push({ name: type, x, z, rot });
    }
  }
  return { features, grass: [...grass.values()], models: [...models] };
}
