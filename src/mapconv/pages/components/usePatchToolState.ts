/**
 * The Patches tool of the Compile page (issue #6655): adding a picture, the selection, what
 * a gesture or a field does to the document, and the texture that shows the patches on the
 * 3D view whichever tool is on.
 */

import { useLingui } from "@lingui/react/macro";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";

import { basename, errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { clampToMap } from "@/placement/pointer";
import { sceneToWorld } from "@/placement/scene";
import { mcAddPatch, mcCleanPatches } from "../../bindings";
import type { MapDoc, MapPatch, MapPoint } from "../../mapDoc";
import {
  addPatch,
  changedPatch,
  changePatch,
  deletePatch,
  type PatchChange,
  patchCorners,
  patchesOf,
  reorderPatch,
} from "../../patchEdits";
import { usePatchArt } from "../../usePatchArt";
import type { PatchToolState } from "./patchToolContext";
import { usePatchEditing } from "./usePatchEditing";
import { type GroundLines, useTileLayer } from "./useTileLayer";

const SELECTED = 0xffffff;
const FAULT = 0xf87171;

const NO_OUTLINES: never[] = [];

/** The four sides of a patch, for a line along the ground. */
function sidesOf(patch: MapPatch): GroundLines["lines"] {
  const corners = patchCorners(patch);
  return corners.map((from, n) => ({ from, to: corners[(n + 1) % 4] }));
}

export function usePatchToolState({
  active,
  ready,
  handle,
  worldWidth,
  worldHeight,
  groundAt,
  folder,
  revision,
  doc,
  change,
  whyNot,
  focusOn,
}: {
  /** The Patches tool is on and the document has been read. */
  active: boolean;
  /** The document has been read. */
  ready: boolean;
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The project's folder. */
  folder: string;
  /** Moves when the project's files may have changed. */
  revision: string;
  doc: MapDoc;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  whyNot: string | null;
  /** Turn the camera to a place, to show this many elmos round it. */
  focusOn: (at: MapPoint, radius: number) => void;
}) {
  const { t } = useLingui();
  const map = { width: worldWidth, height: worldHeight };
  const { patches } = doc;
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A selection or an error from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    setSelected(null);
    setError(null);
  }, [folder]);

  const { texture, faults, show } = usePatchArt({
    folder,
    patches,
    revision,
    worldWidth,
    worldHeight,
    drawn: () => handle?.render(),
  });

  // The pictures that nothing names, which undo needed until the project was closed. None is
  // added before that is over, or it could be deleted before the document names it.
  const cleaned = useRef<{ folder: string; done: Promise<unknown> } | null>(
    null,
  );
  useEffect(() => {
    if (!folder || !ready || cleaned.current?.folder === folder) return;
    // They stay until the next time where this fails.
    const done = Promise.resolve()
      .then(() => mcCleanPatches({ folder }))
      .catch(() => {});
    cleaned.current = { folder, done };
  }, [folder, ready]);

  const latest = useRef({ folder, doc, change, map });
  latest.current = { folder, doc, change, map };

  async function add() {
    setError(null);
    setAdding(true);
    try {
      const source = await open({
        title: t`Select a picture`,
        multiple: false,
        filters: [
          {
            name: t`Images`,
            extensions: ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"],
          },
        ],
      });
      if (typeof source !== "string") return;
      await cleaned.current?.done;
      const added = await mcAddPatch({ folder, source, ...map });
      const now = latest.current;
      // Another project was opened meanwhile.
      if (now.folder !== folder) return;
      const middle = { x: now.map.width / 2, z: now.map.height / 2 };
      // Where the camera looks, so that it is in view.
      const at = handle
        ? clampToMap(
            sceneToWorld(
              handle.controls.target,
              worldWidth,
              worldHeight,
              handle.scale,
            ),
            worldWidth,
            worldHeight,
          )
        : middle;
      const name = basename(source).replace(/\.[^.]+$/, "");
      const made = addPatch(now.doc, { ...added, name }, at, now.map);
      now.change(made.doc);
      setSelected(made.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  }

  const edit = (id: string, by: PatchChange) =>
    change(changePatch(doc, id, by, map));
  const one = patches?.find((patch) => patch.id === selected);
  const moved = (id: string, by: MapPoint) => {
    const patch = patchesOf(latest.current.doc).find((one) => one.id === id);
    return patch && { x: patch.x + by.x, z: patch.z + by.z };
  };
  const remove = () => {
    if (one) change(deletePatch(doc, one.id));
    setSelected(null);
  };

  usePatchEditing({
    handle,
    active,
    ...{ worldWidth, worldHeight, groundAt },
    patches: patches ?? NO_OUTLINES,
    selected: one ? one.id : null,
    onSelect: setSelected,
    onDrag: (id, by) => {
      setDragging(by !== null);
      const to = by && moved(id, by);
      show(
        to
          ? patchesOf(latest.current.doc).map((patch) =>
              patch.id === id ? changedPatch(patch, to, map) : patch,
            )
          : null,
      );
    },
    onMove: (id, by) => {
      const to = moved(id, by);
      if (to) edit(id, to);
    },
    onTurn: (by) => {
      if (one) edit(one.id, { angle: one.angle + by });
    },
    onDelete: remove,
  });

  // A line round the selected patch, and round each whose picture cannot be read. The
  // picture alone follows the pointer in a drag.
  const lines = useMemo<GroundLines[]>(() => {
    if (!active || dragging) return [];
    return [
      ...faults.map(({ patch }) => ({ color: FAULT, lines: sidesOf(patch) })),
      ...(one ? [{ color: SELECTED, lines: sidesOf(one) }] : []),
    ];
  }, [active, dragging, faults, one]);
  useTileLayer({
    handle,
    worldWidth,
    worldHeight,
    outlined: NO_OUTLINES,
    marks: lines,
    groundAt,
  });

  const tool: PatchToolState = {
    selected,
    pick: (id) => {
      const patch = patches?.find((patch) => patch.id === id);
      if (!patch) return;
      setSelected(id);
      focusOn(patch, Math.hypot(patch.sizeX, patch.sizeZ) / 2);
    },
    add: () => void add(),
    adding,
    error,
    whyNot,
    faults,
    edit: (by) => {
      if (one) edit(one.id, by);
    },
    reorder: (id, by) => change(reorderPatch(doc, id, by)),
    remove,
  };
  return { tool, texture, faults, select: setSelected };
}
