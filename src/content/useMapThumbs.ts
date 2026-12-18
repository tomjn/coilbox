import { useEffect, useMemo, useState } from "react";
import { unitsyncThumbUrl } from "../lib/assetUrl";
import { usePreferredTarget } from "../play/config";
import {
  currentScan,
  loadUnitsyncMinimap,
  type MapThumbData,
  primeThumbnails,
  THUMB_MINIMAP_MIP,
  useUnitsyncThumbnails,
} from "./config";

/**
 * Whether the thumbnails of a target have been read, and the names its scan
 * found. `installed` is undefined until the scan lands. It answers long before
 * the thumbnails when they are not cached, because those are a render of every
 * installed map (issue #6255). `loading` holds `read` back while the target
 * itself is still being chosen.
 */
function useMapReadState(
  enginePath: string | undefined,
  dataDir: string | undefined,
  loading: boolean,
) {
  const targetKey = `${dataDir}\n${enginePath}`;
  const [readKey, setReadKey] = useState<string>();
  const [scanned, setScanned] = useState<{
    key: string;
    names: ReadonlySet<string>;
  }>();
  useEffect(() => {
    if (!enginePath || !dataDir) return;
    let stale = false;
    const key = `${dataDir}\n${enginePath}`;
    currentScan(enginePath, dataDir)
      .then((scan) => {
        if (!stale && !scan.initFailure) {
          setScanned({ key, names: new Set(scan.maps.map((m) => m.name)) });
        }
      })
      .catch(() => {});
    primeThumbnails(enginePath, dataDir)
      .catch(() => {})
      .then(() => {
        if (!stale) setReadKey(key);
      });
    return () => {
      stale = true;
    };
  }, [enginePath, dataDir]);
  // With no engine there is nothing to read, so every map counts as missing.
  const read = !loading && (!enginePath || !dataDir || readKey === targetKey);
  const installed = scanned?.key === targetKey ? scanned.names : undefined;
  return { read, installed };
}

/**
 * The thumbnails of every installed map, and whether they have been read. The
 * thumbnail hook answers with an empty batch before it has started, so the same
 * read is awaited here to tell that apart from a map that is not installed.
 *
 * `installed` is the names the scan found, or undefined until it lands.
 */
export function useMapThumbs() {
  const { target, loading } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const { thumbs } = useUnitsyncThumbnails(enginePath, dataDir);
  const { read, installed } = useMapReadState(enginePath, dataDir, loading);
  return { target, thumbs, read, installed };
}

/**
 * One installed map's thumbnail, rendered on its own. Undefined while it renders
 * or when no map is given, null when it could not be rendered.
 */
export function useOwnThumb(
  target: { enginePath: string; dataDir: string } | null,
  mapName: string | undefined,
): MapThumbData | null | undefined {
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const key =
    enginePath && dataDir && mapName
      ? `${dataDir}\n${enginePath}\n${mapName}`
      : undefined;
  const [answer, setAnswer] = useState<{
    key: string;
    thumb: MapThumbData | null;
  }>();
  useEffect(() => {
    if (!key || !enginePath || !dataDir || !mapName) return;
    let live = true;
    loadUnitsyncMinimap(enginePath, dataDir, mapName, THUMB_MINIMAP_MIP)
      .then((res): MapThumbData | null => {
        const url = res.file ? unitsyncThumbUrl(res.file) : res.dataUrl;
        return url
          ? { url, width: res.widthElmos, height: res.heightElmos }
          : null;
      })
      .catch(() => null)
      .then((thumb) => {
        if (live) setAnswer({ key, thumb });
      });
    return () => {
      live = false;
    };
  }, [key, enginePath, dataDir, mapName]);
  return key && answer?.key === key ? answer.thumb : undefined;
}

/**
 * The batch of thumbnails with one map's picture in it before the batch has
 * finished. A page that shows a single map reads its picture from the result in
 * place of the batch. When the batch is not cached it is a render of every
 * installed map, so the one map is rendered on its own as soon as the scan says
 * it is installed (issue #6259). Once the batch has the map, the batch's
 * picture is the one used.
 */
export function useThumbsWithMap(
  thumbs: Map<string, MapThumbData>,
  enginePath: string | undefined,
  dataDir: string | undefined,
  mapName: string | undefined,
): Map<string, MapThumbData> {
  const { read, installed } = useMapReadState(enginePath, dataDir, false);
  const target = enginePath && dataDir ? { enginePath, dataDir } : null;
  const have = mapName ? thumbs.has(mapName) : false;
  const own = useOwnThumb(
    target,
    mapName && !have && !read && installed?.has(mapName) ? mapName : undefined,
  );
  return useMemo(
    () =>
      mapName && own && !have ? new Map(thumbs).set(mapName, own) : thumbs,
    [thumbs, mapName, own, have],
  );
}
