/**
 * The Ramp tool of the Compile page (issue #7356): what a gesture on the 3D view or a field
 * does to the ramps of the document.
 */

import { useMemo, useRef } from "react";

import {
  addLandform,
  changedRamp,
  editLandform,
  heldMove,
  type RampChange,
} from "../../landformEdits";
import type { Landform, MapDoc, MapPoint, Ramp } from "../../mapDoc";
import { heightOn } from "../../strokeHeights";
import type { RampToolState } from "./rampToolContext";
import {
  type PlacedLandformsOptions,
  usePlacedLandforms,
} from "./usePlacedLandforms";
import { type RampDrag, useRampEditing } from "./useRampEditing";

/** What a new ramp starts with, in elmos: about a large tank wide, with as much again to
 *  reach the ground at the sides and the ends. */
export const NEW_RAMP = { width: 128, side: 64, runIn: 64, runOut: 64 };

const rounded = (n: number) => Math.round(n * 100) / 100;

export function useRampToolState({
  whyNot,
  ...opts
}: PlacedLandformsOptions & { whyNot: string | null }): RampToolState {
  const placed = usePlacedLandforms(opts);
  const { all, one, latest, map } = placed;
  const { handle, active, worldWidth, worldHeight, heights } = opts;
  const ramps = useMemo(
    () => all.filter((one): one is Ramp => one.kind === "ramp"),
    [all],
  );
  /** The id of the ramp that is being drawn. */
  const drawing = useRef<string | null>(null);

  const editRamp =
    (by: (ramp: Ramp) => Landform) =>
    (landform: Landform): Landform =>
      landform.kind === "ramp" ? by(landform) : landform;

  /** The document that a drag leaves, and what it changed. */
  const after = (
    drag: RampDrag,
  ): { doc: MapDoc; id: string; near: MapPoint } => {
    const { doc, map } = latest.current;
    if ("make" in drag) {
      const { ground } = drag.make;
      const end = ({ x, z }: MapPoint) => {
        // The height is of the very place that is kept.
        const at = { x: Math.round(x), z: Math.round(z) };
        return { ...at, height: rounded(heightOn(ground.words, ground, at)) };
      };
      drawing.current ??= crypto.randomUUID();
      const id = drawing.current;
      const [from, to] = [end(drag.make.from), end(drag.make.to)];
      const ramp: Ramp = { id, kind: "ramp", from, to, ...NEW_RAMP };
      return { doc: addLandform(doc, ramp, map), id, near: to };
    }
    const { id, part } = drag;
    const by = { x: Math.round(drag.by.x), z: Math.round(drag.by.z) };
    const next = editLandform(
      doc,
      id,
      map,
      editRamp((ramp) => {
        if (part === "middle") return heldMove(ramp, by, map);
        const { x, z, ...end } = ramp[part];
        return changedRamp(
          ramp,
          { [part]: { ...end, x: x + by.x, z: z + by.z } },
          map,
        );
      }),
    );
    const own = next.landforms?.find((one) => one.id === id);
    const end = own?.kind === "ramp" && own[part === "to" ? "to" : "from"];
    return { doc: next, id, near: end || { x: 0, z: 0 } };
  };

  useRampEditing({
    handle,
    active: active && whyNot === null,
    ...{ worldWidth, worldHeight, heights, ramps },
    selected: one ? one.id : null,
    onSelect: placed.select,
    onDrag: (drag) => placed.preview(drag && after(drag)),
    onDrop: (drag) => {
      const { doc, id } = after(drag);
      drawing.current = null;
      opts.change(doc);
      placed.select(id);
    },
    onMove: (by) => {
      if (one) placed.move(one.id, by);
    },
    onDelete: placed.remove,
    onEscape: () => {
      placed.select(null);
      return one !== undefined;
    },
  });

  const ends = one?.kind === "ramp" ? [one.from.height, one.to.height] : [];
  const past = (): RampToolState["past"] => {
    if (!heights || ends.length === 0) return null;
    // More than the rounding of an end.
    if (Math.max(...ends) > heights.maxHeight + 0.01) return "max";
    return Math.min(...ends) < heights.minHeight - 0.01 ? "min" : null;
  };
  return {
    selected: one ? one.id : null,
    drop: () => placed.select(null),
    pick: placed.pick,
    ...{ whyNot, past: past() },
    edit: (by: RampChange) => {
      if (one)
        placed.edit(
          one.id,
          editRamp((ramp) => changedRamp(ramp, by, map)),
        );
    },
    canReorder: placed.canReorder,
    reorder: placed.reorder,
    remove: placed.remove,
  };
}
