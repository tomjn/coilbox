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
import type { Symmetry } from "../../symmetry";
import { DEFAULT_BLEND } from "../../tileBlend";
import type { CutMap } from "../../tileCut";
import {
  clampTileMove,
  deleteTiles,
  draggedTiles,
  fillMap,
  hasLevelEdges,
  moveTiles,
  placeTile,
  raiseSome,
  restackTiles,
  setTileHeight,
  snapTile,
  type TileWorld,
  tileCopies,
  turnedTiles,
  turnTiles,
} from "../../tileEdits";
import { TILE_GRID } from "../../tileGround";
import { type LookSettings, lookSettings, type SetLooks } from "../../tileLook";
import {
  shareView,
  type TileView,
  tileView,
  turnedView,
} from "../../tilePictures";
import {
  combined,
  sides,
  type TileWay,
  UNTURNED,
  wayOf,
  wrongLight,
} from "../../tileTurn";
import { type ProjectTiles, tileKey } from "../../useProjectTiles";
import type { TileFault, useTileGround } from "../../useTileGround";
import type { ChosenTile, TileToolState } from "./tileToolContext";
import { useTileCut } from "./useTileCut";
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

export function useTileToolState({
  active,
  handle,
  worldWidth,
  worldHeight,
  symmetry,
  groundAt,
  folder,
  doc,
  change,
  library,
  ground,
  whyNot,
  match,
  unread,
  cutMap,
}: {
  /** The Tiles tool is on and the document has been read. */
  active: boolean;
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  /** What tiles are mirrored by: none with Mirror off. */
  symmetry: Symmetry;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The project's folder. */
  folder: string;
  doc: MapDoc;
  /** Answers the document as it was kept. */
  change: (next: MapDoc) => MapDoc;
  library: ProjectTiles;
  ground: Pick<ReturnType<typeof useTileGround>, "viewOf" | "step" | "faults">;
  /** Why no tile can be placed, or null. */
  whyNot: string | null;
  /** Give the map the settings that the tiles of a set need. */
  match: (set: string, settings: LookSettings) => void;
  /** Why the file under the map's settings has not been read, or null once it has. */
  unread: string | null;
  /** The map to cut a tile from, or null where it has no ground to cut. */
  cutMap: (() => CutMap) | null;
}): TileToolState & { looks: SetLooks; select: (ids: string[]) => void } {
  const tiles = doc.tiles ?? NO_TILES;
  // A project's copy can be from before its set said what it needs.
  const { find, setOf, version } = library;
  const lacking =
    library.ready &&
    tiles.some(({ set }) => setOf(set)?.settings === undefined);
  const { installed, maker } = useTileSets(active || lacking);
  const { sets } = installed;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version says what `setOf` answers has changed
  const looks = useMemo<SetLooks>(() => {
    const found = (id: string) => sets?.find((one) => one.id === id)?.set;
    return {
      settingsOf: (id) =>
        lookSettings(setOf(id)?.settings ?? found(id)?.settings),
      nameOf: (id) => setOf(id)?.name ?? found(id)?.name,
      seaOf: ({ set, tile }) => find(set, tile)?.tile.sea,
    };
  }, [sets, find, setOf, version]);
  const [picked, select] = useState<string[]>([]);
  const [chosen, setChosen] = useState<ChosenTile | null>(null);
  const [way, setWay] = useState(UNTURNED);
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
    sizeOf: library.sizeOf,
    symmetry,
  };

  // The document as the last change here left it, which a render may not show yet.
  const now = useRef(doc);
  now.current = doc;
  const latest = useRef({ change, world, folder, library });
  latest.current = { change, world, folder, library };
  // With no size, or the project's copies not read yet, every tile would seem to be off
  // the map, and its features and what Fill put down would be taken away.
  const locked = worldWidth <= 0 || worldHeight <= 0 || !library.ready;
  const edit = (change: (doc: MapDoc, world: TileWorld) => MapDoc) => {
    const { world, library } = latest.current;
    if (world.width <= 0 || world.height <= 0 || !library.ready) return;
    now.current = latest.current.change(change(now.current, world));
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
  const view =
    carried && carried.of === chosen
      ? turnedView(carried.view, way)
      : undefined;
  const size = chosen && sides(chosen.tile, way);

  const { cut, outline: cutLine } = useTileCut({
    handle,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    mapNow: whyNot || locked ? null : cutMap,
    refresh: installed.refresh,
  });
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
      ...cutLine,
    ];
  }, [active, faults, selected, selectedIds, library, viewOf, cutLine]);
  const layer = useTileLayer({ handle, worldWidth, worldHeight, outlined });

  // The tiles drawn over the ground: those still being copied into the project, and the
  // one that follows the pointer or those being dragged, each with its copies.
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
    wait: LooseTile[] = [],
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
    waiting.current = [...waiting.current, ...wait];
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
        if (wait.length > 0) {
          waiting.current = waiting.current.filter(
            (one) => !wait.includes(one),
          );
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
    if (next) cut.setOn(false);
    setChosen(next);
    setWay(UNTURNED);
    setError(null);
    moving.current = [];
    draw();
  }

  /** The chosen tile with its north west corner at `at`, and then its copies. */
  const chosenAt = (at: MapPoint, key: string): LooseTile[] => {
    if (!chosen || !carried || !size || !view) return [];
    const { tile } = chosen;
    const copies = tileCopies({ ...at, way }, size, world);
    return [{ ...at, way }, ...copies].map(({ x, z, way }, n) => ({
      key: `${key} ${n}`,
      x,
      z,
      size: sides(tile, way),
      height: tile.baseHeight,
      view: turnedView(carried.view, way),
    }));
  };

  // Where the pointer is on the map, for a tile that is turned under it.
  const pointer = useRef<MapPoint | null>(null);
  const carry = (point: MapPoint | null) => {
    pointer.current = point;
    if (!point && moving.current.length === 0) return;
    const at = point && size && snapTile(point, size, world);
    const [last] = moving.current;
    if (at && last?.view === view && last.x === at.x && last.z === at.z) return;
    moving.current = at ? chosenAt(at, "pointer") : [];
    draw();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a turn or another symmetry is the trigger to draw it again
  useEffect(() => {
    if (!chosen || !pointer.current) return;
    moving.current = [];
    carry(pointer.current);
  }, [way, symmetry]);
  const turnChosen = (by: TileWay) => setWay((way) => combined(way, by));
  const turn = (by: TileWay) =>
    edit((doc, world) => turnTiles(doc, selectedIds, by, world));

  const place = (point: MapPoint) => {
    if (!chosen || !size || !view || whyNot || locked) return;
    const at = snapTile(point, size, world);
    withCopy(
      chosen,
      (own) => {
        edit((doc, world) => {
          const placed = placeTile(doc, { ...own, at, way }, world);
          select([placed.id]);
          return placed.doc;
        });
      },
      chosenAt(at, crypto.randomUUID()),
    );
  };

  const held = (by: MapPoint, ids: ReadonlySet<string>) =>
    clampTileMove(tiles, ids, onGrid(by), library.sizeOf, world);

  const remove = () =>
    edit((doc, world) => deleteTiles(doc, selectedIds, world));

  useTileEditing({
    handle,
    active: active && !cut.on,
    worldWidth,
    worldHeight,
    groundAt,
    tiles,
    sizeOf: library.sizeOf,
    selected: selectedIds,
    placing: chosen !== null && !whyNot && !locked,
    onSelect: select,
    onHover: carry,
    onPlace: place,
    onDrag: (by, ids) => {
      const to = by && held(by, ids);
      const lifted = to ? draggedTiles(doc, ids, to, world) : [];
      moving.current = lifted.flatMap((tile) => {
        const { id, x, z, height } = tile;
        const view = viewOf(tile);
        const size = library.sizeOf(tile);
        return view ? { key: id, x, z, height, size, view } : [];
      });
      draw();
    },
    onMove: (by, ids) =>
      edit((doc, world) => moveTiles(doc, ids, held(by, ids), world)),
    onDelete: remove,
    onTurn: chosen ? turnChosen : turn,
    onClear: () => choose(null),
  });

  return {
    folder,
    installed,
    maker,
    cut: {
      ...cut,
      setOn: (on) => {
        // One press cannot both place a tile and choose a piece.
        if (on) choose(null);
        cut.setOn(on);
      },
    },
    inProject: library.all,
    chosen,
    choose,
    way,
    turnChosen,
    whyNot,
    locked,
    error,
    selected,
    select,
    faultOf: (tile) =>
      faults.find((fault) => fault.placed.id === tile.id)?.why ?? null,
    nameOf: ({ set, tile }) => library.nameOf(set, tile).tile,
    move: ({ x, z }) => {
      const [one] = selected;
      if (!one) return;
      const by = { x: (x ?? one.x) - one.x, z: (z ?? one.z) - one.z };
      const to = held(by, selectedIds);
      edit((doc, world) => moveTiles(doc, selectedIds, to, world));
    },
    setHeight: (height) => {
      const [one] = selected;
      if (one) edit((doc, world) => setTileHeight(doc, one.id, height, world));
    },
    raise: (by) => edit((doc, world) => raiseSome(doc, selectedIds, by, world)),
    turn,
    noTurn: (by) => {
      if (selected.some((tile) => library.sizeOf(tile).guessed)) return "size";
      return turnedTiles(selected, selectedIds, by, world) ? null : "room";
    },
    wrongLight: (tile) =>
      wrongLight(find(tile.set, tile.tile)?.tile, wayOf(tile)),
    restack: (to) =>
      edit((doc, world) => restackTiles(doc, selectedIds, to, world)),
    remove,
    canFill: view ? hasLevelEdges(view.relief) : null,
    fill: () => {
      if (chosen && !whyNot && !locked)
        withCopy(chosen, (own) =>
          edit((doc, world) => fillMap(doc, { ...own, way }, world)),
        );
    },
    busy,
    looks,
    blend: doc.tileBlend ?? DEFAULT_BLEND,
    setBlend: (tileBlend) => {
      if (!locked) change({ ...doc, tileBlend });
    },
    unread,
    canMatch: (set) => looks.settingsOf(set) !== null,
    match: (set) => {
      const settings = looks.settingsOf(set);
      if (settings && !locked && !unread) match(set, settings);
    },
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
