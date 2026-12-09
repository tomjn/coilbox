/**
 * The feature types a scenario can place: every one its game defines, and the
 * ones its map adds (issues #5842, #5843).
 *
 * One hook for the picker that offers them, the map that draws the ones placed
 * and the validator that checks a placed one is still there. Each read is
 * cached for the session, so the three of them asking is one read.
 */

import { useEffect, useState } from "react";

import type { FeatureType } from "@/content/bindings";
import { useUnitsyncScan } from "@/content/config";
import { gameForIdentity } from "@/content/useGameUnits";
import { usePreferredTarget } from "@/play/config";
import { readFeatureDefs, useMapArchiveFile } from "./useMapFeatureSet";

export interface GameFeatures {
  /** Every feature type, in name order. Empty until read. */
  features: FeatureType[];
  /** A read is in flight, so an empty list is not yet an answer. */
  loading: boolean;
  /** Engine and data folder the reads were made with. */
  enginePath?: string;
  dataDir?: string;
  /** The game's archive, which a model is read from first. */
  gameArchive?: string;
  /** The map's archive file, which a model the game lacks is read from. */
  mapArchive?: string;
}

const NONE: FeatureType[] = [];

/** The feature types of `gameName` on `mapName`, by the names the scan lists
 *  them under. The map is optional: without one, the game's own types. */
export function useGameFeatures(
  gameName: string,
  mapName: string | undefined,
  enabled = true,
): GameFeatures {
  const { target } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const scan = useUnitsyncScan(enginePath, dataDir);
  const gameArchive = gameForIdentity(scan.data?.games ?? [], gameName)
    ?.primaryArchive.name;
  const map = useMapArchiveFile(enginePath, dataDir, mapName, enabled);

  const key = [enginePath, dataDir, gameArchive, mapName].join("\u0000");
  const [read, setRead] = useState<{
    key: string;
    features: FeatureType[];
  } | null>(null);
  const ready = enabled && !!enginePath && !!dataDir && !!gameArchive;

  useEffect(() => {
    if (!ready || !enginePath || !dataDir || !gameArchive) return;
    let cancelled = false;
    readFeatureDefs(enginePath, dataDir, gameArchive, mapName || undefined)
      .then((result) => {
        if (!cancelled) setRead({ key, features: result.features });
      })
      // A read that failed offers nothing, which is what the picker and the
      // validator are told: neither has anything it could check against.
      .catch(() => {
        if (!cancelled) setRead({ key, features: NONE });
      });
    return () => {
      cancelled = true;
    };
  }, [ready, key, enginePath, dataDir, gameArchive, mapName]);

  const current = read?.key === key ? read : null;
  return {
    features: current?.features ?? NONE,
    loading: scan.loading || (ready && !current),
    enginePath,
    dataDir,
    gameArchive,
    mapArchive: map.file,
  };
}
