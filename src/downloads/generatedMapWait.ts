/*
 * Maps an Eclipse server makes on request (issue #6341). Its map service has no
 * entry for such a map until the server has built it, so the first ask for a map
 * nobody has played yet comes back empty even though the map will exist shortly.
 */

/** The name prefix of the maps an Eclipse server builds. */
const GENERATED_MAP_PREFIX = "Eclipse_";

/**
 * How long Coilbox keeps asking a map service for a map it has no entry for,
 * before it reports the map as not found.
 *
 * The source is Eclipse's own launcher text, version 2026.12.19: "The server is
 * building the map (about a minute), then it downloads...". This is twice that
 * minute, to cover a slow build. Nobody has measured a real Mapgen 2.5 build, so
 * the figure is a margin on the launcher's, not a measurement. Replace it with
 * one once there is a timed build. A longer cap only delays the failure message
 * for a map that does not exist.
 */
export const GENERATED_MAP_WAIT_MS = 120_000;

/**
 * The gap between two asks. Each ask is one search request to the server's map
 * service, so this keeps one player to six requests a minute while the server
 * builds. It is a choice, not a figure from Eclipse.
 */
export const GENERATED_MAP_POLL_MS = 10_000;

/**
 * Whether a map is one the server it is asked of builds on request: an
 * `Eclipse_` name, asked of a server that has a map service. Any other map is
 * either there or not, so it is never waited for.
 */
export function isGeneratedMap(
  mapName: string,
  mapServiceUrl: string | null,
): boolean {
  return mapServiceUrl !== null && mapName.startsWith(GENERATED_MAP_PREFIX);
}

/** Resolves after `ms`, or rejects at once when `signal` aborts. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Download cancelled."));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Download cancelled."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
