/**
 * The Tiles tool's state on the Compile page, and what its gestures and its panel do to
 * the document (issue #6445). Each change goes through `change`, so it is one step for
 * the rail's undo.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { mcCopyTile, type TileInfo } from "../../bindings";
import type { MapDoc, MapPoint, PlacedTile } from "../../mapDoc";
import {
  clampTileMove,
  deleteTiles,
  fillMap,
  hasLevelEdges,
  moveTiles,
  placeTile,
  restackTiles,
  setTileHeight,
  snapTile,
  type TileWorld,
} from "../../tileEdits";
import { TILE_GRID } from "../../tileGround";
import { shareView, type TileView, tileView } from "../../tilePictures";
import { type ProjectTiles, tileKey } from "../../useProjectTiles";
import type { TileFault, useTileGround } from "../../useTileGround";
import type { ChosenTile, TileToolState } from "./tileToolContext";
import { useTileEditing } from "./useTileEditing";
import {
  type LooseTile,
  type OutlinedTile,
  useTileLayer,
} from "./useTileLayer";
import { useTileSets } from "./useTileSets";

const NO_TILES: PlacedTile[] = [];
const NONE: ReadonlySet<string> = new Set();

const onGrid = ({ x, z }: MapPoint): MapPoint => ({
  x: Math.round(x / TILE_GRID) * TILE_GRID,
  z: Math.round(z / TILE_GRID) * TILE_GRID,
});

const loose = (
  key: string,
  at: MapPoint,
  tile: TileInfo,
  view: TileView,
): LooseTile => ({ key, ...at, size: tile, height: tile.baseHeight, view });

export function useTileToolState({
  active,
  handle,
  worldWidth,
  worldHeight,
  groundAt,
  folder,
  doc,
  change,
  library,
  ground,
  whyNot,
}: {
  /** The Tiles tool is on and the document has been read. */
  active: boolean;
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The project's folder. */
  folder: string;
  doc: MapDoc;
  change: (next: MapDoc) => void;
  library: ProjectTiles;
  ground: Pick<ReturnType<typeof useTileGround>, "viewOf" | "step" | "faults">;
  /** Why no tile can be placed, or null. */
  whyNot: string | null;
}): TileToolState & { select: (ids: string[]) => void } {
  const { installed, maker } = useTileSets(active);
  const tiles = doc.tiles ?? NO_TILES;
  const [picked, select] = useState<string[]>([]);
  const [chosen, setChosen] = useState<ChosenTile | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A selection from before an undo can name tiles that are not there.
  const selected = useMemo(() => {
    const ids = new Set(picked);
    return tiles.filter((tile) => ids.has(tile.id));
  }, [tiles, picked]);
  const selectedIds = useMemo(
    () => (selected.length === 0 ? NONE : new Set(selected.map((s) => s.id))),
    [selected],
  );
  const world: TileWorld = {
    width: worldWidth,
    height: worldHeight,
    find: library.find,
  };

  // The document as the last change here left it, which a render may not show yet.
  const now = useRef(doc);
  now.current = doc;
  const latest = useRef({ change, world, folder, library });
  latest.current = { change, world, folder, library };
  const edit = (next: MapDoc) => {
    now.current = next;
    latest.current.change(next);
  };

  // The view of the chosen tile, at the size it has on this map.
  const { step, viewOf, faults } = ground;
  const [carried, setCarried] = useState<{
    of: ChosenTile;
    view: TileView;
  } | null>(null);
  useEffect(() => {
    if (!chosen) return;
    let live = true;
    const { own, set, tile } = chosen;
    tileView({ folder: own ? folder : undefined, set, tile }, step)
      .then((view) => {
        if (live) setCarried({ of: chosen, view });
      })
      .catch((e: unknown) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [chosen, folder, step]);
  const view = carried && carried.of === chosen ? carried.view : undefined;

  const outlined = useMemo<OutlinedTile[]>(() => {
    // The tiles that cannot be read are outlined under every tool.
    if (!active) return faultLines(faults, library, NONE);
    const bad = new Set(faults.map((fault) => fault.placed.id));
    return [
      ...selected.map((tile) => ({
        x: tile.x,
        z: tile.z,
        height: tile.height,
        size: library.sizeOf(tile),
        view: bad.has(tile.id) ? undefined : viewOf(tile),
      })),
      ...faultLines(faults, library, selectedIds),
    ];
  }, [active, faults, selected, selectedIds, library, viewOf]);
  const layer = useTileLayer({ handle, worldWidth, worldHeight, outlined });

  // The tiles drawn over the ground: those still being copied into the project, and the
  // one that follows the pointer or those being dragged.
  const waiting = useRef<LooseTile[]>([]);
  const moving = useRef<LooseTile[]>([]);
  const drawnBy = useRef(layer);
  drawnBy.current = layer;
  const draw = () =>
    drawnBy.current.loose([...waiting.current, ...moving.current]);
  const [busy, setBusy] = useState(false);

  const queue = useRef<Promise<void>>(Promise.resolve());
  // The project's copy of each installed tile placed since the sets were read, so that
  // only the first copy of a tile has to wait for the disk.
  const copies = useRef(new Map<string, { set: string; tile: string }>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: another folder, or sets read again, is the trigger
  useEffect(() => copies.current.clear(), [folder, installed.sets]);

  /** Runs `then` with the project's own copy of a chosen tile, made if it is missing.
   *  `wait` is drawn until then. */
  function withCopy(
    { own, set, tile }: ChosenTile,
    then: (own: { set: string; tile: TileInfo }) => void,
    wait?: LooseTile,
  ) {
    setError(null);
    if (own) return then({ set, tile });
    const key = tileKey(set, tile.id);
    const known = () => {
      const copy = copies.current.get(key);
      const found = copy && library.find(copy.set, copy.tile);
      return found && { set: copy.set, tile: found.tile };
    };
    const there = busy ? undefined : known();
    if (there) return then(there);
    if (wait) waiting.current = [...waiting.current, wait];
    setBusy(true);
    const run = async () => {
      try {
        let copy = known();
        if (!copy) {
          const made = await mcCopyTile({ set, tile: tile.id, folder });
          // The author has opened another project.
          if (latest.current.folder !== folder) return;
          latest.current.library.add(made);
          copies.current.set(key, { set: made.set, tile: made.tile.id });
          shareView({ set, tile }, { folder, ...made }, step);
          copy = made;
        }
        then(copy);
      } catch (e) {
        setError(errorText(e));
      } finally {
        if (wait) {
          waiting.current = waiting.current.filter((one) => one !== wait);
          draw();
        }
      }
    };
    // One after another, so that tiles land in the order they were placed.
    const mine = queue.current.then(run);
    queue.current = mine;
    void mine.then(() => {
      if (queue.current === mine) setBusy(false);
    });
  }

  function choose(next: ChosenTile | null) {
    setChosen(next);
    setError(null);
    moving.current = [];
    draw();
  }

  const place = (point: MapPoint) => {
    if (!chosen || !view || whyNot) return;
    const at = snapTile(point, chosen.tile, world);
    withCopy(
      chosen,
      (own) => {
        const { doc: next, id } = placeTile(
          now.current,
          { ...own, at },
          latest.current.world,
        );
        edit(next);
        select([id]);
      },
      loose(crypto.randomUUID(), at, chosen.tile, view),
    );
  };

  const held = (by: MapPoint, ids: ReadonlySet<string>) =>
    clampTileMove(tiles, ids, onGrid(by), library.sizeOf, world);

  useTileEditing({
    handle,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    tiles,
    sizeOf: library.sizeOf,
    selected: selectedIds,
    placing: chosen !== null && !whyNot,
    onSelect: select,
    onHover: (point) => {
      if (!point && moving.current.length === 0) return;
      const at = point && chosen && snapTile(point, chosen.tile, world);
      const [last] = moving.current;
      if (at && last?.view === view && last.x === at.x && last.z === at.z)
        return;
      moving.current =
        at && chosen && view ? [loose("pointer", at, chosen.tile, view)] : [];
      draw();
    },
    onPlace: place,
    onDrag: (by, ids) => {
      const to = by && held(by, ids);
      const lifted = to ? tiles.filter((tile) => ids.has(tile.id)) : [];
      moving.current = lifted.flatMap((tile) => {
        const view = viewOf(tile);
        if (!view || !to) return [];
        return {
          key: tile.id,
          x: tile.x + to.x,
          z: tile.z + to.z,
          height: tile.height,
          size: library.sizeOf(tile),
          view,
        };
      });
      layer.slide(to);
      draw();
    },
    onMove: (by, ids) =>
      edit(moveTiles(now.current, ids, held(by, ids), world)),
    onDelete: () => edit(deleteTiles(now.current, selectedIds, world)),
    onClear: () => choose(null),
  });

  return {
    folder,
    installed,
    maker,
    inProject: library.all,
    chosen,
    choose,
    whyNot,
    error,
    selected,
    select,
    faultOf: (tile) =>
      faults.find((fault) => fault.placed.id === tile.id)?.why ?? null,
    nameOf: ({ set, tile }) => library.find(set, tile)?.tile.name ?? tile,
    move: ({ x, z }) => {
      const [one] = selected;
      if (!one) return;
      const by = { x: (x ?? one.x) - one.x, z: (z ?? one.z) - one.z };
      edit(moveTiles(now.current, selectedIds, held(by, selectedIds), world));
    },
    setHeight: (height) => {
      const [one] = selected;
      if (one) edit(setTileHeight(now.current, one.id, height, world));
    },
    restack: (to) => edit(restackTiles(now.current, selectedIds, to, world)),
    remove: () => edit(deleteTiles(now.current, selectedIds, world)),
    canFill: view ? hasLevelEdges(view.relief) : null,
    fill: () => {
      if (chosen && !whyNot)
        withCopy(chosen, (own) =>
          edit(fillMap(now.current, own, latest.current.world)),
        );
    },
    busy,
  };
}

/** The outlines of the tiles that cannot be read, but for the selected ones, which have
 *  the selection's. */
function faultLines(
  faults: TileFault[],
  library: ProjectTiles,
  selected: ReadonlySet<string>,
): OutlinedTile[] {
  return faults
    .filter(({ placed }) => !selected.has(placed.id))
    .map(({ placed }) => ({
      x: placed.x,
      z: placed.z,
      height: placed.height,
      size: library.sizeOf(placed),
      fault: true,
    }));
}
