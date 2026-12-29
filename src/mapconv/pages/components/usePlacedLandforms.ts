/**
 * The ramps and paths of the Compile page (issues #7356 and #7357), for the tools that change
 * them: the selection, what a change does to the document, and what the 3D view shows of a
 * drag. The page itself does not hear of a drag until it is over.
 */

import { useEffect, useRef, useState } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import {
  deleteLandform,
  editLandform,
  heldMove,
  landformFollowers,
  landformsOf,
  makeLandformOf,
  middleOf,
  reorderLandform,
} from "../../landformEdits";
import { landformMaterials, onlyMaterials } from "../../landformPaint";
import type { LiveHeights } from "../../liveHeights";
import type { Landform, MapDoc, MapPoint, Path } from "../../mapDoc";
import type { MapSides } from "../../patchEdits";
import type { Heights } from "../../playability";
import { heightOn } from "../../strokeHeights";
import type { MaterialsState } from "../../useMaterials";
import type { LandformMaterialsState } from "./LandformMaterials";
import {
  createLandformLayer,
  type LandformLayer,
  type PathMarks,
} from "./landformLayer";

export interface PlacedLandformsOptions {
  handle: MapScene3D | null;
  /** A tool for them is on and the document has been read. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  /** What adding and changing one keep both sides alike by. */
  symmetry: NonNullable<MapSides["symmetry"]>;
  /** The project's folder. */
  folder: string;
  doc: MapDoc;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  /** The ground as it is now, and that of a drag. */
  heights: Heights | null;
  live: LiveHeights;
  /** The document and the ground of the preview of Make symmetric, which the view shows in
   *  place of these, or null without one. */
  shown: { doc: MapDoc; heights: Heights | null } | null;
  /** Has the 3D view show these in place of the document's, or those again with null. */
  dragLandforms: (landforms: readonly Landform[] | null) => void;
  materials: Pick<
    MaterialsState,
    "use" | "pictures" | "busy" | "whyNot" | "error"
  >;
  /** The materials that the ground is painted with, by their planes. */
  order: readonly string[];
  /** Turn the camera to a place, to show this many elmos round it. */
  focusOn: (at: MapPoint, radius: number) => void;
}

/** What the tool for paths shows beyond the selected one. */
export interface PathView {
  /** A path that is not in the document yet. */
  draft: Path | null;
  /** The number of the chosen point. */
  chosen: number | null;
}

export function usePlacedLandforms(
  opts: PlacedLandformsOptions,
  { draft, chosen }: PathView = { draft: null, chosen: null },
) {
  const { handle, active, worldWidth, worldHeight, symmetry } = opts;
  const { folder, doc, change, heights, shown } = opts;
  const map: MapSides = { width: worldWidth, height: worldHeight, symmetry };
  const [selected, setSelected] = useState<string | null>(null);
  // A selection from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => setSelected(null), [folder]);
  const all = landformsOf(doc);
  const one = all.find(({ id }) => id === selected);
  const now = { ...opts, map, selected, draft, chosen };
  const latest = useRef(now);
  latest.current = now;

  const layer = useRef<LandformLayer | null>(null);
  /** Draws the lines of `id` as `doc` has it, on the ground that the view shows. */
  const draw = (doc: MapDoc, id: string | null, marks?: PathMarks) => {
    const { active, heights, live, map, draft, chosen, shown } = latest.current;
    const ground = live.get() ?? shown?.heights ?? heights;
    const own =
      active && (landformsOf(doc).find((one) => one.id === id) ?? draft);
    layer.current?.draw(
      own || null,
      own ? landformFollowers(doc, own.id, map) : [],
      (at) => (ground ? heightOn(ground.words, ground, at) : 0),
      { chosen, ...marks },
    );
  };
  useEffect(() => {
    if (!handle || worldWidth <= 0 || worldHeight <= 0) return;
    const made = createLandformLayer(handle, worldWidth, worldHeight);
    layer.current = made;
    return () => {
      layer.current = null;
      made.dispose();
    };
  }, [handle, worldWidth, worldHeight]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what `draw` reads are the triggers
  useEffect(() => {
    draw(shown?.doc ?? doc, selected);
  }, [
    handle,
    worldWidth,
    worldHeight,
    active,
    doc,
    selected,
    heights,
    shown?.doc,
    shown?.heights,
    symmetry,
    draft,
    chosen,
  ]);

  const { pictures, busy, whyNot, error, use } = opts.materials;
  const materials: LandformMaterialsState = {
    ...{ pictures, error, off: busy || whyNot !== null },
    only: (part) => {
      if (!one) return null;
      // What the choice takes away makes room for another.
      const isOwn = ({ id, group }: Landform) =>
        id === one.id || (group !== undefined && group === one.group);
      const rest = all.map((other) =>
        isOwn(other) ? { ...other, [part]: undefined } : other,
      );
      return onlyMaterials(opts.order, landformMaterials(rest));
    },
    set: (part, id) => {
      if (!one) return;
      if (id === null)
        change(makeLandformOf(latest.current.doc, one.id, map, part, null));
      else
        use(id, (doc, material) =>
          makeLandformOf(doc, one.id, latest.current.map, part, material),
        );
    },
  };

  return {
    ...{ all, one, map, latest, materials },
    select: setSelected,
    /** Selects one and turns the camera to it. */
    pick: (id: string) => {
      const own = all.find((one) => one.id === id);
      if (!own) return;
      setSelected(id);
      const { x, z } = middleOf(own);
      const ends = own.kind === "ramp" ? [own.from, own.to] : own.points;
      const away = ends.map((at) => Math.hypot(at.x - x, at.z - z));
      opts.focusOn({ x, z }, Math.max(...away, 0) + own.width);
    },
    /** Shows a document that a drag would leave, with the fine grid round `near`, or the
     *  page's own again with null. */
    preview: (
      next: {
        doc: MapDoc;
        id: string;
        near: MapPoint;
        marks?: PathMarks;
      } | null,
    ) => {
      const { doc, shown, selected, dragLandforms } = latest.current;
      dragLandforms(next && landformsOf(next.doc));
      handle?.heights?.near(next?.near ?? null);
      draw(next?.doc ?? shown?.doc ?? doc, next?.id ?? selected, next?.marks);
    },
    edit: (id: string, by: (landform: Landform) => Landform) =>
      change(editLandform(latest.current.doc, id, map, by)),
    move: (id: string, by: MapPoint) =>
      change(
        editLandform(latest.current.doc, id, map, (own) =>
          heldMove(own, by, map),
        ),
      ),
    canReorder: (id: string, by: 1 | -1) =>
      reorderLandform(doc, id, by) !== doc,
    reorder: (id: string, by: 1 | -1) => change(reorderLandform(doc, id, by)),
    remove: () => {
      if (one) change(deleteLandform(doc, one.id, map));
      setSelected(null);
    },
  };
}
