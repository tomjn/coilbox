import { useEffect, useState } from "react";
import { type SplatChannels, unitsyncMapTexture } from "@/content/bindings";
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

/** One texture read: the picture and, for `splatDistrTex`, the map's
 *  `splats` table. */
type TextureRead = { dataUrl: string; splats?: SplatChannels };

/**
 * One of a map's `resources` textures, or null when none will read.
 *
 * A map folder's own texture comes first. Then unitsync, which reads an
 * installed map's own texture, or with no map name the engine's default, such
 * as the base content's `bitmaps/detailtex2.bmp` for `detailTex`. A read that
 * fails counts as nothing found, so the next one is tried.
 */
async function readMapTexture(
  resource: string,
  { enginePath, dataDir, mapName, folder }: MapTextureSource,
  reads: MapTextureReads,
): Promise<TextureRead | null> {
  if (folder) {
    const own = await Promise.resolve()
      .then(() => reads.folder({ path: folder, resource }))
      .catch(() => null);
    if (own?.dataUrl) return { dataUrl: own.dataUrl, splats: own.splats };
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
    if (read?.dataUrl) return { dataUrl: read.dataUrl, splats: read.splats };
  }
  return null;
}

/** One of a map's `resources` textures as a PNG `data:` URL, or null when
 *  none will read. See {@link readMapTexture} for where it looks. */
export async function resolveMapTexture(
  resource: string,
  source: MapTextureSource,
  reads: MapTextureReads = appReads,
): Promise<string | null> {
  return (await readMapTexture(resource, source, reads))?.dataUrl ?? null;
}

/** The engine's `splats` table when a map gives none (`CMapInfo::ReadSplats`):
 *  each layer tiles as often as the plain detail texture, at full strength. */
export const DEFAULT_SPLAT_CHANNELS: SplatChannels = {
  texScales: [DETAIL_TEX_RES, DETAIL_TEX_RES, DETAIL_TEX_RES, DETAIL_TEX_RES],
  texMults: [1, 1, 1, 1],
};

/**
 * A map's splat distribution: `resources.splatDistrTex`, stretched over the
 * whole map, whose four channels weigh four tiling layers, with each layer's
 * tiling and strength from the map's `splats` table. The engine weighs both
 * colour splats (`splatDetailTex`) and detail normal splats with the same one.
 */
export type SplatDistribution = SplatChannels & { src: string };

/**
 * A map's colour splats, which the engine draws in place of the plain detail
 * texture: four greyscale patterns, one per channel of `detailSrc`
 * (`resources.splatDetailTex`), mixed by the distribution.
 */
export type MapSplats = { detailSrc: string; distribution: SplatDistribution };

/** The map's splat distribution, or null when it has none that reads. */
export async function resolveSplatDistribution(
  source: MapTextureSource,
  reads: MapTextureReads = appReads,
): Promise<SplatDistribution | null> {
  const read = await readMapTexture("splatDistrTex", source, reads);
  if (!read) return null;
  return { ...(read.splats ?? DEFAULT_SPLAT_CHANNELS), src: read.dataUrl };
}

/**
 * The map's colour splats, or null unless both its pattern texture and its
 * distribution read. The engine draws the plain detail texture then.
 */
export async function resolveMapSplats(
  source: MapTextureSource,
  reads: MapTextureReads = appReads,
): Promise<MapSplats | null> {
  const [detailSrc, distribution] = await Promise.all([
    resolveMapTexture("splatDetailTex", source, reads),
    resolveSplatDistribution(source, reads),
  ]);
  return detailSrc && distribution ? { detailSrc, distribution } : null;
}

/** Session cache of unitsync reads, keyed by what was read, then engine, data
 *  folder and map. A folder's read is not kept, because building the map
 *  again can change the file. */
const cache = new Map<string, unknown>();
const pending = new Map<string, Promise<unknown>>();

/**
 * One read of `source` for the 3D preview: its result, and undefined while
 * still reading. `what` names the read in the cache key, and `read` must be
 * the same function every render.
 */
function useMapRead<T>(
  what: string,
  source: MapTextureSource,
  read: (source: MapTextureSource) => Promise<T>,
): T | undefined {
  const { enginePath, dataDir, mapName, folder } = source;
  const key = `${what}::${dataDir ?? ""}::${enginePath ?? ""}::${mapName ?? ""}::${folder ?? ""}`;
  const [found, setFound] = useState<{ key: string; value: T } | null>(null);

  useEffect(() => {
    const keep = !folder && !!enginePath && !!dataDir;
    if (keep && cache.has(key)) {
      setFound({ key, value: cache.get(key) as T });
      return;
    }
    let cancelled = false;
    const run = () => read({ enginePath, dataDir, mapName, folder });
    (keep ? (shareInFlight(pending, key, run) as Promise<T>) : run()).then(
      (value) => {
        if (keep) cache.set(key, value);
        if (!cancelled) setFound({ key, value });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, read, enginePath, dataDir, mapName, folder]);

  return found?.key === key ? found.value : undefined;
}

/**
 * The map's detail texture for the 3D preview's `detailSrc`: a `data:` URL,
 * null when none will read (the preview then draws its own grain), and
 * undefined while still reading.
 */
export function useMapDetailTexture(source: MapTextureSource) {
  return useMapRead("detailTex", source, readDetail);
}

const readDetail = (source: MapTextureSource) =>
  resolveMapTexture("detailTex", source);

/**
 * The map's colour splats for the 3D preview's `splats`: null when it has
 * none, which leaves the plain detail texture, and undefined while still
 * reading.
 */
export function useMapSplats(source: MapTextureSource) {
  return useMapRead("splats", source, readSplats);
}

const readSplats = (source: MapTextureSource) => resolveMapSplats(source);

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

/** A map folder's own colour splats. The engine has none of its own to fall
 *  back to, so only the folder is read. Undefined while there is no folder. */
export function useFolderSplats(folder: string | undefined) {
  const splats = useMapSplats({ folder });
  return folder ? splats : undefined;
}
