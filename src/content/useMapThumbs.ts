import { useEffect, useState } from "react";
import { usePreferredTarget } from "../play/config";
import { currentScan, primeThumbnails, useUnitsyncThumbnails } from "./config";

/**
 * The thumbnails of every installed map, and whether they have been read. The
 * thumbnail hook answers with an empty batch before it has started, so the same
 * read is awaited here to tell that apart from a map that is not installed.
 *
 * `installed` is the names the scan found, or undefined until it lands. The scan
 * answers long before the thumbnails when they are not cached, because those are
 * a render of every installed map (issue #6255).
 */
export function useMapThumbs() {
  const { target, loading } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const { thumbs } = useUnitsyncThumbnails(enginePath, dataDir);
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
  const read = !loading && (!target || readKey === targetKey);
  const installed = scanned?.key === targetKey ? scanned.names : undefined;
  return { target, thumbs, read, installed };
}
