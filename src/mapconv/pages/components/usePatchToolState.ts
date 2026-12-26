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
  changePatch,
  deletePatch,
  flattenPatch,
  largestSide,
  type PatchChange,
  patchCopies,
  patchCorners,
  patchesOf,
  reorderPatch,
  turnPatch,
} from "../../patchEdits";
import type { Heights } from "../../playability";
import type { Symmetry } from "../../symmetry";
import { usePatchArt } from "../../usePatchArt";
import { usePatchHeights } from "../../usePatchHeights";
import type { PatchToolState } from "./patchToolContext";
import { usePatchEditing } from "./usePatchEditing";
import { type GroundLines, useTileLayer } from "./useTileLayer";

const NO_OUTLINES: never[] = [];
const NO_PATCHES: MapPatch[] = [];

/** The four sides of a patch, for a line along the ground. */
function sidesOf(patch: MapPatch): GroundLines["lines"] {
  const corners = patchCorners(patch);
  return corners.map((from, n) => ({ from, to: corners[(n + 1) % 4] }));
}

/** From corner to corner of a patch, both ways. */
function crossOf(patch: MapPatch): GroundLines["lines"] {
  const [a, b, c, d] = patchCorners(patch);
  return [
    { from: a, to: c },
    { from: b, to: d },
  ];
}

export function usePatchToolState({
  active,
  ready,
  handle,
  worldWidth,
  worldHeight,
  symmetry,
  groundAt,
  folder,
  revision,
  doc,
  change,
  whyNot,
  noHeights,
  ground,
  range,
  focusOn,
}: {
  /** The Patches tool is on and the document has been read. */
  active: boolean;
  /** The document has been read. */
  ready: boolean;
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  /** What adding and changing a patch keep both sides alike by. */
  symmetry: Symmetry;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The project's folder. */
  folder: string;
  /** Moves when the project's files may have changed. */
  revision: string;
  doc: MapDoc;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  whyNot: string | null;
  /** Why no heightmap can be added. */
  noHeights: string | null;
  /** The heights without patches, or null while they are not known. */
  ground: Heights | null;
  /** The map's Min height and Max height, which a new heightmap starts with. */
  range: { minHeight: number; maxHeight: number };
  /** Turn the camera to a place, to show this many elmos round it. */
  focusOn: (at: MapPoint, radius: number) => void;
}) {
  const { t } = useLingui();
  const map = { width: worldWidth, height: worldHeight, symmetry };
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

  const art = usePatchArt({
    folder,
    patches,
    revision,
    worldWidth,
    worldHeight,
    drawn: () => handle?.render(),
  });
  const { show } = art;
  const relief = usePatchHeights({
    folder,
    revision,
    patches: patches ?? NO_PATCHES,
    pictures: art.pictures,
    ground,
  });
  const faults = useMemo(
    () => [...art.faults, ...relief.faults],
    [art.faults, relief.faults],
  );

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

  /** Asks for a picture, copies it into the project and gives it to `use`, with the page as
   *  it is by then. */
  async function choose(
    title: string,
    use: (
      added: { picture: string; width: number; height: number },
      source: string,
      now: (typeof latest)["current"],
    ) => void,
  ) {
    setError(null);
    setAdding(true);
    try {
      const source = await open({
        title,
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
      const added = await mcAddPatch({
        ...{ folder, source, width: worldWidth, height: worldHeight },
      });
      // Another project was opened meanwhile.
      if (latest.current.folder === folder) use(added, source, latest.current);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  }

  const add = () =>
    choose(t`Select a picture`, (added, source, now) => {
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
    });

  /** Gives a patch a heightmap, on the map's own range until the author types another. */
  const addHeights = (id: string) =>
    choose(t`Select a heightmap`, ({ picture: heights }, _, now) => {
      const patch = patchesOf(now.doc).find((one) => one.id === id);
      if (!patch) return;
      const { low = range.minHeight, high = range.maxHeight } = patch;
      now.change(changePatch(now.doc, id, { heights, low, high }, now.map));
    });

  const edit = (id: string, by: PatchChange) =>
    change(changePatch(doc, id, by, map));
  const one = patches?.find((patch) => patch.id === selected);
  const moved = (id: string, by: MapPoint) => {
    const patch = patchesOf(latest.current.doc).find((one) => one.id === id);
    return patch && { x: patch.x + by.x, z: patch.z + by.z };
  };
  const remove = () => {
    if (one) change(deletePatch(doc, one.id, map));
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
      const { doc } = latest.current;
      const next = to ? patchesOf(changePatch(doc, id, to, map)) : null;
      show(next);
      const raises = patchesOf(doc).some((one) => one.id === id && one.heights);
      relief.drag(raises ? next : null);
    },
    onMove: (id, by) => {
      const to = moved(id, by);
      if (to) edit(id, to);
    },
    onTurn: (by) => {
      if (one) edit(one.id, { angle: one.angle + by });
    },
    onDelete: remove,
    onEscape: () => {
      setSelected(null);
      return one !== undefined;
    },
  });

  // A line round the selected patch and each of its copies, and round each whose picture
  // cannot be read. The pictures alone follow the pointer in a drag.
  const lines = useMemo<GroundLines[]>(() => {
    if (!active || dragging) return [];
    const sides = { width: worldWidth, height: worldHeight, symmetry };
    const copies = one ? patchCopies(doc, one.id, sides) : [];
    return [
      {
        mark: "wrong",
        lines: faults.flatMap(({ patch }) => [
          ...sidesOf(patch),
          ...crossOf(patch),
        ]),
      },
      { mark: "copy", lines: copies.flatMap(sidesOf) },
      { mark: "selected", lines: one ? sidesOf(one) : [] },
    ];
  }, [active, dragging, faults, one, doc, worldWidth, worldHeight, symmetry]);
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
    drop: () => setSelected(null),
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
    noHeights,
    addHeights: () => {
      if (one) void addHeights(one.id);
    },
    removeHeights: () => {
      if (one) change(flattenPatch(doc, one.id, map));
    },
    faults,
    largest: largestSide(map),
    edit: (by) => {
      if (one) edit(one.id, by);
    },
    turn: (way) => {
      if (one) change(turnPatch(doc, one.id, way, map));
    },
    canReorder: (id, by) => reorderPatch(doc, id, by, map) !== doc,
    reorder: (id, by) => change(reorderPatch(doc, id, by, map)),
    remove,
  };
  const { heights, settled, live } = relief;
  return { tool, texture: art.texture, heights, settled, live, faults };
}
