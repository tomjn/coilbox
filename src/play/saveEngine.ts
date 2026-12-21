/**
 * Which engine resumes a save, until issue #6380 picks the engine that wrote it.
 * An engine is paired with the content folder it lives in, so a save runs on an
 * engine from the folder it was found in: the preferred engine when it lives
 * there, and that folder's newest otherwise.
 */

import { compareEngineVersions } from "../content/engineVersion";

/** The engine to run and the content folder to run it in. */
export interface SaveEngine {
  executable: string;
  dataDir: string;
}

interface Root {
  path: string;
  engines: readonly {
    executable: string;
    version: string;
    syncVersion?: string;
  }[];
}

/** Null when the save's folder has no engine, so nothing can resume it. */
export function engineForSave(
  folder: string,
  preferred: SaveEngine | null,
  roots: readonly Root[],
): SaveEngine | null {
  if (preferred && preferred.dataDir === folder) return preferred;
  const engines = roots.find((r) => r.path === folder)?.engines ?? [];
  let newest: (typeof engines)[number] | undefined;
  for (const engine of engines) {
    if (
      !newest ||
      compareEngineVersions(
        engine.syncVersion ?? engine.version,
        newest.syncVersion ?? newest.version,
      ) > 0
    ) {
      newest = engine;
    }
  }
  return newest ? { executable: newest.executable, dataDir: folder } : null;
}
