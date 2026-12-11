import { useEffect, useState } from "react";
import { unitsyncMapTexture } from "@/content/bindings";
import { shareInFlight } from "@/content/inFlight";
import { usePreferredTarget } from "@/play/config";
import { mcReadMapTexture } from "../../bindings";

/**
 * How often the engine repeats a map's detail texture: 0.02 a world unit,
 * once every 50 elmos whatever the map's size (`SMF_DETAILTEX_RES` in the
 * engine's `SMFFragProg.glsl`).
 */
export const DETAIL_TEX_RES = 0.02;

/** How many times the detail texture repeats across a map `worldWidth` by
 *  `worldHeight` elmos, as the engine tiles it. */
export function detailTiling(
  worldWidth: number,
  worldHeight: number,
): [number, number] {
  return [worldWidth * DETAIL_TEX_RES, worldHeight * DETAIL_TEX_RES];
}

/** Where a map's textures can be read from. */
export type MapTextureSource = {
  /** The engine whose unitsync reads the map, and its data folder. */
  enginePath?: string;
  dataDir?: string;
  /** The map's name, when it is installed where unitsync can find it. */
  mapName?: string;
  /** A map folder on disk, for a map being built or taken apart. */
  folder?: string;
};

/** The reads {@link resolveMapTexture} makes, passed in so a test can stand
 *  in for the app. */
export type MapTextureReads = {
  folder: typeof mcReadMapTexture;
  unitsync: typeof unitsyncMapTexture;
};

const appReads: MapTextureReads = {
  folder: (args) => mcReadMapTexture(args),
  unitsync: (args) => unitsyncMapTexture(args),
};

/**
 * One of a map's `resources` textures as a PNG `data:` URL, or null when none
 * will read.
 *
 * A map folder's own texture comes first. Then unitsync, which reads an
 * installed map's own texture, or with no map name the engine's default, such
 * as the base content's `bitmaps/detailtex2.bmp` for `detailTex`. A read that
 * fails counts as nothing found, so the next one is tried.
 */
export async function resolveMapTexture(
  resource: string,
  { enginePath, dataDir, mapName, folder }: MapTextureSource,
  reads: MapTextureReads = appReads,
): Promise<string | null> {
  if (folder) {
    const own = await Promise.resolve()
      .then(() => reads.folder({ path: folder, resource }))
      .catch(() => null);
    if (own?.dataUrl) return own.dataUrl;
  }
  if (enginePath && dataDir) {
    const read = await Promise.resolve()
      .then(() =>
        reads.unitsync({
          enginePath,
          dataDir,
          resource,
          ...(mapName ? { mapName } : {}),
        }),
      )
      .catch(() => null);
    if (read?.dataUrl) return read.dataUrl;
  }
  return null;
}

/** Session cache of unitsync reads, keyed by engine, data folder, map and
 *  resource. A folder's read is not kept, because building the map again
 *  can change the file. */
const cache = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

/**
 * The map's detail texture for the 3D preview's `detailSrc`: a `data:` URL,
 * null when none will read (the preview then draws its own grain), and
 * undefined while still reading.
 */
export function useMapDetailTexture(source: MapTextureSource) {
  const { enginePath, dataDir, mapName, folder } = source;
  const key = `${dataDir ?? ""}::${enginePath ?? ""}::${mapName ?? ""}::${folder ?? ""}`;
  const [found, setFound] = useState<{
    key: string;
    url: string | null;
  } | null>(null);

  useEffect(() => {
    const keep = !folder && !!enginePath && !!dataDir;
    const kept = keep ? cache.get(key) : undefined;
    if (kept !== undefined) {
      setFound({ key, url: kept });
      return;
    }
    let cancelled = false;
    const read = () =>
      resolveMapTexture("detailTex", { enginePath, dataDir, mapName, folder });
    (keep ? shareInFlight(pending, key, read) : read()).then((url) => {
      if (keep) cache.set(key, url);
      if (!cancelled) setFound({ key, url });
    });
    return () => {
      cancelled = true;
    };
  }, [key, enginePath, dataDir, mapName, folder]);

  return found?.key === key ? found.url : undefined;
}

/**
 * The detail texture for a map folder being built or taken apart: its own,
 * else the engine's default from the player's preferred engine. Undefined
 * while there is no folder yet.
 */
export function useFolderDetailTexture(folder: string | undefined) {
  const { target } = usePreferredTarget();
  const src = useMapDetailTexture({
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    folder,
  });
  return folder ? src : undefined;
}
