import { t } from "@lingui/core/macro";
import type { HandmadeMapError } from "../handmade/errors";
import type { ResolvedManifest } from "../handmade/manifest";
import { findLocation } from "./locations";

/**
 * A problem as the editor's list words it. The reader tells someone with a map
 * folder to add a lane or a road in `map.json`, which is no help to an author
 * using the editor, who joins locations with the Link tool. Every other
 * problem keeps the reader's words.
 */
export function editorWording(
  error: HandmadeMapError,
  manifest: ResolvedManifest,
): HandmadeMapError {
  const space = manifest.kind === "space";
  if (error.code === "unreachable") {
    const name = error.name;
    return {
      ...error,
      message: space
        ? t`The star "${name}" cannot be reached from the rest of the map. Join it to another star with the Link tool.`
        : t`The location "${name}" cannot be reached from the rest of the map. Join it to another location with the Link tool.`,
    };
  }
  if (error.code === "warpath-route") {
    const start =
      findLocation(manifest, error.startId)?.item.name ?? error.startId;
    const goal =
      findLocation(manifest, error.goalId)?.item.name ?? error.goalId;
    return {
      ...error,
      message: t`A Warpath run cannot get from the start "${start}" to the goal "${goal}". Join them with the Link tool.`,
    };
  }
  return error;
}
