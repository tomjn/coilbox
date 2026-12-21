import type { MapRunKind } from "../../runlite/mapRun";
import {
  type ManifestFaction,
  type ManifestLocation,
  type ResolvedManifest,
  slugifyName,
} from "../handmade/manifest";
import { MAX_DIFFICULTY, MIN_DIFFICULTY, NEUTRAL } from "../model";
import { FACTION_COLORS } from "../names";
import { update } from "./locations";

/**
 * The rules for factions, owners, capitals, difficulty and the Warpath
 * markings, as pure functions from one manifest to the next. The page passes
 * each result to its change function, which checks it with `parseManifest`.
 *
 * Each one keeps to what the parser needs, so none of `capital-count`,
 * `warpath-one-end`, `warpath-same-location` and `warpath-kind-on-end` can come
 * out of them: a faction has exactly one capital, `warpath` has both ends or
 * none and the two differ, and an end has no kind. A location's `battle`,
 * `scenario` and `blurb` are never touched.
 */

/** A location of either kind, which is all these rules need of one. */
export type Place = ManifestLocation & { id: string };

/** Every location on the map, painted provinces first. */
export const placesOf = (manifest: ResolvedManifest): Place[] => [
  ...manifest.provinces,
  ...manifest.locations,
];

const placeOf = (manifest: ResolvedManifest, id: string) =>
  placesOf(manifest).find((p) => p.id === id);

/** Who owns a location. The parser fills in neutral, and a new location has none. */
export const ownerOf = (place: ManifestLocation): string =>
  place.owner ?? NEUTRAL;

/** The location that is the capital of a faction, if it has one. */
export function capitalOf(
  manifest: ResolvedManifest,
  factionId: string,
): Place | undefined {
  return placesOf(manifest).find((p) => p.capital && ownerOf(p) === factionId);
}

/** Whether the player may pick this faction. A faction with no `playable` can. */
export const isPlayable = (faction: ManifestFaction) =>
  faction.playable !== false;

export const playableFactions = (manifest: ResolvedManifest) =>
  manifest.factions.filter(isPlayable);

/** Whether the Warpath start or goal is this location. */
export const isWarpathEnd = (manifest: ResolvedManifest, id: string) =>
  manifest.warpath?.start === id || manifest.warpath?.goal === id;

/** The last faction cannot go, nor the last one the player can pick. */
export function canRemoveFaction(
  manifest: ResolvedManifest,
  id: string,
): boolean {
  const faction = manifest.factions.find((f) => f.id === id);
  if (!faction || manifest.factions.length <= 1) return false;
  return !(isPlayable(faction) && playableFactions(manifest).length <= 1);
}

/** The last faction the player can pick cannot be made unpickable. */
export function canUnpickFaction(
  manifest: ResolvedManifest,
  id: string,
): boolean {
  const faction = manifest.factions.find((f) => f.id === id);
  return (
    !!faction &&
    !(isPlayable(faction) && playableFactions(manifest).length <= 1)
  );
}

/**
 * The id for a new faction: the name made into an id, with a number added when
 * that is empty, `neutral` or taken. Renaming a faction later never changes it,
 * because a saved conquest records owners by faction id.
 */
export function newFactionId(manifest: ResolvedManifest, name: string): string {
  const taken = new Set(manifest.factions.map((f) => f.id));
  const slug = slugifyName(name);
  if (slug !== "" && slug !== NEUTRAL && !taken.has(slug)) return slug;
  const stem = slug === "" ? "faction" : slug;
  for (let n = slug === "" ? 1 : 2; ; n++) {
    if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
  }
}

/**
 * The first colour in `FACTION_COLORS` no faction on the map uses. When they
 * are all in use, the one the next faction would have had without the check.
 */
export function nextFactionColor(manifest: ResolvedManifest): string {
  const used = new Set(manifest.factions.map((f) => f.color.toLowerCase()));
  return (
    FACTION_COLORS.find((c) => !used.has(c)) ??
    FACTION_COLORS[manifest.factions.length % FACTION_COLORS.length]
  );
}

/** `place` with `patch` applied. A key whose patch value is undefined goes. */
function patched<L extends ManifestLocation>(
  place: L,
  patch: Partial<ManifestLocation>,
): L {
  const next = { ...place, ...patch } as L & Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
  }
  return next;
}

/**
 * Make `locationId` the capital of `factionId`, which owns it from now on, and
 * take the capital off the faction's old one. The old one keeps its owner. A
 * location that is another faction's capital is left alone, because that
 * faction would have none.
 */
function claimCapital(
  manifest: ResolvedManifest,
  factionId: string,
  locationId: string,
): ResolvedManifest {
  const target = placeOf(manifest, locationId);
  if (!target) return manifest;
  if (target.capital && ownerOf(target) !== factionId) return manifest;
  let next = update(manifest, locationId, (l) =>
    patched(l, { owner: factionId, capital: true }),
  );
  for (const old of placesOf(manifest)) {
    if (old.id !== locationId && old.capital && ownerOf(old) === factionId) {
      next = update(next, old.id, (l) => patched(l, { capital: undefined }));
    }
  }
  return next;
}

/** What the faction form edits. `capital` is a location id. */
export interface FactionDraft {
  name: string;
  /** `#rrggbb`. */
  color: string;
  capital: string;
  playable: boolean;
  aggression?: number;
  aiKey?: string;
  side?: string;
}

/** The faction a draft describes. Unset keys are left out. */
function factionFrom(id: string, draft: FactionDraft): ManifestFaction {
  const faction: ManifestFaction = {
    id,
    name: draft.name,
    color: draft.color,
  };
  if (draft.aggression !== undefined) faction.aggression = draft.aggression;
  if (draft.aiKey !== undefined) faction.aiKey = draft.aiKey;
  if (draft.side !== undefined) faction.side = draft.side;
  if (!draft.playable) faction.playable = false;
  return faction;
}

/** Add a faction with its capital. Answers the new faction's id too. */
export function addFaction(
  manifest: ResolvedManifest,
  draft: FactionDraft,
): { manifest: ResolvedManifest; id: string } {
  const id = newFactionId(manifest, draft.name);
  return {
    id,
    manifest: claimCapital(
      { ...manifest, factions: [...manifest.factions, factionFrom(id, draft)] },
      id,
      draft.capital,
    ),
  };
}

/**
 * Change a faction. Its id stays. A new capital takes over from the old one,
 * which keeps its owner. The last faction the player can pick stays pickable.
 */
export function updateFaction(
  manifest: ResolvedManifest,
  id: string,
  draft: FactionDraft,
): ResolvedManifest {
  if (!manifest.factions.some((f) => f.id === id)) return manifest;
  const playable = draft.playable || !canUnpickFaction(manifest, id);
  const changed = {
    ...manifest,
    factions: manifest.factions.map((f) =>
      f.id === id ? factionFrom(id, { ...draft, playable }) : f,
    ),
  };
  return capitalOf(manifest, id)?.id === draft.capital
    ? changed
    : claimCapital(changed, id, draft.capital);
}

/**
 * Remove a faction. Every location it owned becomes neutral and stops being a
 * capital, and `playerFaction` is cleared if it named the faction. Refused for
 * a faction that cannot be removed.
 */
export function removeFaction(
  manifest: ResolvedManifest,
  id: string,
): ResolvedManifest {
  if (!canRemoveFaction(manifest, id)) return manifest;
  const release = <L extends ManifestLocation>(l: L): L =>
    ownerOf(l) === id
      ? patched(l, { owner: undefined, capital: undefined })
      : l;
  const { playerFaction, ...rest } = manifest;
  return {
    ...rest,
    ...(playerFaction !== undefined && playerFaction !== id
      ? { playerFaction }
      : {}),
    factions: manifest.factions.filter((f) => f.id !== id),
    provinces: manifest.provinces.map(release),
    locations: manifest.locations.map(release),
  };
}

/** Set which faction the player starts as. Undefined leaves it to the first. */
export function setPlayerFaction(
  manifest: ResolvedManifest,
  id: string | undefined,
): ResolvedManifest {
  const { playerFaction: _old, ...rest } = manifest;
  if (id === undefined) return rest as ResolvedManifest;
  const faction = manifest.factions.find((f) => f.id === id);
  if (!faction || !isPlayable(faction)) return manifest;
  return { ...rest, playerFaction: id } as ResolvedManifest;
}

/**
 * Set who owns a location. Undefined makes it neutral. A capital keeps its
 * owner, because a capital must have one.
 */
export function setOwner(
  manifest: ResolvedManifest,
  locationId: string,
  faction: string | undefined,
): ResolvedManifest {
  const place = placeOf(manifest, locationId);
  if (!place || place.capital) return manifest;
  const owner = faction === NEUTRAL ? undefined : faction;
  if (owner !== undefined && !manifest.factions.some((f) => f.id === owner)) {
    return manifest;
  }
  return update(manifest, locationId, (l) => patched(l, { owner }));
}

/**
 * Make a location the capital of the faction that owns it. The faction's old
 * capital stops being one. A neutral location has no faction to lead.
 */
export function setCapital(
  manifest: ResolvedManifest,
  locationId: string,
): ResolvedManifest {
  const place = placeOf(manifest, locationId);
  if (!place || ownerOf(place) === NEUTRAL) return manifest;
  return claimCapital(manifest, ownerOf(place), locationId);
}

/** Set how hard the battle at a location is, from 1 to 5. */
export function setDifficulty(
  manifest: ResolvedManifest,
  locationId: string,
  difficulty: number,
): ResolvedManifest {
  if (
    !Number.isInteger(difficulty) ||
    difficulty < MIN_DIFFICULTY ||
    difficulty > MAX_DIFFICULTY
  ) {
    return manifest;
  }
  return update(manifest, locationId, (l) => patched(l, { difficulty }));
}

/**
 * Set what a location is on a Warpath run. Undefined leaves it to the run. The
 * Warpath start and goal take no kind, so they stay as they are.
 */
export function setWarpathKind(
  manifest: ResolvedManifest,
  locationId: string,
  kind: MapRunKind | undefined,
): ResolvedManifest {
  if (isWarpathEnd(manifest, locationId)) return manifest;
  return update(manifest, locationId, (l) =>
    patched(l, { warpath: kind === undefined ? undefined : { kind } }),
  );
}

/**
 * Set the Warpath start and goal. `warpath` is written only when both are
 * locations on the map and they differ. Anything else removes it. A location
 * that becomes an end loses its kind.
 */
export function setWarpath(
  manifest: ResolvedManifest,
  start: string | undefined,
  goal: string | undefined,
): ResolvedManifest {
  const { warpath: _old, ...rest } = manifest;
  if (
    start === undefined ||
    goal === undefined ||
    start === goal ||
    !placeOf(manifest, start) ||
    !placeOf(manifest, goal)
  ) {
    return rest as ResolvedManifest;
  }
  const clearKind = <L extends ManifestLocation>(l: L): L =>
    l.id === start || l.id === goal ? patched(l, { warpath: undefined }) : l;
  return {
    ...rest,
    warpath: { start, goal },
    provinces: manifest.provinces.map(clearKind),
    locations: manifest.locations.map(clearKind),
  };
}
