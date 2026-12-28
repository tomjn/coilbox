import { useCallback } from "react";
import { discardUnits } from "../campaign/units";
import { createDocumentStore } from "../lib/documentStore";
import { discardOperationPictures } from "../operations/pictures";
import {
  conquestDelete,
  conquestList,
  conquestStateLoad,
  conquestStateSave,
} from "./bindings";
import {
  type ConquestState,
  type ConquestStateFile,
  type GalaxyDoc,
  parseConquestStateFile,
  parseGalaxyJson,
  reconcileState,
} from "./model";

/** A parsed galaxy plus where it came from (bundled galaxies are read-only). */
export interface LoadedGalaxy {
  galaxy: GalaxyDoc;
  source: "local" | "bundled";
}

/** Read + parse every stored galaxy document, skipping invalid ones. */
async function fetchGalaxies(): Promise<LoadedGalaxy[]> {
  const { items } = await conquestList({});
  const loaded: LoadedGalaxy[] = [];
  for (const item of items) {
    let reason: string | undefined;
    const galaxy = parseGalaxyJson(item.json, (r) => {
      reason = r;
    });
    if (galaxy) {
      loaded.push({ galaxy, source: item.source });
    } else {
      console.warn("skipping invalid galaxy document", item.source, reason);
    }
  }
  return loaded;
}

const galaxyStore = createDocumentStore<LoadedGalaxy[]>(fetchGalaxies, []);

/**
 * Re-read the galaxy list from disk, refresh the shared session cache, and
 * push the result to every mounted {@link useGalaxies}. Call after a
 * save/delete/import.
 */
export const refreshGalaxies = galaxyStore.refresh;

/**
 * Load every stored galaxy. Serves the session cache on mount, else reads and
 * parses each document, skipping (with a console warning) any that fail
 * validation, so one malformed bundled or imported galaxy can't break the hub.
 */
export function useGalaxies() {
  const { data: galaxies, loading, error, refresh } = galaxyStore.useStore();
  return { galaxies, loading, error, refresh };
}

/**
 * Synchronous read of a loaded galaxy from the session cache, or `undefined`
 * if the list hasn't loaded yet. For non-React callers that need a best-effort
 * title now, chiefly the breadcrumb `crumb` resolvers.
 */
export function getCachedGalaxy(id: string): LoadedGalaxy | undefined {
  return galaxyStore.getCached()?.find((l) => l.galaxy.id === id);
}

/** Call `onChange` whenever the galaxies change. Returns the unsubscribe. */
export const subscribeGalaxies = galaxyStore.subscribe;

/**
 * Delete a stored galaxy document and the picture of its map, then refresh the
 * list. A picture that cannot be deleted does not fail the delete.
 */
export async function deleteGalaxy(id: string): Promise<void> {
  await conquestDelete({ id });
  await discardOperationPictures(`conquest:${id}`);
  await refreshGalaxies();
}

/** The empty state document, matching the plugin's default. */
const emptyStateFile: ConquestStateFile = { schemaVersion: 1, conquests: {} };

/** Read + parse the run-state file from disk. A file that cannot be read
 *  throws, so the store reports a failed load and refuses to save over it. */
async function fetchStateFile(): Promise<ConquestStateFile> {
  const { json } = await conquestStateLoad({});
  return parseConquestStateFile(json);
}

/**
 * Shared run-state store, so a save in one consumer (chiefly the battle
 * overlay's `useConquestBattleRun`) is seen immediately by every other mounted
 * {@link useConquestState}, above all the map. Without this each hook call held
 * its own `useState` copy, so a resolved battle updated the overlay's copy and
 * disk but left the map rendering the pre-battle turn and owners until a
 * remount.
 */
const stateStore = createDocumentStore<ConquestStateFile>(
  fetchStateFile,
  emptyStateFile,
);

/** Re-read the run-state file, refresh the shared cache, and notify consumers. */
export const refreshConquestState = stateStore.refresh;

/**
 * Synchronous read of a galaxy's saved run from the session cache, or
 * `undefined` if it has none or the file has not loaded yet. For the
 * breadcrumb, which cannot use a hook.
 */
export function getCachedConquestState(id: string): ConquestState | undefined {
  return stateStore.getCached()?.conquests[id];
}

/** Call `onChange` whenever the run-state file changes. Returns the unsubscribe. */
export const subscribeConquestState = stateStore.subscribe;

/**
 * Persist one galaxy's run state (or remove it with `undefined`), updating the
 * shared cache and pushing it to every consumer so the map re-renders at once.
 * Builds on the latest cache, so two quick saves don't clobber each other. A
 * save that fails shows what is on disk again (issue #7041).
 */
async function saveConquestState(
  galaxyId: string,
  state: ConquestState | undefined,
): Promise<void> {
  const conquests = { ...stateStore.getForWrite().conquests };
  // Removing a conquest removes its builder units first, so one that cannot be
  // removed leaves the conquest to try again (issue #4518).
  if (!state && conquests[galaxyId]?.units) {
    await discardUnits({ scope: "conquest", id: galaxyId });
  }
  // Before the state changes, because an open map page takes a new picture of
  // the bare map when it does, and that one must not be deleted. The id may be
  // a generated galaxy's or a hand-made map's.
  if (!state) {
    await discardOperationPictures(`conquest:${galaxyId}`, `map:${galaxyId}`);
  }
  if (state) {
    conquests[galaxyId] = state;
  } else {
    delete conquests[galaxyId];
  }
  const next: ConquestStateFile = { schemaVersion: 1, conquests };
  await stateStore.save(next, () =>
    conquestStateSave({ json: JSON.stringify(next) }),
  );
}

/**
 * Load / save wrappers around the run-state commands, backed by the shared
 * store above. State is stored separately from galaxy documents so bundled
 * (read-only) galaxies still track runs. Each galaxy's saved state is healed
 * against its (possibly updated) document via {@link reconcileState} on read.
 */
export function useConquestState() {
  const { data: file, loading, error, refresh } = stateStore.useStore();

  /** A galaxy's saved run, healed against the current document. */
  const stateFor = useCallback(
    (galaxy: GalaxyDoc): ConquestState | undefined => {
      const saved = file.conquests[galaxy.id];
      return saved ? reconcileState(galaxy, saved) : undefined;
    },
    [file],
  );

  return {
    file,
    loading,
    error,
    refresh,
    saveFor: saveConquestState,
    stateFor,
  };
}
