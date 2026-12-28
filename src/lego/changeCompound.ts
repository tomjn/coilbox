import type { LegoProject } from "./model";
import { documentBeingSaved, saveCompound } from "./projects";

/**
 * Save a change to a listed compound part. While an earlier save of it is
 * running the list has the version before that save, so the change is made to
 * the one being saved instead, and both are kept (issue #7034).
 */
export function changeCompound(
  listed: LegoProject,
  change: (compound: LegoProject) => LegoProject,
): Promise<LegoProject> {
  return saveCompound(change(documentBeingSaved(listed.id) ?? listed));
}
