/**
 * Everything needed to draw a map's features, read for one map and one game
 * (issue #5838): where the map places each feature, the game's feature types,
 * and the models those types name.
 *
 * A map shown on its own has no game, but its features still need one, because
 * the game's types say which model a feature draws. A map's own features are
 * defined in its archive and resolve under any game. So a page with no game in
 * context takes the game the player last set up a skirmish in, or failing that
 * the first installed game, and says which it used.
 *
 * A model is read from the game first, as the engine finds one, and a model the
 * game does not have is then read from the map's own archive, which is where a
 * map ships the models of its trees and rocks.
 */

import { useSetting } from "@picoframe/frame";
import { useEffect, useMemo, useState } from "react";

import {
  type FeatureDefsResult,
  type MapFeaturesResult,
  type UnitModelResult,
  unitsyncFeatureDefs,
  unitsyncMapFeatures,
} from "@/content/bindings";
import {
  loadUnitsyncUnitModels,
  useUnitsyncArchiveTree,
  useUnitsyncScan,
} from "@/content/config";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { withinGameFilter } from "@/profile/gameScope";
import type { FeatureSpot, MapFeatureSet } from "./featuresLayer";

/** Reads already asked for this session, so a page opened twice reads once. */
const featureDefsAsked = new Map<string, Promise<FeatureDefsResult>>();
const mapFeaturesAsked = new Map<string, Promise<MapFeaturesResult>>();

function once<T>(
  asked: Map<string, Promise<T>>,
  key: string,
  read: () => Promise<T>,
): Promise<T> {
  const known = asked.get(key);
  if (known) return known;
  const pending = read();
  asked.set(key, pending);
  // A read that failed is asked again next time rather than failing forever.
  pending.catch(() => asked.delete(key));
  return pending;
}

/**
 * Every feature type the engine would load for a game, on a map when one is
 * named, read once a session for each.
 */
export function readFeatureDefs(
  enginePath: string,
  dataDir: string,
  gameArchive: string,
  map: string | undefined,
): Promise<FeatureDefsResult> {
  return once(
    featureDefsAsked,
    `${dataDir}\u0000${enginePath}\u0000${gameArchive}\u0000${map ?? ""}`,
    () => unitsyncFeatureDefs({ enginePath, dataDir, gameArchive, map }),
  );
}

/**
 * The file name of the archive a map is in, which the model reader opens as a
 * game archive to read the models the map ships. The scan names a map's
 * archive by a display name, which the model reader cannot open, so the file
 * comes from the archive tree, as the map detail page's own delete and
 * decompile buttons get it. `loading` is true while that read is in flight.
 */
export function useMapArchiveFile(
  enginePath: string | undefined,
  dataDir: string | undefined,
  mapName: string | undefined,
  enabled = true,
): { file: string | undefined; loading: boolean } {
  const scan = useUnitsyncScan(
    enabled ? enginePath : undefined,
    enabled ? dataDir : undefined,
  );
  const listed = scan.data?.maps.find((m) => m.name === mapName)?.archives[0]
    ?.name;
  const archiveTree = useUnitsyncArchiveTree(
    enabled ? enginePath : undefined,
    enabled ? dataDir : undefined,
    listed,
  );
  return {
    file: archiveTree.tree?.archivePath?.split(/[\\/]/).pop(),
    loading: archiveTree.loading,
  };
}

/** Read the models `objects` name, from the game and then from the map. */
export async function readModels(
  enginePath: string,
  dataDir: string,
  gameArchive: string,
  mapArchive: string | undefined,
  objects: string[],
): Promise<Map<string, UnitModelResult | null>> {
  const models = await loadUnitsyncUnitModels(
    enginePath,
    dataDir,
    gameArchive,
    objects,
  );
  const missing = objects.filter((o) => !models.get(o)?.root);
  if (!mapArchive || missing.length === 0) return models;
  try {
    const fromMap = await loadUnitsyncUnitModels(
      enginePath,
      dataDir,
      mapArchive,
      missing,
    );
    for (const [object, model] of fromMap) {
      if (model?.root) models.set(object, model);
    }
  } catch {
    // The map's archive would not mount, so its own models stay markers.
  }
  return models;
}

export interface MapFeatureSetState {
  /** Null until everything has read, and when there is nothing to draw. */
  set: MapFeatureSet | null;
  /** The game the feature types were read from, by its name. */
  gameName: string | null;
  loading: boolean;
  error: string | null;
}

/**
 * Read a map's features for drawing. `mapName` is the name unitsync lists the
 * map under. `gameName` is the game the page is about, by the name the scan
 * reports, or undefined to fall back to the player's last skirmish game. A
 * game that is not installed falls back to the first one that is.
 * `enabled` false reads nothing.
 *
 * `placed` is the features to draw when the caller already has them, as a
 * replay's track does (issue #5840), and the map's own list is then not read.
 * Their types and models are read as for the map's own.
 */
export function useMapFeatureSet(
  enginePath: string | undefined,
  dataDir: string | undefined,
  mapName: string | undefined,
  gameName?: string,
  enabled = true,
  placed?: readonly FeatureSpot[],
): MapFeatureSetState {
  const scan = useUnitsyncScan(
    enabled ? enginePath : undefined,
    enabled ? dataDir : undefined,
  );
  // Only the game is read off the skirmish draft, and through the setting
  // rather than `useSkirmishDraft`, whose module builds a whole default roster.
  const [draft] = useSetting<{ gameName?: string } | null>(
    "play.skirmish",
    null,
  );
  const games = scan.data?.games;
  const game = useMemo(() => {
    const offered = withinGameFilter(withoutGeneratedGames(games ?? []));
    const wanted = gameName ?? draft?.gameName;
    return (games ?? []).find((g) => g.name === wanted) ?? offered[0];
  }, [games, gameName, draft?.gameName]);
  const gameArchive = game?.primaryArchive.name;
  const archiveTree = useMapArchiveFile(enginePath, dataDir, mapName, enabled);
  const mapArchive = archiveTree.file;

  const [state, setState] = useState<{
    key: string;
    placed: readonly FeatureSpot[] | undefined;
    set: MapFeatureSet | null;
    error: string | null;
  } | null>(null);
  const key = [enginePath, dataDir, mapName, gameArchive, mapArchive].join(
    "\u0000",
  );
  const ready =
    enabled &&
    !!enginePath &&
    !!dataDir &&
    !!mapName &&
    !!gameArchive &&
    !archiveTree.loading;

  useEffect(() => {
    if (!ready || !enginePath || !dataDir || !mapName || !gameArchive) return;
    let cancelled = false;
    (async () => {
      const [spots, defs] = await Promise.all([
        placed ??
          once(
            mapFeaturesAsked,
            `${dataDir}\u0000${enginePath}\u0000${mapName}`,
            () => unitsyncMapFeatures({ enginePath, dataDir, map: mapName }),
          ).then((read) => read.features),
        readFeatureDefs(enginePath, dataDir, gameArchive, mapName),
      ]);
      if (spots.length === 0) return null;
      const types = new Map(defs.features.map((t) => [t.name, t]));
      const objects = new Set<string>();
      for (const feature of spots) {
        const object = types.get(feature.type)?.object;
        if (object) objects.add(object);
      }
      const models = await readModels(
        enginePath,
        dataDir,
        gameArchive,
        mapArchive,
        [...objects],
      );
      return { placed: spots, types, models };
    })()
      .then((set) => {
        if (!cancelled) setState({ key, placed, set, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({ key, placed, set: null, error: String(e) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    ready,
    key,
    enginePath,
    dataDir,
    mapName,
    gameArchive,
    mapArchive,
    placed,
  ]);

  const current = state?.key === key && state.placed === placed ? state : null;
  return {
    set: ready ? (current?.set ?? null) : null,
    gameName: game?.name ?? null,
    loading: ready && !current,
    error: current?.error ?? null,
  };
}
