import {
  decodeChallenge,
  encodeChallenge,
  encodeChallengeFile,
} from "../challenge/code";
import {
  type NodeMaps,
  nodeMapsFrom,
  parseNodeMaps,
} from "../challenge/nodeMaps";
import { clamp } from "../lib/clamp";
import type { GalaxyLayout, GenerateOptions } from "./generate";
import {
  applyChallengeFactions,
  applyChallengeMaps,
  applyChallengeNames,
} from "./generate";
import { generateMap } from "./mapStyle";
import {
  type GalaxyDoc,
  type GameRef,
  type MapSkin,
  MIN_NODE_COUNT,
  readMapSkin,
} from "./model";
import type { FactionPreset } from "./names";
import { isPlanetId, type PlanetId } from "./planets";
import { conquestTitle } from "./rules";
import { MAX_NODE_COUNT } from "./size";
import { readStartPosition, type StartPosition } from "./startPosition";
import { LAND_LAYOUTS, type LandLayout } from "./terrainGen";
import { readThreatLevel } from "./threat";

/**
 * Shareable challenge settings for a generated conquest galaxy — everything
 * {@link generateMap} needs *other* than installed content (maps, AIs,
 * naming pools), which re-resolve from the recipient's own install. This is
 * deliberately the same knob set already persisted on `GalaxyDoc.generated`
 * (see `../conquest/model.ts`), so a challenge is exactly "the reroll knobs,
 * shared".
 */
export interface ConquestChallengeSettings {
  seed: number;
  game: GameRef;
  title: string;
  nodeCount: number;
  factionCount: number;
  layout: ChallengeLayout;
  /** Real-star mode only, so the recipient rebuilds the same radius. */
  radiusLy?: number;
  /** The map style. A code from before a style existed never names it, so
   * every older code reads as the style it always was. */
  skin: MapSkin;
  startingSystems?: number;
  fogOfWar?: boolean;
  /** Land styles only. Absent builds the Temperate map, as every older code did. */
  planet?: PlanetId | "random";
  /** Land styles only. Absent is flat. A coilbox from before globes ignores it. */
  projection?: "globe";
  /**
   * How hard the opposing factions press (see `./threat`). Absent reads as 0,
   * so a code shared before levels existed rebuilds the galaxy it always did.
   * A challenge plays at its own level whatever the importer has unlocked, so
   * two players with one code face the same thing.
   */
  threatLevel?: number;
  /**
   * Where the player starts (see `./startPosition`). Absent is the western edge,
   * so a code shared before this field rebuilds the galaxy it always did. Like
   * the threat level, a code plays at its own start whatever the importer has
   * unlocked.
   */
  startPosition?: StartPosition;
  /**
   * The map each system uses, by node id (issue #1393). The one part of a
   * galaxy the seed cannot reproduce, because the generator draws maps from the
   * maps installed on the machine that generated it. Absent on challenges
   * shared before #1393, which resolve their maps locally as they always did.
   */
  nodeMaps?: NodeMaps;
  /**
   * The name of each system, by node id (coilbox-hub#397). Names come from
   * pools a distribution or a game supplies, so a recipient with different
   * content installed rebuilds the same stars under different names, and a
   * reader with no content installed at all can name none of them.
   *
   * Written the same way `nodeMaps` is, and read alongside it, because it is
   * the same problem: the seed settles the galaxy, installed content settles
   * what it is called.
   */
  nodeNames?: NodeMaps;
  /**
   * The factions, player first, in the order the generator builds them.
   *
   * By position rather than by id, because the position is the part that is
   * stable: the player is always first and the enemies follow, on any install.
   * A game's lore factions are named and coloured from what is installed, so
   * without this a shared conquest is a set of coloured blobs to anyone who did
   * not generate it.
   *
   * No `aggression`: that is a tuning knob the seed already reproduces, not
   * something a reader needs to say who is who.
   */
  factions?: ChallengeFaction[];
}

/** Every layout value a challenge can carry. */
export type ChallengeLayout =
  | GalaxyLayout
  | LandLayout
  | "random"
  | "realstars";

/** A faction as a challenge records it, which is a {@link FactionPreset}
 *  without the tuning. */
export type ChallengeFaction = Pick<FactionPreset, "name" | "color" | "side">;

/**
 * The layouts a code can name. The land layouts were added after codes were
 * first shared, with no version bump. A coilbox from before them reads a land
 * layout as `scatter`, and a coilbox from before the land styles reads the
 * style as `galaxy`, so such a code builds a scatter galaxy there. The planet
 * field came the same way: a coilbox from before planets ignores it and builds
 * the Temperate map of the same seed. Loop, line and grid came later still,
 * and a coilbox from before them builds a scatter galaxy from them too.
 */
const LAYOUTS: readonly ChallengeLayout[] = [
  "scatter",
  "spiral",
  "clusters",
  "ring",
  "loop",
  "line",
  "grid",
  ...LAND_LAYOUTS,
  "random",
  "realstars",
];

/**
 * Build a challenge's settings from a saved galaxy doc. Only procedurally
 * generated galaxies are shareable this way (an authored/bundled galaxy has no
 * seed to replay) — `null` for anything else.
 */
export function challengeSettingsFromGalaxy(
  galaxy: GalaxyDoc,
): ConquestChallengeSettings | null {
  const g = galaxy.generated;
  if (!g || g.nodeCount === undefined || g.factionCount === undefined) {
    return null;
  }
  return {
    seed: g.seed,
    game: galaxy.game,
    title: conquestTitle(galaxy),
    nodeCount: g.nodeCount,
    factionCount: g.factionCount,
    layout: g.layout ?? "scatter",
    radiusLy: g.radiusLy,
    skin: g.skin ?? "galaxy",
    startingSystems: g.startingSystems,
    fogOfWar: g.fogOfWar,
    ...(g.planet ? { planet: g.planet } : {}),
    ...(g.projection ? { projection: g.projection } : {}),
    threatLevel: readThreatLevel(g.threatLevel) || undefined,
    startPosition: readStartPosition(g.startPosition),
    nodeMaps: nodeMapsFrom(galaxy.nodes),
    nodeNames: Object.fromEntries(galaxy.nodes.map((n) => [n.id, n.name])),
    factions: galaxy.factions.map(({ name, color, side }) => ({
      name,
      color,
      side,
    })),
  };
}

/**
 * Validate a challenge payload's `settings` object, clamping every knob to the
 * range the generator is willing to be handed.
 *
 * Exported for the hub's item preview (`src/hub/preview.ts`), which rebuilds a
 * shared galaxy to draw it. It reads the same published settings this reads, so
 * a separate copy of these bounds would be a second answer to the same question.
 */
export function parseConquestChallengeSettings(
  value: unknown,
): ConquestChallengeSettings | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const game = v.game as Record<string, unknown> | null | undefined;
  if (
    typeof v.seed !== "number" ||
    !Number.isFinite(v.seed) ||
    typeof v.title !== "string" ||
    v.title === "" ||
    typeof game !== "object" ||
    game === null ||
    typeof game.shortname !== "string" ||
    game.shortname === "" ||
    typeof v.nodeCount !== "number" ||
    !Number.isFinite(v.nodeCount) ||
    typeof v.factionCount !== "number" ||
    !Number.isFinite(v.factionCount)
  ) {
    return null;
  }
  return {
    seed: v.seed,
    game: {
      shortname: game.shortname,
      pinnedName:
        typeof game.pinnedName === "string" && game.pinnedName !== ""
          ? game.pinnedName
          : undefined,
    },
    title: v.title,
    nodeCount: clamp(Math.round(v.nodeCount), MIN_NODE_COUNT, MAX_NODE_COUNT),
    factionCount: clamp(Math.round(v.factionCount), 1, 3),
    radiusLy:
      typeof v.radiusLy === "number" && Number.isFinite(v.radiusLy)
        ? clamp(v.radiusLy, 1, 25)
        : undefined,
    layout: LAYOUTS.includes(v.layout as ChallengeLayout)
      ? (v.layout as ChallengeLayout)
      : "scatter",
    skin: readMapSkin(v.skin) ?? "galaxy",
    startingSystems:
      typeof v.startingSystems === "number" &&
      Number.isFinite(v.startingSystems)
        ? clamp(Math.round(v.startingSystems), 1, 4)
        : undefined,
    fogOfWar: v.fogOfWar === true ? true : undefined,
    ...(v.planet === "random" || isPlanetId(v.planet)
      ? { planet: v.planet }
      : {}),
    ...(v.projection === "globe" ? { projection: v.projection } : {}),
    threatLevel: readThreatLevel(v.threatLevel) || undefined,
    startPosition: readStartPosition(v.startPosition),
    nodeMaps: parseNodeMaps(v.nodeMaps),
    nodeNames: parseNodeMaps(v.nodeNames),
    factions: parseChallengeFactions(v.factions),
  };
}

/** `#rrggbb`, the only colour the generator's own palette ever writes. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Read a payload's factions, or `undefined` when it names none.
 *
 * Four is the most the generator ever builds, a player plus three enemies. An
 * entry with no usable name keeps its slot rather than being dropped, because
 * the slot is what says which faction it is: closing the gap would hand the
 * second faction's name to the third.
 */
function parseChallengeFactions(
  value: unknown,
): ChallengeFaction[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.slice(0, 4).map((entry): ChallengeFaction => {
    if (typeof entry !== "object" || entry === null) return { name: "" };
    const { name, color, side } = entry as Record<string, unknown>;
    return {
      name: typeof name === "string" ? name.trim() : "",
      color:
        typeof color === "string" && HEX_COLOR.test(color) ? color : undefined,
      side: typeof side === "string" && side !== "" ? side : undefined,
    };
  });
  return out.some((f) => f.name !== "") ? out : undefined;
}

/** Encode a generated galaxy as a pasteable challenge code, or `null` if the
 * galaxy isn't procedurally generated (nothing to share a seed for). */
export function encodeConquestChallenge(galaxy: GalaxyDoc): string | null {
  const settings = challengeSettingsFromGalaxy(galaxy);
  return settings ? encodeChallenge("conquest", settings) : null;
}

/** Encode a generated galaxy as a challenge file's JSON text (issue #476), or
 * `null` if the galaxy isn't procedurally generated. */
export function encodeConquestChallengeFile(galaxy: GalaxyDoc): string | null {
  const settings = challengeSettingsFromGalaxy(galaxy);
  return settings ? encodeChallengeFile("conquest", settings) : null;
}

/** Decode a pasted challenge code into settings, or a typed error. */
export function decodeConquestChallenge(code: string) {
  return decodeChallenge(code, "conquest", parseConquestChallengeSettings);
}

/**
 * Resolve a decoded challenge's settings into full {@link GenerateOptions},
 * given the recipient's own installed content (maps and naming pools, the
 * same shape `useConquestSetup` already assembles).
 *
 * SEAM FOR #387 (resolve missing content on import): this is where a
 * content-resolution step belongs — checking the challenge's `game.shortname`
 * is installed with maps/AIs before generating, and prompting to download
 * what's missing. Today the caller is expected to have already gated on
 * `resolveGameByShortname` finding an installed match (mirrors the "Generate a
 * galaxy" wizard's own install gate); this function itself stays a pure
 * settings -> options mapping so #387 can insert its check immediately before
 * calling it, without touching the encode/decode/validate logic above.
 */
export function optionsFromChallenge(
  settings: ConquestChallengeSettings,
  env: Pick<GenerateOptions, "maps" | "names">,
  id: string,
): GenerateOptions {
  return {
    seed: settings.seed,
    game: settings.game,
    maps: env.maps,
    names: env.names,
    nodeCount: settings.nodeCount,
    factionCount: settings.factionCount,
    layout: settings.layout,
    radiusLy: settings.radiusLy,
    skin: settings.skin,
    planet: settings.planet,
    projection: settings.projection,
    startingSystems: settings.startingSystems,
    fogOfWar: settings.fogOfWar,
    threatLevel: settings.threatLevel,
    startPosition: settings.startPosition,
    id,
    title: settings.title,
  };
}

/**
 * Build the galaxy a challenge describes: generate from the seed, then put
 * each system on the name and map the challenge gave it and each faction on
 * the name, colour and side it gave (issue #1393, coilbox-hub#397). The steps
 * belong together, because a galaxy generated without them is the silently
 * different galaxy this exists to prevent: the same topology under a
 * different sky.
 *
 * `hub/preview.ts` deliberately calls {@link optionsFromChallenge} on its own
 * instead: it draws topology with no maps installed at all, so there is
 * nothing for the naming or map steps to honour.
 */
export function galaxyFromChallenge(
  settings: ConquestChallengeSettings,
  env: Pick<GenerateOptions, "maps" | "names">,
  id: string,
  now?: string,
): GalaxyDoc {
  const doc = generateMap(optionsFromChallenge(settings, env, id), now);
  const named = applyChallengeNames(doc, settings.nodeNames);
  const factioned = applyChallengeFactions(named, settings.factions);
  return applyChallengeMaps(factioned, settings.nodeMaps, env.maps);
}

/** How many of a galaxy's systems stand in for a map this install cannot offer.
 * The count worth telling somebody about after an import. */
export function substitutedMapCount(galaxy: GalaxyDoc): number {
  return galaxy.nodes.filter((n) => n.battle.mapSubstitutedFrom).length;
}
