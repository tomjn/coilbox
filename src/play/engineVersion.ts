import { loadContentState } from "@/content/contentState";

/**
 * The version of the installed engine whose binary is `executable`: the one it
 * reported, or its folder name when it has not reported one. Null when the
 * engine is no longer among the installed. Never rejects, because every caller
 * has something to say about an unknown version.
 *
 * Kept apart from `useCrashTriage` so that a launch can ask for it without
 * pulling in the rest of crash triage.
 */
export async function installedEngineVersion(
  executable: string | undefined,
): Promise<string | null> {
  if (!executable) return null;
  try {
    const state = await loadContentState();
    for (const root of state.roots) {
      const e = root.engines.find((e) => e.executable === executable);
      if (e) return e.syncVersion ?? e.version;
    }
  } catch {
    // The report says the version is unknown.
  }
  return null;
}
