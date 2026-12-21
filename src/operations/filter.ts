import type { Operation } from "./operations";

/** What the filter chips narrow the shelf to. No filter shows everything. */
export type ModeFilter = "conquest" | "warpath" | "maps";

/**
 * The cards a filter keeps. Conquest keeps conquests, lost conquests and
 * hand-made maps that have one. Warpath keeps runs and hand-made maps a run can
 * cross. Your maps keeps the maps the player imported or drew.
 */
export function filterOperations(
  operations: readonly Operation[],
  mode: ModeFilter | undefined,
): Operation[] {
  if (!mode) return [...operations];
  return operations.filter((op) => {
    if (mode === "conquest") {
      return (
        op.kind === "conquest" ||
        op.kind === "lost" ||
        (op.kind === "map" && !!op.state)
      );
    }
    if (mode === "warpath") {
      return op.kind === "warpath" || (op.kind === "map" && op.map.warpath);
    }
    return op.kind === "map" && op.map.source === "imported";
  });
}
