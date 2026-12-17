import { useEffect, useState } from "react";
import { usePreferredTarget } from "../play/config";
import { primeThumbnails, useUnitsyncThumbnails } from "./config";

/**
 * The thumbnails of every installed map, and whether they have been read. The
 * thumbnail hook answers with an empty batch before it has started, so the same
 * read is awaited here to tell that apart from a map that is not installed.
 */
export function useMapThumbs() {
  const { target, loading } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const { thumbs } = useUnitsyncThumbnails(enginePath, dataDir);
  const [readKey, setReadKey] = useState<string>();
  useEffect(() => {
    if (!enginePath || !dataDir) return;
    let stale = false;
    primeThumbnails(enginePath, dataDir)
      .catch(() => {})
      .then(() => {
        if (!stale) setReadKey(`${dataDir}\n${enginePath}`);
      });
    return () => {
      stale = true;
    };
  }, [enginePath, dataDir]);
  // With no engine there is nothing to read, so every map counts as missing.
  const read = !loading && (!target || readKey === `${dataDir}\n${enginePath}`);
  return { target, thumbs, read };
}
