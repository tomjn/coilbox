/**
 * Deciding which stored textures nothing needs any more (#6749).
 *
 * The store is shared by every unit and named by content, so a refreshed
 * texture leaves its old version behind and something has to clear it. The copy
 * in the store may be the only one there is, so everything that prunes goes
 * through here, where every document that can still ask for one is counted.
 */

import { legoTexturePrune } from "./bindings";
import type { LegoProject } from "./model";
import { savedUnitsAndModules } from "./projects";
import { texturesInUse } from "./rawImport";

const openDocuments = new Set<() => LegoProject[]>();

/**
 * Keep the textures of an open unit, and of each document undo and redo can
 * bring back. `read` is asked at each prune, so it answers with the history as
 * it is then. Returns the call that lets them go.
 */
export function holdTextures(read: () => LegoProject[]): () => void {
  openDocuments.add(read);
  return () => {
    openDocuments.delete(read);
  };
}

/**
 * Delete the stored textures that no saved unit or module names, no open unit's
 * history names, and `keys` does not list. The store itself keeps the ones put
 * there since coilbox started.
 *
 * Does nothing when a saved unit cannot be read, because a texture only it names
 * would go (#7029). A prune that fails is ignored: it leaves files that take up
 * room and nothing else.
 */
export async function pruneTextures(keys: string[]): Promise<void> {
  const saved = await savedUnitsAndModules();
  if (!saved) return;
  // Asked for after the read, so it has the edits made meanwhile.
  const open = [...openDocuments].flatMap((read) => read());
  try {
    await legoTexturePrune({
      keep: [...new Set([...texturesInUse([...saved, ...open]), ...keys])],
    });
  } catch {
    // Dead textures are a disk-space question.
  }
}
