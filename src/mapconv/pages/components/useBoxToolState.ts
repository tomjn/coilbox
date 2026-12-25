/**
 * The Start boxes tool's state on the Compile page, and the gestures that change
 * the document (issue #6078): what is selected, the shape being drawn, and what
 * a click, a drop or a key does. Each change to the document goes through
 * `change`, so the rail's undo takes it back. A shape not yet closed is not in
 * the document.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { mcReadStartBoxes } from "../../bindings";
import {
  addBox,
  addStartPoint,
  type BoxEdit,
  type BoxSelection,
  deleteBox,
  deleteCorner,
  deleteStartPoint,
  fromMapBoxes,
  heldSelection,
  insertCorner,
  moveBox,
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

  // A box or start points are being added, or something is selected to be changed. While
  // points are added the selected box is the one they go to. `last` is the one that was
  // added last, which is selected after.
  const hold = useRef<{ last: BoxSelection; down: boolean }>({
    last: null,
    down: false,
  });

  const stopAdding = useCallback(() => {
    setDrawingOn(false);
    setDraft(NO_DRAFT);
    setAdding(false);
    setRefused(false);
  }, []);
  /** Selects this, which stops what is being added. */
  const select = useCallback(
    (next: BoxSelection) => {
      stopAdding();
      hold.current = { last: null, down: false };
      setSelected(next);
    },
    [stopAdding],
  );
  const reset = useCallback(() => select(null), [select]);
  /** Stops what is being added, with the last start point selected. */
  const putDown = () => {
    if (addingPoint && hold.current.last) setSelected(hold.current.last);
    stopAdding();
    hold.current = { last: null, down: true };
  };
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
    // Once it is changed, what is selected is there to be dropped.
    hold.current.down = false;
    setSelected(next.selected);
  };
  const finish = (corners: MapPoint[]) => {
    const made = addBox(boxes, corners, rule);
    change({ ...doc, startBoxes: made.boxes });
    select(made.selected);
  };
  const moved = (what: BoxHandle, to: MapPoint) =>
    what.kind === "corner"
      ? moveCorner(boxes, what, to, rule)
      : moveStartPoint(boxes, what, to, rule);

  const remove = () => {
    if (selected?.kind === "box") edit(deleteBox(boxes, selected.box, rule));
    else if (selected?.kind === "corner")
      edit(deleteCorner(boxes, selected, rule));
    else if (selected) edit(deleteStartPoint(boxes, selected, rule));
  };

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
    onSelect: select,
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
    onNudge: (by) => {
      if (selected?.kind === "box")
        edit(moveBox(boxes, selected.box, by, rule));
      else if (selected) {
        const { x, z } =
          selected.kind === "corner"
            ? boxes[selected.box].boxes[selected.shape][selected.corner]
            : boxes[selected.box].startPoints[selected.point];
        const next = moved(selected, { x: x + by.x, z: z + by.z });
        if (next) edit(next);
      }
    },
    onAddPoint: (at) => {
      if (!selected) return;
      const next = addStartPoint(boxes, selected.box, at, rule);
      setRefused(!next);
      if (!next) return;
      hold.current.last = next.selected;
      edit({ ...next, selected: { kind: "box", box: selected.box } });
    },
    onDelete: remove,
    onEscape: () => {
      if (drawing || addingPoint) {
        putDown();
        return true;
      }
      // The one selected since the last was put down took no press to get.
      if (!selected || hold.current.down) return false;
      select(null);
      return true;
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
    select,
    remove,
    drawing,
    draftCorners: draft.length,
    setDrawing: (on) => {
      if (!on) return putDown();
      select(null);
      setDrawingOn(true);
    },
    addingPoint,
    setAddingPoint: (on) => {
      if (!on || !selected) return putDown();
      select({ kind: "box", box: selected.box });
      setAdding(true);
    },
    refused,
    offer: offer.boxes,
    offerError: offer.error,
    fillStartPositions,
    reset,
  };
}
