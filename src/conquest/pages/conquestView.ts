/**
 * What a conquest's map is drawn from, shared by the map page and by the
 * Operations page, which draws maps off screen to take their pictures (issue
 * #6367). Both draw the same `GalaxyView` from the same props, so a picture of a
 * conquest is a picture of what its page shows.
 *
 * Nothing here saves anything, records a result or plays a sound. The page does
 * those in `GalaxyPage`.
 */

import { useEffect, useMemo } from "react";
import { useUnitsyncScan } from "../../content/config";
import { useKnownSpaceMaps } from "../../content/mapAppearanceCache";
import { useMapEligibility } from "../../content/mapEligibility";
import {
  useEffectsEnabled,
  usePerformanceMode,
  useReduceMotion,
} from "../../general/display";
import { usePreferredTarget } from "../../play/config";
import { resolveGameByShortname } from "../../play/installedGames";
import { useConquestState } from "../conquests";
import { FOG_RANGE, withinJumps } from "../fog";
import { galaxyPalette } from "../galaxy3d/palette";
import { usePlacedModelSources } from "../galaxy3d/usePlacedModelSources";
import { substituteExcludedMaps } from "../generate";
import type { HandmadeConquestChallengeSettings } from "../handmade/challenge";
import {
  challengeBattles,
  type HandmadeConquestOptions,
  handmadeConquestDoc,
  pickBlankBattles,
  readHandmadeRun,
} from "../handmade/conquest";
import { useHandmadeMap } from "../handmade/useHandmadeMaps";
import { drawsAsGalaxy } from "../mapStyle";
import type { ConquestState, GalaxyDoc } from "../model";
import { readThreatLevel } from "../threat";
import { unlockedLevel } from "../unlocks";
import { unrestOf } from "../unrest";
import { useGeneratedTerrainPixels } from "../useGeneratedTerrainPixels";
import { useConquestUnlocks } from "../useUnlocks";

/**
 * The props `GalaxyView` takes for a conquest, worked out from the galaxy and
 * its saved state. `setupFaction` is the faction shown while no conquest exists.
 */
export function useConquestViewProps(
  galaxy: GalaxyDoc,
  state: ConquestState | undefined,
  setupFaction: string,
) {
  const reduceMotion = useReduceMotion();
  const effects = useEffectsEnabled();
  const performanceMode = usePerformanceMode();
  // Space maps (voidwater) render as asteroid/comet nodes. This machine's own
  // answer for the maps it has, and the hub's catalog for the rest, so a galaxy
  // of maps nobody here has installed still draws asteroids (issue #1739).
  const nodeMaps = useMemo(
    () => galaxy.nodes.map((n) => n.battle.mapName).filter(Boolean),
    [galaxy.nodes],
  );
  const spaceMaps = useKnownSpaceMaps(nodeMaps);

  const playerFactionId = state?.playerFactionId ?? setupFaction;
  const owners = useMemo(
    () =>
      state?.owners ??
      Object.fromEntries(galaxy.nodes.map((n) => [n.id, n.owner])),
    [state, galaxy],
  );

  // Served from the shared scan cache, so this does not scan again when the
  // setup panel already did (see useUnitsyncScan).
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const installedGame = resolveGameByShortname(
    galaxy.game,
    scan.data?.games ?? [],
  );

  // Fog of war: the systems the player can see. Undefined means no fog (show
  // all), which is also how a finished run reveals the whole map. During setup
  // (no state) it previews visibility around the faction being previewed.
  const visibleIds = useMemo(() => {
    if (!galaxy.rules?.fogOfWar) return undefined;
    if (state) {
      if (state.status !== "active") return undefined;
      return new Set(state.revealed ?? []);
    }
    const owned = galaxy.nodes
      .filter((n) => owners[n.id] === playerFactionId)
      .map((n) => n.id);
    return withinJumps(galaxy, owned, FOG_RANGE);
  }, [galaxy, state, owners, playerFactionId]);

  const unrest = useMemo(() => state && unrestOf(state), [state]);

  // Give each space galaxy its own backdrop palette (varied nebula and
  // starfield tints) unless its theme already sets one, so a fresh galaxy reads
  // as its own place instead of the single restrained default. Only the render
  // doc is themed. All strategic logic keeps using `galaxy`, whose nodes and
  // links are identical.
  const space = drawsAsGalaxy(galaxy);
  const themedGalaxy = useMemo<GalaxyDoc>(() => {
    if (!drawsAsGalaxy(galaxy)) return galaxy;
    if (galaxy.theme?.starPalette || galaxy.theme?.nebulaColors) return galaxy;
    const p = galaxyPalette(galaxy.id);
    return {
      ...galaxy,
      theme: { ...galaxy.theme, starPalette: p.stars, nebulaColors: p.nebula },
    };
  }, [galaxy]);

  // A generated land map stores no pixels, so its land is built again from the
  // document here and handed to the view.
  const terrain = useGeneratedTerrainPixels(galaxy);

  // Where the map's placed models are read from: the installed game, and the
  // map's own folder for a hand-made map.
  const modelSources = usePlacedModelSources(galaxy, {
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: installedGame?.primaryArchive.name,
    pending: Boolean(target) && !scan.data && !scan.error,
  });

  return {
    target,
    scan,
    installedGame,
    space,
    spaceMaps,
    playerFactionId,
    owners,
    visibleIds,
    unrest,
    themedGalaxy,
    terrain,
    modelSources,
    display: { reduceMotion, effects, performanceMode },
  };
}

/** A seed for a new conquest. It drives the enemy turns. */
export const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

/**
 * The map document a conquest on a hand-made map is drawn from: the map read
 * from its folder with the conquest's own choices put back on it (see
 * `../handmade/conquest`). `options` and `held` are the choices of a conquest
 * that has not started, which the map page lets the player change.
 */
export function useHandmadeConquestDoc(
  id: string,
  options: HandmadeConquestOptions,
  held: HandmadeConquestChallengeSettings | undefined,
) {
  const { loading, result, failure } = useHandmadeMap(id);
  const { file, loading: stateLoading, saveFor } = useConquestState();
  const saved = file.conquests[id];
  const run = useMemo(() => (saved ? readHandmadeRun(saved) : null), [saved]);

  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const {
    run: runScan,
    data: scanData,
    loading: scanLoading,
    error: scanError,
  } = scan;
  useEffect(() => {
    if (!scanData && !scanLoading && !scanError) runScan();
  }, [scanData, scanLoading, scanError, runScan]);
  const { eligible, isExcluded } = useMapEligibility();
  const maps = useMemo(
    () => eligible(scanData?.maps ?? []),
    [scanData, eligible],
  );

  const map = result?.ok ? result.doc : undefined;
  const { unlocks } = useConquestUnlocks();
  const ceiling = map ? unlockedLevel(unlocks, map.game.shortname) : 0;

  // A challenge imported for this map sets the choices in place of the player
  // (see `../handmade/heldChallenge`). It applies only before a conquest
  // exists, and only to the version of the map it was made on. The import
  // checked that, and it is checked again here because the map can be replaced
  // between the import and this visit.
  const heldFits =
    !held?.map.fingerprint ||
    held.map.fingerprint === map?.handmade?.fingerprint;
  const challenge = held && !saved && map && heldFits ? held : undefined;
  const staleChallenge = Boolean(held && !saved && map && !heldFits);
  // A challenge plays at its own level whatever the player has unlocked, so
  // two players with one code face the same thing.
  const threatLevel = challenge
    ? readThreatLevel(challenge.threatLevel)
    : Math.min(options.threatLevel, ceiling);
  const chosen: HandmadeConquestOptions = challenge
    ? {
        seed: options.seed,
        fogOfWar: challenge.fogOfWar === true,
        threatLevel,
        named: challenge.nodeMaps,
      }
    : { ...options, threatLevel };

  // A saved conquest keeps the battles it was given. Only a blank location it
  // has no map for, one added to the map since, draws one now. Before a
  // conquest exists, a challenge's named battles are kept the same way, and
  // the ones this install lacks are marked as stand-ins.
  const seed = saved?.seed ?? options.seed;
  const named = challenge?.nodeMaps;
  const fromChallenge = useMemo(
    () => (map ? challengeBattles(map, maps, named) : undefined),
    [map, maps, named],
  );
  const battles = useMemo(
    () =>
      map
        ? pickBlankBattles(map, maps, seed, run?.battles ?? fromChallenge?.kept)
        : {},
    [map, maps, seed, run, fromChallenge],
  );
  const fogOfWar = saved ? run?.fogOfWar : chosen.fogOfWar;
  const level = saved ? run?.threatLevel : threatLevel;
  const substituted = saved ? run?.substituted : fromChallenge?.missing;
  const allMaps = scanData?.maps;
  const galaxy = useMemo(() => {
    if (!map) return undefined;
    return substituteExcludedMaps(
      handmadeConquestDoc(map, {
        fogOfWar,
        threatLevel: level,
        battles,
        substituted,
      }),
      allMaps ?? [],
      isExcluded,
    );
  }, [map, fogOfWar, level, battles, substituted, allMaps, isExcluded]);

  return {
    loading,
    result,
    failure,
    stateLoading,
    saveFor,
    saved,
    run,
    scanData,
    scanError,
    maps,
    map,
    ceiling,
    challenge,
    staleChallenge,
    chosen,
    battles,
    galaxy,
  };
}
