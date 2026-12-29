/**
 * The Path tool of the Compile page (issue #7357): what a gesture on the 3D view or a field
 * does to the paths of the document.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import {
  addLandform,
  changedPath,
  changedPoint,
  deleteLandform,
  deletePoint,
  editLandform,
  heldMove,
  landformsOf,
  withPointOn,
} from "../../landformEdits";
import { heightUnder } from "../../landforms";
import type {
  Landform,
  LandformPoint,
  MapDoc,
  MapPoint,
  Path,
} from "../../mapDoc";
import type { Heights } from "../../playability";
import type { PathToolState } from "./pathToolContext";
import { type PathDrag, usePathEditing } from "./usePathEditing";
import {
  type PlacedLandformsOptions,
  usePlacedLandforms,
} from "./usePlacedLandforms";

/** What a new path starts with. Its amount is 0, so that the line can be drawn before it
 *  changes the ground. It is as wide as a new ramp. */
export const NEW_PATH = {
  ...{ curved: true, mode: "change", amount: 0, height: 0 },
  ...{ width: 160, side: 64 },
} as const satisfies Partial<Path>;
const NEW_ROUGH = { strength: 0, size: 160 };
/** How many rough edges there are to get one of. */
const SEEDS = 65536;

const rounded = (n: number) => Math.round(n * 100) / 100;

const newPath = (points: Path["points"]): Path => ({
  ...{ id: crypto.randomUUID(), kind: "path", ...NEW_PATH, points },
  rough: { ...NEW_ROUGH, seed: Math.floor(Math.random() * SEEDS) },
});

export function usePathToolState({
  whyNot,
  bare,
  ...opts
}: PlacedLandformsOptions & {
  whyNot: string | null;
  /** The ground without any ramps and paths. */
  bare: Heights | null;
}): PathToolState {
  const { handle, active, worldWidth, worldHeight, heights, folder } = opts;
  const [point, setPoint] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  /** A path of one point, which is not in the document yet. */
  const [draft, setDraft] = useState<Path | null>(null);
  const placed = usePlacedLandforms(opts, { draft, chosen: point });
  const { all, one, latest, map } = placed;
  const path = one?.kind === "path" ? one : null;
  const chosen = point !== null && path?.points[point] ? point : null;
  const paths = useMemo(
    () => all.filter((one): one is Path => one.kind === "path"),
    [all],
  );

  const select = (id: string | null, point: number | null = null) => {
    placed.select(id);
    setPoint(point);
    setAdding(false);
    setDraft(null);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder and the tool are the triggers
  useEffect(() => {
    setPoint(null);
    setAdding(false);
    setDraft(null);
  }, [folder, active]);
  // Undo can take away the path that is being drawn.
  const isLost = adding && !path && !draft;
  useEffect(() => {
    if (isLost) setAdding(false);
  }, [isLost]);

  // What hangs on the pointer goes with the adding, whatever stops that.
  const preview = useRef(placed.preview);
  preview.current = placed.preview;
  useEffect(() => {
    if (adding) return () => preview.current(null);
  }, [adding]);

  /** The ground at a place without this path and its copies, which is where a point starts. */
  const groundAt = (at: MapPoint, own: Path | null): number => {
    if (!bare) return 0;
    const others = landformsOf(latest.current.doc).filter(
      ({ id, group }) =>
        id !== own?.id && (group === undefined || group !== own?.group),
    );
    return rounded(heightUnder(bare, others, at));
  };
  /** The path with those of its points on the ground that were moved. The heights of a path
   *  that follows them are the author's. */
  const onGround = (path: Path, was: Path): Path =>
    path.mode === "follow"
      ? path
      : {
          ...path,
          points: path.points.map((at, n) =>
            at.x === was.points[n].x && at.z === was.points[n].z
              ? at
              : { ...at, height: groundAt(at, was) },
          ),
        };
  const editPath =
    (by: (path: Path) => Landform) =>
    (landform: Landform): Landform =>
      landform.kind === "path" ? by(landform) : landform;
  const moved = (path: Path, n: number | null, by: MapPoint): Landform => {
    if (n === null) {
      const all = heldMove(path, by, map);
      return all.kind === "path" ? onGround(all, path) : all;
    }
    const { x, z } = path.points[n];
    const to = { x: x + by.x, z: z + by.z };
    return onGround(changedPoint(path, n, to, map), path);
  };

  /** What a click at a place leaves while points are added: the document with the path, or
   *  the path alone while it has one point. Null where the last point is already. */
  const added = (
    at: MapPoint,
  ): { doc: MapDoc; id: string; near: MapPoint } | { draft: Path } | null => {
    const { doc, map } = latest.current;
    const own = path ?? draft;
    const place = { x: Math.round(at.x), z: Math.round(at.z) };
    const next: LandformPoint = { ...place, height: groundAt(place, own) };
    if (!own) return { draft: newPath([next]) };
    const last = own.points.at(-1);
    if (last?.x === place.x && last.z === place.z) return null;
    const points = [...own.points, next];
    const { id } = own;
    if (!path)
      return { doc: addLandform(doc, { ...own, points }, map), id, near: next };
    const by = editPath((path) => ({ ...path, points }));
    return { doc: editLandform(doc, id, map, by), id, near: next };
  };

  /** The document that a drag leaves, and what it changed. */
  const after = ({ id, point, by }: PathDrag) => {
    const { doc, map } = latest.current;
    const whole = { x: Math.round(by.x), z: Math.round(by.z) };
    const next = editLandform(
      ...[doc, id, map],
      editPath((path) => moved(path, point, whole)),
    );
    const own = landformsOf(next).find((one) => one.id === id);
    const points = own?.kind === "path" ? own.points : [];
    return { doc: next, id, near: points[point ?? 0] ?? { x: 0, z: 0 } };
  };

  const remove = () => {
    if (!path || chosen === null) {
      placed.remove();
      setAdding(false);
    } else opts.change(deletePoint(latest.current.doc, path.id, chosen, map));
    setPoint(null);
  };

  usePathEditing({
    handle,
    active: active && whyNot === null,
    ...{ worldWidth, worldHeight, heights, paths, adding },
    selected: one ? one.id : null,
    last: adding ? ((path ?? draft)?.points.at(-1) ?? null) : null,
    onSelect: select,
    onAdd: (at) => {
      const next = added(at);
      if (!next) return;
      if ("draft" in next) setDraft(next.draft);
      else {
        opts.change(next.doc);
        placed.select(next.id);
        setDraft(null);
      }
      setPoint(null);
      setAdding(true);
    },
    onHang: (at) => {
      const next = at && added(at);
      placed.preview(
        next && "doc" in next ? { ...next, marks: { hanging: true } } : null,
      );
    },
    onTakeBack: () => {
      if (!path) return select(null);
      const points = path.points.slice(0, -1);
      if (points.length > 1)
        return opts.change(
          deletePoint(latest.current.doc, path.id, points.length, map),
        );
      opts.change(deleteLandform(latest.current.doc, path.id, map));
      placed.select(null);
      const { group: _, ...rest } = path;
      setDraft({ ...(rest as Path), points });
    },
    onFinish: () => {
      if (path) setAdding(false);
    },
    onInsert: (at) => {
      const on = path && withPointOn(path, at);
      if (!on) return;
      const height = groundAt(on.path.points[on.n], path);
      const next =
        path.mode === "follow"
          ? on.path
          : changedPoint(on.path, on.n, { height }, map);
      placed.edit(path.id, () => next);
      setPoint(on.n);
    },
    onDrag: (drag) => placed.preview(drag && after(drag)),
    onDrop: (drag) => opts.change(after(drag).doc),
    onMove: (by) => {
      if (path)
        placed.edit(
          path.id,
          editPath((path) => moved(path, chosen, by)),
        );
      else if (one) placed.move(one.id, by);
    },
    onDelete: remove,
    onEscape: () => {
      if (!adding && !one) return false;
      if (adding && path) setAdding(false);
      else select(null);
      return true;
    },
  });

  /** The heights that the ground is brought to at the points. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` reads these
  const wanted = useMemo(() => {
    if (!path) return [];
    if (path.mode === "level") return [path.height];
    if (path.mode === "follow") return path.points.map(({ height }) => height);
    return path.mode === "none" || path.amount === 0
      ? []
      : path.points.map((at) => groundAt(at, path) + path.amount);
  }, [path, all, bare]);
  const past = (): PathToolState["past"] => {
    if (!heights || wanted.length === 0) return null;
    // More than the rounding of a point.
    if (Math.max(...wanted) > heights.maxHeight + 0.01) return "max";
    return Math.min(...wanted) < heights.minHeight - 0.01 ? "min" : null;
  };

  return {
    selected: one ? one.id : null,
    point: chosen,
    ...{ whyNot, past: past(), adding },
    drop: () => select(null),
    pick: (id) => {
      select(id);
      placed.pick(id);
    },
    setAdding: (on) => {
      setPoint(null);
      setAdding(on);
      if (!on) setDraft(null);
    },
    edit: (by) => {
      if (path)
        placed.edit(
          path.id,
          editPath((path) => changedPath(path, by)),
        );
    },
    editPoint: (by) => {
      if (path && chosen !== null)
        placed.edit(
          path.id,
          editPath((path) =>
            onGround(changedPoint(path, chosen, by, map), path),
          ),
        );
    },
    materials: placed.materials,
    canReorder: placed.canReorder,
    reorder: placed.reorder,
    remove,
  };
}
