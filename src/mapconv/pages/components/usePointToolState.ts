/**
 * The Points tool's state on the Compile page, its markers on the 3D view and
 * the gestures that change the document (issue #7240). Each change goes through
 * `change`, so the rail's undo takes it back.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { mcReadOverlays, type OverlayFile } from "../../bindings";
import type { MapDoc, MapPoint, PointOverlay } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import {
  deletePoint,
  movePoint,
  type PointEdit,
  placePoint,
} from "../../overlayEdits";
import { copiesAt } from "../../placedEdits";
import { pickKind } from "../../pointKinds";
import type { PointToolState } from "./pointToolContext";
import { usePointEditing } from "./usePointEditing";
import { usePointLayer } from "./usePointLayer";

const NO_OVERLAYS: PointOverlay[] = [];
const NO_POINTS: PointOverlay["points"] = [];
const NO_COPIES: number[] = [];
const NO_FILES: OverlayFile[] = [];

interface FolderRead {
  /** The folder this is the answer for. */
  dir: string;
  files: OverlayFile[] | null;
  error: string | null;
}
const UNREAD: FolderRead = { dir: "", files: null, error: null };

export function usePointToolState({
  active,
  ready,
  shown,
  handle,
  groundAt,
  doc,
  change,
  rule,
  outDir,
  filesVersion,
  focusOn,
  onNeedKey,
}: {
  /** The Points tool is on and the document has been read. */
  active: boolean;
  /** The document has been read. */
  ready: boolean;
  /** The Points layer is on. */
  shown: boolean;
  handle: MapScene3D | null;
  groundAt: ((pos: MapPoint) => number) | null;
  doc: MapDoc;
  change: (next: MapDoc) => void;
  rule: MirrorRule;
  /** Where the map compiles to, whose `mapconfig` may hold overlay files. */
  outDir: string;
  filesVersion: number;
  /** Turn the camera to a point. */
  focusOn: (point: MapPoint) => void;
  /** A click that needs an overlay first, so the panel has to be seen. */
  onNeedKey: () => void;
}): PointToolState & {
  reset: () => void;
  /** Take these as the files in `dir`, which were just read. */
  setFiles: (dir: string, files: OverlayFile[]) => void;
} {
  const { worldWidth, worldHeight } = rule;
  const overlays = doc.overlays ?? NO_OVERLAYS;
  const [pickedOverlay, setPickedOverlay] = useState(0);
  // With its overlay's key, because an undo can put another overlay at its index.
  const [picked, setPicked] = useState<{
    overlay: number;
    key: string;
    point: number;
  } | null>(null);
  const [adding, setAddingOn] = useState(false);
  const [askedForKey, setAskedForKey] = useState(0);
  // One for each overlay, so that a barrel count does not follow to the next.
  const [nextValues, setNextValues] = useState<Record<string, number>>({});
  const [read, setRead] = useState(UNREAD);

  // Some overlay is selected when there are any, also after an undo.
  const overlay = overlays.length
    ? Math.min(pickedOverlay, overlays.length - 1)
    : null;
  const current = overlay === null ? undefined : overlays[overlay];
  const points = current?.points ?? NO_POINTS;
  const point =
    picked &&
    picked.overlay === overlay &&
    picked.key === current?.key &&
    picked.point < points.length
      ? picked.point
      : null;

  // Read by what runs right after `selectOverlay`, before the next render.
  const at = useRef(overlay);
  at.current = overlay;

  const selectOverlay = useCallback((index: number) => {
    at.current = index;
    setPickedOverlay(index);
    setPicked(null);
    setAddingOn(false);
  }, []);
  const selectPoint = (index: number | null) => {
    const to = at.current;
    const key = to === null ? undefined : overlays[to]?.key;
    setPicked(
      index === null || to === null || key === undefined
        ? null
        : { overlay: to, key, point: index },
    );
  };
  const pickPoint = (index: number) => {
    selectPoint(index);
    const to = overlays[at.current ?? -1]?.points[index];
    if (to) focusOn(to);
  };
  const setAdding = (on: boolean) => {
    setAddingOn(on);
    if (on) setAskedForKey((n) => n + 1);
  };
  const reset = useCallback(() => {
    selectOverlay(0);
    setNextValues({});
  }, [selectOverlay]);
  const carryOver = (from: string | undefined, to: string) => {
    setPicked((now) => (now && now.key === from ? { ...now, key: to } : now));
    setNextValues(({ [to]: _, ...rest }) => {
      if (from === undefined || rest[from] === undefined) return rest;
      const { [from]: value, ...others } = rest;
      return { ...others, [to]: value };
    });
  };
  // A half typed key does not wait for the tool to be chosen again.
  useEffect(() => {
    if (!active) setAddingOn(false);
  }, [active]);

  // Read with the tool off too, for the problems list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: active and filesVersion are triggers to read again
  useEffect(() => {
    if (!ready || !outDir) return;
    let live = true;
    Promise.resolve()
      .then(() => mcReadOverlays({ outDir }))
      .then((r) => {
        if (live) setRead({ dir: outDir, files: r.files, error: null });
      })
      .catch((e: unknown) => {
        if (live) setRead({ dir: outDir, files: null, error: errorText(e) });
      });
    return () => {
      live = false;
    };
  }, [active, ready, outDir, filesVersion]);

  const setFiles = useCallback((dir: string, files: OverlayFile[]) => {
    setRead((now) => (now.dir === dir ? { dir, files, error: null } : now));
  }, []);

  // With no folder yet there is nothing that a write could replace. The answer
  // for the same folder stands while it is read again.
  const answer = read.dir === outDir ? read : UNREAD;
  const files = outDir ? answer.files : NO_FILES;
  const copies = useMemo(
    () =>
      point === null
        ? NO_COPIES
        : copiesAt(points, point, points[point], rule).filter(
            (i) => i !== null,
          ),
    [points, point, rule],
  );
  const layer = usePointLayer({
    // Built only while there is something to draw on the view or to pick up.
    handle: shown || active ? handle : null,
    worldWidth,
    worldHeight,
    groundAt,
    overlays,
    active: active ? overlay : null,
    selected: active ? point : null,
    copies: active ? copies : NO_COPIES,
  });

  const nextValue = current ? nextValues[current.key] : undefined;
  const edit = (next: PointEdit) => {
    change(next.doc);
    selectPoint(next.selected);
  };

  usePointEditing({
    handle,
    layer,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    points,
    selected: point,
    canPlace: overlay !== null,
    onSelect: selectPoint,
    onPlace: (to) => {
      if (overlay !== null)
        edit(
          placePoint(
            doc,
            overlay,
            to,
            {
              rot: 0,
              value: nextValue,
              kind: pickKind(overlays[overlay].kinds, nextValue),
            },
            rule,
          ),
        );
    },
    onMove: (index, to) => {
      if (overlay !== null) edit(movePoint(doc, overlay, index, to, rule));
    },
    onDelete: (index) => {
      if (overlay !== null) edit(deletePoint(doc, overlay, index, rule));
    },
    onRefused: () => {
      setAdding(true);
      onNeedKey();
    },
    onEscape: () => {
      if (adding) {
        setAddingOn(false);
        return true;
      }
      if (point === null) return false;
      setPicked(null);
      return true;
    },
  });

  return {
    overlay,
    selectOverlay,
    point,
    selectPoint,
    pickPoint,
    adding,
    setAdding,
    askedForKey,
    nextValue,
    carryOver,
    setNextValue: (value) => {
      if (!current) return;
      setNextValues(({ [current.key]: _, ...rest }) =>
        value === undefined ? rest : { ...rest, [current.key]: value },
      );
    },
    files,
    filesError: answer.error,
    reset,
    setFiles,
  };
}
