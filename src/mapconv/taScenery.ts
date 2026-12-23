/**
 * What takes the place of a Total Annihilation map's flat trees and rocks
 * (#6439): the game's features or grass, kind by kind. A kind is the `category`
 * of TA's definition. TA's own words for them are matched here, so they are not
 * translated.
 */
import { hashString, mulberry32 } from "@/conquest/rng";
import {
  isUnitRemains,
  type PickerFeature,
} from "@/scenario/pages/components/featureChoices";
import type { TaScenery } from "./bindings";
import { GEO_VENT, randomRot } from "./featureEdits";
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
/** A map file holds no longer a feature name. See `problems.ts`. */
const MAX_NAME_BYTES = 31;
/** How many of a game's types a kind starts with, for some variety. */
const FIRST_TYPES = 4;

const TREES = "tree trees treetype pine fir palm oak birch";
const ROCKS = "rock rocks boulder boulders stone";
const CORALS = "coral corals anemone";
const WORDS: Record<string, string> = {
  trees: TREES,
  gasplants: TREES,
  shrubs: "shrub shrubs bush bushes",
  plants: "plant plants fern cactus bush",
  rocks: ROCKS,
  spires: ROCKS,
  nodes: ROCKS,
  // TA:K's standing stones that are not sacred.
  mana: ROCKS,
  kelp: "kelp seaweed",
  corals: CORALS,
  aquacorals: CORALS,
  anemones: CORALS,
};
const DEAD = ["dead", "burnt", "fallen", "stump"];

const bytes = new TextEncoder();

/** The words of a type's name and of its model's file name. */
function words(type: PickerFeature): string[] {
  const model = (type.object ?? "").replace(/^.*\//, "").replace(/\.\w+$/, "");
  return `${type.name} ${model}`.toLowerCase().split(/[^a-z]+/);
}

/** Whether coilbox looks for the game's features for `kind`. */
export function looksFor(kind: string): boolean {
  return Object.hasOwn(WORDS, kind);
}

/** The game's types `kind` starts with: those named for it, nearest its
 *  footprint first. `units` holds the game's unit names in lower case. */
export function matchTypes(
  kind: Kind,
  types: readonly PickerFeature[],
  units: ReadonlySet<string>,
): string[] {
  if (!looksFor(kind.name)) return [];
  const wanted = WORDS[kind.name].split(" ");
  const off = (type: PickerFeature) =>
    Math.abs(type.footprintX - kind.footprint[0]) +
    Math.abs(type.footprintZ - kind.footprint[1]);
  return types
    .filter((type) => {
      const has = words(type);
      return (
        !!type.object &&
        type.name.toLowerCase() !== GEO_VENT.toLowerCase() &&
        bytes.encode(type.name).length <= MAX_NAME_BYTES &&
        !isUnitRemains(type.name, units) &&
        wanted.some((word) => has.includes(word)) &&
        !DEAD.some((word) => has.includes(word))
      );
    })
    .sort((a, b) => off(a) - off(b) || (a.name < b.name ? -1 : 1))
    .slice(0, FIRST_TYPES)
    .map((type) => type.name);
}

/** The first choice for each kind, by its name. Ground cover starts as grass,
 *  and every kind starts with all of its places. */
export function firstSwaps(
  kinds: readonly Kind[],
  types: readonly PickerFeature[],
  units: ReadonlySet<string>,
): Record<string, Swap> {
  return Object.fromEntries(
    kinds.map((kind) => {
      const found = matchTypes(kind, types, units);
      const to =
        kind.name === "foliage"
          ? "grass"
          : found.length > 0
            ? "features"
            : "none";
      return [kind.name, { to, types: found, share: 100 }];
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
