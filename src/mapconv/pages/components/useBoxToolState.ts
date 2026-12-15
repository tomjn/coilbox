/**
 * The Start boxes tool's state on the Compile page, and the gestures that change
 * the document (issue #6078): what is selected, the shape being drawn, and what
 * a click, a drop or a key does. Each change to the document goes through
 * `change`, so the rail's undo takes it back. A shape not yet closed is not in
 * the document.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { mcReadStartBoxes } from "../../bindings";
import {
  addBox,
  addStartPoint,
  type BoxEdit,
  type BoxSelection,
  deleteCorner,
  deleteStartPoint,
  fromMapBoxes,
  heldSelection,
  insertCorner,
  moveCorner,
  moveStartPoint,
} from "../../boxEdits";
import type { MapDoc, MapPoint, StartBox } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import type { BoxToolState } from "./boxToolContext";
import { type BoxHandle, useBoxEditing } from "./useBoxEditing";
import { useBoxLayer } from "./useBoxLayer";

const NO_BOXES: StartBox[] = [];
const NO_DRAFT: MapPoint[] = [];
const NO_OFFER = { boxes: NO_BOXES, error: null as string | null };

export function useBoxToolState({
  active,
  handle,
  groundAt,
  doc,
  change,
  rule,
  outDir,
  mapName,
  fillStartPositions,
}: {
  /** The Start boxes tool is on and the document has been read. */
  active: boolean;
  handle: MapScene3D | null;
  groundAt: ((pos: MapPoint) => number) | null;
  doc: MapDoc;
  change: (next: MapDoc) => void;
  rule: MirrorRule;
  /** Where the map compiles to, whose root may hold its own boxes. */
  outDir: string;
  mapName: string;
  fillStartPositions: (positions: (MapPoint | null)[]) => void;
}): BoxToolState & { reset: () => void } {
  const { worldWidth, worldHeight } = rule;
  const boxes = doc.startBoxes;
  const [picked, setSelected] = useState<BoxSelection>(null);
  const [drawing, setDrawingOn] = useState(false);
  const [draft, setDraft] = useState(NO_DRAFT);
  const [addingPoint, setAdding] = useState(false);
  const [refused, setRefused] = useState(false);
  const [offer, setOffer] = useState(NO_OFFER);

  const selected = useMemo(() => heldSelection(boxes, picked), [boxes, picked]);

  const stopAdding = useCallback(() => {
    setDrawingOn(false);
    setDraft(NO_DRAFT);
    setAdding(false);
    setRefused(false);
  }, []);
  const reset = useCallback(() => {
    stopAdding();
    setSelected(null);
  }, [stopAdding]);
  // A half drawn shape does not wait for the tool to be chosen again.
  useEffect(() => {
    if (!active) stopAdding();
  }, [active, stopAdding]);

  // The boxes the map's own file has, offered to a project with none.
  useEffect(() => {
    setOffer(NO_OFFER);
    if (!active || !outDir || worldWidth <= 0 || worldHeight <= 0) return;
    let live = true;
    mcReadStartBoxes({
      outDir,
      mapName,
      mapSizeX: worldWidth,
      mapSizeZ: worldHeight,
    })
      .then((r) => {
        if (live) {
          setOffer({ boxes: fromMapBoxes(r.boxes ?? []), error: null });
        }
      })
      .catch((e: unknown) => {
        if (live) setOffer({ boxes: NO_BOXES, error: errorText(e) });
      });
    return () => {
      live = false;
    };
  }, [active, outDir, mapName, worldWidth, worldHeight]);

  const layer = useBoxLayer({
    handle,
    worldWidth,
    worldHeight,
    groundAt,
    boxes: active ? boxes : NO_BOXES,
    selected,
    draft,
  });

  const edit = (next: BoxEdit) => {
    change({ ...doc, startBoxes: next.boxes });
    setSelected(next.selected);
  };
  const finish = (corners: MapPoint[]) => {
    edit(addBox(boxes, corners, rule));
    stopAdding();
  };
  const moved = (what: BoxHandle, to: MapPoint) =>
    what.kind === "corner"
      ? moveCorner(boxes, what, to, rule)
      : moveStartPoint(boxes, what, to, rule);

  useBoxEditing({
    handle,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    boxes,
    selected,
    drawing,
    draft,
    addingPoint,
    onSelect: (next) => {
      setSelected(next);
      setRefused(false);
      // A start point goes to the selected box, so with none there is nothing
      // left to add to.
      if (!next) setAdding(false);
    },
    onDraftCorner: (at) => setDraft((d) => [...d, at]),
    onDraftUndo: () => setDraft((d) => d.slice(0, -1)),
    onClose: () => finish(draft),
    onRectangle: finish,
    onInsert: (ref, at) => edit(insertCorner(boxes, ref, at, rule)),
    onMove: (what, to) => {
      // Null is a start point dropped outside its box, which stays put.
      const next = moved(what, to);
      if (next) edit(next);
    },
    onAddPoint: (at) => {
      if (!selected) return;
      const next = addStartPoint(boxes, selected.box, at, rule);
      setRefused(!next);
      if (next) edit(next);
    },
    onDelete: () => {
      if (selected?.kind === "corner") {
        edit(deleteCorner(boxes, selected, rule));
      } else if (selected?.kind === "point") {
        edit(deleteStartPoint(boxes, selected, rule));
      }
    },
    onPreview: (drag) => {
      if (!drag) layer.preview(null);
      else if ("rectangle" in drag) {
        const [a, b, c, d] = drag.rectangle;
        layer.preview(null, d ? [a, b, c, d, a] : NO_DRAFT);
      } else {
        layer.preview(moved(drag.handle, drag.to)?.boxes ?? null);
      }
    },
  });

  return {
    selected,
    select: (next) => {
      setSelected(next);
      setRefused(false);
    },
    drawing,
    draftCorners: draft.length,
    setDrawing: (on) => {
      stopAdding();
      setDrawingOn(on);
      if (on) setSelected(null);
    },
    addingPoint,
    setAddingPoint: (on) => {
      stopAdding();
      setAdding(on);
    },
    refused,
    offer: offer.boxes,
    offerError: offer.error,
    fillStartPositions,
    reset,
  };
}
