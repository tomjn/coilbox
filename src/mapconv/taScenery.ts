/**
 * What takes the place of a Total Annihilation map's flat trees and rocks
 * (#6439): the game's features or grass, kind by kind. A kind is the `category`
 * of TA's definition.
 */
import { hashString, mulberry32 } from "@/conquest/rng";
import type { TaScenery } from "./bindings";
import { randomRot } from "./featureEdits";
import type { MapFeature } from "./mapDoc";

/** What one kind becomes. */
export interface Swap {
  to: "features" | "grass" | "none";
  /** The features each place takes one of. */
  types: string[];
  /** The percentage of the places kept. */
  share: number;
}

type Kind = TaScenery["kinds"][number];

/** Elmos along a side of a grass map cell. */
const GRASS_CELL = 32;

/** The first choice for each kind, by its name. Coilbox picks none of a game's
 *  features (#6493). Ground cover starts as grass, which is not one, and every
 *  kind starts with all of its places. */
export function firstSwaps(kinds: readonly Kind[]): Record<string, Swap> {
  return Object.fromEntries(
    kinds.map((kind) => {
      const to = kind.name === "foliage" ? "grass" : "none";
      return [kind.name, { to, types: [], share: 100 }];
    }),
  );
}

/**
 * The features and the grass cells the choices make of the places. Each place
 * is drawn for by itself, so the answer is the same every time, a lower share
 * only takes places away, and one kind's choice leaves the others as they were.
 */
export function placeScenery(
  scenery: TaScenery,
  swaps: Record<string, Swap>,
): { features: MapFeature[]; grass: [number, number][] } {
  const features: MapFeature[] = [];
  const grass = new Map<string, [number, number]>();
  for (const { kind, x, z } of scenery.places) {
    const name = scenery.kinds[kind].name;
    // A TA category can be any word, `constructor` among them.
    const swap = Object.hasOwn(swaps, name) ? swaps[name] : undefined;
    if (!swap || swap.to === "none") continue;
    const random = mulberry32(hashString(`${name} ${x} ${z}`));
    const kept = random() * 100 < swap.share;
    const which = random();
    const rot = randomRot(random);
    if (!kept) continue;
    if (swap.to === "grass") {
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
  return { features, grass: [...grass.values()] };
}
