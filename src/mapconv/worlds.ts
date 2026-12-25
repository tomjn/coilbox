/**
 * The worlds whose sky, fog and water the World field of Sky and light gives a map
 * (issue #6549). `SKIES` in `taProject.ts` has their skies, which an import takes too.
 */

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { type LookSettings, lookInEffect, type PageInfo } from "./tileLook";

type Water = NonNullable<LookSettings["water"]>;

export interface World {
  game: "Total Annihilation" | "TA: Kingdoms";
  /** What its people call it, which is not translated. Null where the game never says. */
  name: string | null;
  /** The kind of ground it has. */
  ground: MessageDescriptor;
  look: LookSettings;
}

/** Water that only colours, where `over` does not say more. */
const water = (
  colour: number[],
  tint: number[],
  base: number[],
  alpha: number,
  over: Partial<Water> = {},
): LookSettings["water"] => ({
  colour: colour as Water["colour"],
  tint: tint as Water["tint"],
  base: base as Water["base"],
  alpha,
  lava: false,
  damage: null,
  ...over,
});

const world = (
  game: World["game"],
  planet: string,
  name: string | null,
  ground: MessageDescriptor,
  sea: LookSettings["water"] = null,
): World => ({ game, name, ground, look: { planet, water: sea } });

const TA = "Total Annihilation";
const KINGDOMS = "TA: Kingdoms";

/**
 * A mission's `.ota` file names its ground in `planet`, and the mission's own name or
 * brief names the world. The file is beside each. No mission is on acid or urban ground,
 * so those two have the game's word for the ground alone. Desert, lunar and urban have no
 * map with a sea.
 *
 * The waters are printed by the test `prints_the_water_of_each_world` in `ta_import.rs`,
 * from the art of the game's own maps, to four places. Lava hurts as an import's does.
 * Most acid maps say 10.
 */
export const WORLDS: World[] = [
  world(
    TA,
    "acid",
    null,
    msg`acid`,
    water([4, 49, 34], [0, 14.5455, 61.3636], [2.1684, 1.8873, 0.4474], 3.4, {
      damage: 10,
    }),
  ),
  // cc21: "Aegus is Empyrrean's moon".
  world(TA, "lunar", "Aegus", msg`moon`),
  // cc09: "The Purgation of Aqueous Minor!".
  world(
    TA,
    "wet desert",
    "Aqueous Minor",
    msg`wet desert`,
    water([20, 65, 105], [0, 28, 92], [2.4286, 1.9052, 1.3624], 4),
  ),
  // ac12: "12: Barathrum!".
  world(
    TA,
    "lava",
    "Barathrum",
    msg`lava`,
    water([178, 28, 0], [21.6666, 0, 0], [1.4977, 1.5371, 1.5371], 1.1, {
      lava: true,
      damage: 100,
    }),
  ),
  // ac21: "Welcome to CORE PRIME".
  world(
    TA,
    "metal",
    "Core Prime",
    msg`metal`,
    water([7, 18, 8], [0, 0, 10.5263], [1.9585, 1.9585, 0.9666], 2.8),
  ),
  // "T27, Invasion of Destral II". Only the mission's name says so.
  world(
    TA,
    "crystal",
    "Destral II",
    msg`crystal`,
    water([25, 25, 49], [0, 23.8889, 79.1667], [2.3352, 1.2804, 0.5166], 3.8),
  ),
  // cc22: "A Big Empyrrean Welcome".
  world(
    TA,
    "green planet",
    "Empyrrean",
    msg`green planet`,
    water([46, 83, 227], [0, 0, 214.375], [1.7857, 1.7857, 1.2464], 2.2),
  ),
  // exp1ac10: "Gelidus is the last world in the system".
  world(
    TA,
    "ice",
    "Gelidus",
    msg`ice`,
    water([40, 76, 225], [0, 0, 177.8572], [1.8681, 1.8681, 1.3511], 2.5),
  ),
  // exp1ac01: "The planet has no landmasses".
  world(
    TA,
    "water world",
    "Hydross",
    msg`water world`,
    water([40, 81, 231], [0, 0, 193.2353], [1.8398, 1.8398, 1.3161], 2.4),
  ),
  // exp1ac04: "The thick jungles and bogs on this world".
  world(
    TA,
    "lush",
    "Lusch",
    msg`jungle`,
    water([16, 58, 94], [0, 28, 92], [2.4286, 1.8374, 1.2447], 4),
  ),
  // ac15: "15:Rougpelt".
  world(
    TA,
    "red planet",
    "Rougpelt",
    msg`red planet`,
    water([60, 45, 107], [0, 28, 92], [2.4286, 1.6647, 1.3881], 4),
  ),
  // exp1ac07: "this rock world".
  world(
    TA,
    "slate",
    "Temblor",
    msg`slate`,
    water(
      [219, 239, 254],
      [121.6666, 212.1428, 254.9999],
      [1.3573, 1.2511, 1.2143],
      1.1,
      { lava: true, damage: 100 },
    ),
  ),
  // ac10: "in order to secure Tergiverse IV".
  world(TA, "desert", "Tergiverse IV", msg`desert`),
  // ac06: "6: Beachhead on Thalassean".
  world(
    TA,
    "archipelago",
    "Thalassean",
    msg`archipelago`,
    water([35, 87, 130], [0, 28, 92], [2.4286, 2.0376, 1.5719], 4),
  ),
  world(TA, "urban", null, msg`urban`),
  // Each kingdom's water is from the maps in the demo.
  world(
    KINGDOMS,
    "aramon",
    "Aramon",
    msg`green fields`,
    water([19, 45, 41], [0, 9.2063, 50], [2.0936, 1.9134, 1.0341], 3.2),
  ),
  world(
    KINGDOMS,
    "taros",
    "Taros",
    msg`dry earth`,
    water([14, 28, 26], [0, 3.3333, 30], [2.0238, 1.9273, 1.0911], 3),
  ),
  world(
    KINGDOMS,
    "veruna",
    "Veruna",
    msg`sea and sand`,
    water([6, 40, 41], [0, 19.4203, 69.5652], [2.2487, 1.7527, 0.4918], 3.6),
  ),
  world(
    KINGDOMS,
    "zhon",
    "Zhon",
    msg`golden sand`,
    water([36, 58, 48], [0, 19.4203, 73.913], [2.2487, 1.8994, 0.6711], 3.6),
  ),
];

/** The world of a look, or undefined for one that coilbox does not know. */
export const worldOf = (planet: string | undefined) =>
  WORLDS.find((one) => one.look.planet === planet?.toLowerCase());

/** The world whose look the map was given, while the map still has all of it. */
export function shownWorld(
  given: LookSettings | null,
  page: PageInfo,
): World | undefined {
  const found = worldOf(given?.planet);
  return found && lookInEffect(found.look, page) ? found : undefined;
}
