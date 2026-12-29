/**
 * The Tiles tool's state on the Compile page, and what its gestures and its panel do to
 * the document (issue #6445). Each change goes through `change`, so it is one step for
 * the rail's undo.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { mcCopyTile, type TileEdges, type TileInfo } from "../../bindings";
import { fillMap } from "../../fillMap";
import type { MapDoc, MapPoint, PlacedTile } from "../../mapDoc";
import {
  copiesTiles,
  copyFolds,
  isLeftOut,
  type Symmetry,
} from "../../symmetry";
import { DEFAULT_BLEND } from "../../tileBlend";
import type { CutMap } from "../../tileCut";
import {
  clampTileMove,
  copiesOfAll,
  copiesWith,
  deleteTiles,
  draggedTiles,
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
import { fillNeedsEdges, groupOf } from "../../tileFill";
import {
  bestSpot,
  type FitTile,
  type Ground,
  heightToMatch,
  type Join,
  meetingHeight,
  type Opening,
  poorJoins,
  sidesOf,
} from "../../tileFit";
import { squareOwners, TILE_GRID } from "../../tileGround";
import { squaresAlong } from "../../tileHeights";
import { type LookSettings, lookSettings, type SetLooks } from "../../tileLook";
import {
  readTileEdges,
  shareView,
  type TileSource,
  type TileView,
  tileEdges,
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
import type { useTileGround } from "../../useTileGround";
import type { ChosenTile, TileToolState } from "./tileToolContext";
import { useTileCut } from "./useTileCut";
import { useTileEdges } from "./useTileEdges";
import { useTileEditing } from "./useTileEditing";
import {
  type GroundLines,
  type LooseTile,
  type OutlinedTile,
  useTileLayer,
} from "./useTileLayer";
import { useTileSets } from "./useTileSets";

const NO_TILES: PlacedTile[] = [];
const NONE: ReadonlySet<string> = new Set();
const NO_SOURCES: TileSource[] = [];
const NO_JOINS: Join[] = [];

/** One spell of a tile in hand. */
interface Hold {
  /** The tile it placed last, by its id. */
  last: string | null;
  /** The author put it down, and has not selected or picked anything since. */
  down: boolean;
}

/** Where a tile stands, by its north west corner. */
type Stand = MapPoint & { height: number };

const onGrid = ({ x, z }: MapPoint): MapPoint => ({
  x: Math.round(x / TILE_GRID) * TILE_GRID,
  z: Math.round(z / TILE_GRID) * TILE_GRID,
});

/** Every tile that is placed once, as `tileKey` writes it. */
const namesOf = (tiles: readonly PlacedTile[]): string[] =>
  [...new Set(tiles.map(({ set, tile }) => tileKey(set, tile)))].sort();

/** The project's copies of the tiles in `names`, without those that cannot be read. */
const copiesIn = (
  folder: string,
  names: readonly string[],
  find: TileWorld["find"],
): TileSource[] =>
  names.flatMap((key) => {
    const [set, id] = key.split("/");
    const own = find(set, id);
    return own ? [{ folder, set, tile: own.tile }] : [];
  });

/** The tiles on a map as their joins are judged. */
function groundOf(
  tiles: readonly PlacedTile[],
  edgesOf: (set: string, tile: string) => TileEdges | undefined,
  { width, height, find, sizeOf }: TileWorld,
): Ground {
  const all = tiles.map((placed): FitTile => {
    const { x, z, height, set, tile, fill } = placed;
    const edges = edgesOf(set, tile);
    return {
      ...{ x, z, height, set, fill, ...sizeOf(placed) },
      baseHeight: find(set, tile)?.tile.baseHeight ?? height,
      sides: edges ? sidesOf(edges, wayOf(placed)) : null,
    };
  });
  const [across, down] = [squaresAlong(width), squaresAlong(height)];
  return { tiles: all, owners: squareOwners(across, down, all) };
}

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
}): TileToolState & {
  looks: SetLooks;
  /** The joins on the map that do not fit, or only nearly do. */
  joins: Join[];
} {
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
  const [picked, setPicked] = useState<string[]>([]);
  const [chosen, setChosen] = useState<ChosenTile | null>(null);
  const [way, setWay] = useState(UNTURNED);
  const hold = useRef<Hold>({ last: null, down: false });
  const [error, setError] = useState<string | null>(null);

  // The selection still names what an undo took away until the effect below has run.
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
  // The id of a tile that an undo took away is given to the next one that is added.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change to the tiles is the trigger
  useEffect(() => {
    const ids = new Set(now.current.tiles?.map(({ id }) => id));
    const { last } = hold.current;
    if (last && !ids.has(last)) hold.current.last = null;
    setPicked((was) =>
      was.every((id) => ids.has(id)) ? was : was.filter((id) => ids.has(id)),
    );
  }, [tiles]);
  const latest = useRef({ change, world, folder, library });
  latest.current = { change, world, folder, library };
  // A change after the page is gone would be saved over what the author does next.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** Whether the author has left the page or opened another project since this render. */
  const hasLeft = () => !mounted.current || latest.current.folder !== folder;
  // With no size, or the project's copies not read yet, every tile would seem to be off
  // the map, and its features and what Fill put down would be taken away.
  const locked = worldWidth <= 0 || worldHeight <= 0 || !library.ready;
  const edit = (change: (doc: MapDoc, world: TileWorld) => MapDoc) => {
    const { world, library } = latest.current;
    if (world.width <= 0 || world.height <= 0 || !library.ready) return;
    now.current = latest.current.change(change(now.current, world));
  };

  /** Changes the selected tiles, which are then there to be dropped. */
  const editSelected = (change: (doc: MapDoc, world: TileWorld) => MapDoc) => {
    hold.current.down = false;
    edit(change);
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

  // The edges of the chosen tile, for where it fits and for how Fill can lay it.
  const chosenSources = useMemo<TileSource[]>(() => {
    if (!chosen) return NO_SOURCES;
    const { own, set, tile } = chosen;
    return [{ folder: own ? folder : undefined, set, tile }];
  }, [chosen, folder]);
  const chosenEdges = useTileEdges(chosenSources);
  const edgesOfChosen =
    chosen && chosenEdges.edges.get(tileKey(chosen.set, chosen.tile.id));

  // The tiles that Fill covers the map with.
  const filling = useMemo<ChosenTile[]>(() => {
    if (!chosen) return [];
    const { own, set, tile } = chosen;
    const all = own
      ? library.all.flatMap((one) => (one.set === set ? [one.tile] : []))
      : sets?.find(({ id }) => id === set)?.set?.tiles;
    return groupOf(tile, all ?? []).map((tile) => ({ own, set, tile }));
  }, [chosen, library, sets]);

  const level = view ? hasLevelEdges(view.relief) : null;
  const waits = !!chosen && fillNeedsEdges(chosen.tile) && !chosenEdges.ready;
  const canFill = level && waits ? null : level;

  const { cut, outline: cutLine } = useTileCut({
    handle,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    mapNow: whyNot || locked ? null : cutMap,
    refresh: installed.refresh,
  });

  // What the joins are judged by. A tile that has moved has the edges it had.
  const names = useMemo(() => JSON.stringify(namesOf(tiles)), [tiles]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version says what `find` answers has changed
  const placedSources = useMemo<TileSource[]>(
    () => copiesIn(folder, JSON.parse(names), find),
    [names, folder, find, version],
  );
  const { edges } = useTileEdges(placedSources);
  const { sizeOf } = library;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version says what `find` and `sizeOf` answer has changed
  const laid = useMemo<Ground>(
    () =>
      groundOf(tiles, (set, tile) => edges.get(tileKey(set, tile)), {
        ...{ width: worldWidth, height: worldHeight, find, sizeOf },
      }),
    [tiles, edges, find, sizeOf, version, worldWidth, worldHeight],
  );
  const joins = useMemo(
    () => (tiles.length > 1 ? poorJoins(laid.owners, laid.tiles) : NO_JOINS),
    [tiles.length, laid],
  );

  // The empty square that the author has marked. One that a tile covers since, as after an
  // undo, is not empty.
  const [mark, setMark] = useState<{ column: number; row: number } | null>(
    null,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: another project or size of map is the trigger
  useEffect(() => setMark(null), [folder, worldWidth, worldHeight]);
  const opening = useMemo<Opening | null>(() => {
    if (!mark || !active) return null;
    const { owners } = laid;
    const isEmpty = (square: number) => {
      const there = tiles[owners.squares[square]];
      return !there || there.fill === true;
    };
    return isEmpty(mark.row * owners.across + mark.column)
      ? { ...mark, ...laid, isEmpty }
      : null;
  }, [mark, active, laid, tiles]);
  const markAt = ({ x, z }: MapPoint) => {
    const { across, down, squares } = laid.owners;
    if (whyNot || locked) return;
    const column = Math.min(across - 1, Math.floor(x / TILE_GRID));
    const row = Math.min(down - 1, Math.floor(z / TILE_GRID));
    const there = tiles[squares[row * across + column]];
    if (there && !there.fill) return;
    const same = opening?.column === column && opening.row === row;
    setMark(same ? null : { column, row });
  };

  // Where the chosen tile goes at the mark, as it lies now.
  const spot = useMemo<MapPoint | null>(() => {
    if (!opening || !chosen || !chosenEdges.ready) return null;
    const { set, tile } = chosen;
    const edges = chosenEdges.edges.get(tileKey(set, tile.id));
    const candidate = edges && { ...chosen, edges };
    const middle = {
      x: (opening.column + 0.5) * TILE_GRID,
      z: (opening.row + 0.5) * TILE_GRID,
    };
    return (
      (candidate && bestSpot(opening, candidate, [way])) ??
      snapTile(middle, sides(tile, way), {
        width: worldWidth,
        height: worldHeight,
      })
    );
  }, [opening, chosen, chosenEdges, way, worldWidth, worldHeight]);

  const blend = doc.tileBlend ?? DEFAULT_BLEND;
  const marks = useMemo<GroundLines[]>(() => {
    if (!active) return [];
    const of = (fit: Join["fit"]) =>
      joins.flatMap((join) => join.sides.filter((side) => side.fit === fit));
    const marked = opening ? round(opening) : [];
    // Where a tile that is placed on the marked square gets its copies.
    const folds = copiesTiles(symmetry)
      ? copyFolds(symmetry, worldWidth, worldHeight)
      : [];
    const isOff = (at: MapPoint) =>
      isLeftOut(at, symmetry, worldWidth, worldHeight);
    const copies = folds
      .map((fold) =>
        marked.map(({ from, to }) => ({ from: fold(from), to: fold(to) })),
      )
      .filter(
        (lines) =>
          !sameSquare(lines, marked) &&
          !lines.some(({ from, to }) => isOff(from) || isOff(to)),
      );
    return [
      // Blending smooths these over.
      { mark: "nearly", lines: blend === 0 ? of("nearly") : [] },
      { mark: "poor", lines: of("not") },
      { mark: "copy", lines: copies.flat() },
      { mark: "selected", lines: marked },
    ];
  }, [active, joins, blend, opening, symmetry, worldWidth, worldHeight]);

  // The copies of what is selected, which change with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version says what `sizeOf` answers has changed
  const copied = useMemo(() => {
    const sides = { width: worldWidth, height: worldHeight, sizeOf, symmetry };
    const ids = copiesOfAll(doc, selectedIds, sides);
    return tiles.filter((tile) => ids.has(tile.id));
  }, [
    doc,
    tiles,
    selectedIds,
    sizeOf,
    version,
    symmetry,
    worldWidth,
    worldHeight,
  ]);

  const outlined = useMemo<OutlinedTile[]>(() => {
    // The tiles that cannot be read are outlined under every tool.
    const wrong = faults.map(({ placed }) => ({
      ...{ x: placed.x, z: placed.z, height: placed.height },
      size: library.sizeOf(placed),
      mark: "wrong" as const,
    }));
    if (!active) return wrong;
    const bad = new Set(faults.map((fault) => fault.placed.id));
    const lined = (tile: PlacedTile, mark: "selected" | "copy") => ({
      ...{ x: tile.x, z: tile.z, height: tile.height, mark },
      size: library.sizeOf(tile),
      view: bad.has(tile.id) ? undefined : viewOf(tile),
    });
    return [
      ...wrong,
      ...copied.map((tile) => lined(tile, "copy")),
      ...selected.map((tile) => lined(tile, "selected")),
      ...cutLine,
    ];
  }, [active, faults, selected, copied, library, viewOf, cutLine]);
  const layer = useTileLayer({
    handle,
    worldWidth,
    worldHeight,
    outlined,
    marks,
    groundAt,
  });

  // The tiles drawn over the ground: those still being copied into the project, and the
  // one that follows the pointer or those being dragged, each with its copies.
  const waiting = useRef<LooseTile[]>([]);
  const moving = useRef<LooseTile[]>([]);
  const drawnBy = useRef(layer);
  drawnBy.current = layer;
  const draw = () =>
    drawnBy.current.loose([...waiting.current, ...moving.current]);
  const [busy, setBusy] = useState(false);

  // The last of the changes that wait for the disk, or null with none.
  const queue = useRef<Promise<void> | null>(null);
  // The project's copy of each installed tile placed since the sets were read, so that
  // only the first copy of a tile has to wait for the disk.
  const copies = useRef(new Map<string, { set: string; tile: string }>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: another folder, or sets read again, is the trigger
  useEffect(() => copies.current.clear(), [folder, installed.sets]);

  /** Runs `then` with the project's own copies of some tiles of one set, once the missing
   *  ones are made. It does not run when one of them cannot be. `wait` is drawn until it is
   *  done. */
  function withCopies(
    wanted: readonly ChosenTile[],
    then: (set: string, tiles: TileInfo[]) => undefined | Promise<void>,
    wait: LooseTile[] = [],
  ) {
    setError(null);
    const known = ({ own, set, tile }: ChosenTile) => {
      if (own) return { set, tile };
      const copy = copies.current.get(tileKey(set, tile.id));
      const found = copy && library.find(copy.set, copy.tile);
      return found && { set: copy.set, tile: found.tile };
    };
    const use = (all: { set: string; tile: TileInfo }[]) =>
      then(
        all[0].set,
        all.map(({ tile }) => tile),
      );
    // Nothing overtakes a tile that is waited for, because the next one can be beside it.
    const there = queue.current
      ? []
      : wanted.flatMap((one) => known(one) ?? []);
    const using = there.length === wanted.length ? use(there) : null;
    if (using === undefined) return;
    waiting.current = [...waiting.current, ...wait];
    setBusy(true);
    const run = async () => {
      try {
        if (using) return await using;
        if (hasLeft()) return;
        const all: { set: string; tile: TileInfo }[] = [];
        for (const one of wanted) {
          let copy = known(one);
          if (!copy) {
            const { set, tile } = one;
            const made = await mcCopyTile({ set, tile: tile.id, folder });
            if (hasLeft()) return;
            latest.current.library.add(made);
            copies.current.set(tileKey(set, tile.id), {
              set: made.set,
              tile: made.tile.id,
            });
            shareView({ set, tile }, { folder, ...made }, step);
            copy = made;
          }
          all.push(copy);
        }
        await use(all);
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
    const mine = queue.current ? queue.current.then(run) : run();
    queue.current = mine;
    void mine.then(() => {
      if (queue.current !== mine) return;
      queue.current = null;
      setBusy(false);
    });
  }

  /** Places a tile at the height that meets the ones beside it as they are by then. Edges
   *  that have not been read are waited for, as those of a tile placed a moment ago may not
   *  have been. One in `unreadable` has none. */
  function land(
    placing: {
      set: string;
      tile: TileInfo;
      at: MapPoint;
      way: TileWay;
      /** The tile in hand that it was placed with. */
      by: Hold;
    },
    unreadable: ReadonlySet<string> = NONE,
  ): undefined | Promise<void> {
    const { library } = latest.current;
    if (hasLeft()) return;
    const { set, tile, at, way, by } = placing;
    const placed = namesOf(now.current.tiles ?? NO_TILES);
    const sources = [
      { folder, set, tile },
      ...copiesIn(folder, placed, library.find),
    ];
    const missing = sources.filter(
      (one) =>
        !readTileEdges(one) && !unreadable.has(tileKey(one.set, one.tile.id)),
    );
    if (missing.length > 0) {
      const reading = missing.map((one) =>
        tileEdges(one).then(
          () => [],
          // The tray and the problems list say what is wrong with a tile.
          () => [tileKey(one.set, one.tile.id)],
        ),
      );
      return Promise.all(reading).then((failed) =>
        land(placing, new Set([...unreadable, ...failed.flat()])),
      );
    }
    edit((doc, world) => {
      const edgesOf = (set: string, id: string) => {
        const own = world.find(set, id);
        return own && readTileEdges({ folder, set, tile: own.tile });
      };
      const edges = readTileEdges({ folder, set, tile });
      const ground = groundOf(doc.tiles ?? NO_TILES, edgesOf, world);
      const height =
        edges && meetingHeight(ground, { set, tile, edges }, at, way);
      const placed = placeTile(doc, { ...placing, height }, world);
      by.last = placed.id;
      // It was still on its way when the author put the tile down.
      if (by.down && by === hold.current) setPicked([placed.id]);
      return placed.doc;
    });
  }

  // A tile is in hand, or tiles are selected, and never both. So the keys and the panel
  // act on the one thing that the panel names.
  function choose(next: ChosenTile | null, way = UNTURNED) {
    if (next) {
      cut.setOn(false);
      hold.current = { last: null, down: false };
      setPicked([]);
    } else if (chosen) {
      hold.current.down = true;
      const { last } = hold.current;
      setPicked(last ? [last] : []);
    }
    setChosen(next);
    setWay(way);
    setError(null);
    moving.current = [];
    draw();
  }
  /** Selects these tiles, or none, which puts down the one in hand. */
  const select = useCallback((ids: string[]) => {
    hold.current = { last: null, down: false };
    setPicked(ids);
    setChosen(null);
    moving.current = [];
    drawnBy.current.loose(waiting.current);
  }, []);

  /** The chosen tile with its north west corner at `at`, and then its copies. */
  const chosenAt = (at: Stand, key: string): LooseTile[] => {
    if (!chosen || !carried || !size || !view) return [];
    const { tile } = chosen;
    const { x, z, height } = at;
    const place = { x, z, way };
    const copies = tileCopies(place, size, world);
    return [place, ...copies].map(({ x, z, way }, n) => ({
      key: `${key} ${n}`,
      x,
      z,
      size: sides(tile, way),
      height,
      view: turnedView(carried.view, way),
      copy: n > 0,
    }));
  };

  // Where the pointer is on the map, for a tile that is turned under it.
  const pointer = useRef<MapPoint | null>(null);
  /** Where the chosen tile goes with the pointer here, or off the map. On the marked
   *  square, and until the pointer is on the map, that is where it fits. Until its edges are
   *  read it is at the stored height. */
  const goesTo = (point: MapPoint | null): Stand | null => {
    if (!chosen || !size || !active) return null;
    const marked =
      opening &&
      (!point ||
        (Math.floor(point.x / TILE_GRID) === opening.column &&
          Math.floor(point.z / TILE_GRID) === opening.row));
    const at = marked && spot ? spot : point && snapTile(point, size, world);
    if (!at) return null;
    const height = edgesOfChosen
      ? meetingHeight(laid, { ...chosen, edges: edgesOfChosen }, at, way)
      : chosen.tile.baseHeight;
    return { x: at.x, z: at.z, height };
  };
  const carry = (point: MapPoint | null) => {
    pointer.current = point;
    const at = goesTo(point);
    if (!at && moving.current.length === 0) return;
    const [last] = moving.current;
    const same =
      at &&
      last &&
      last.view === view &&
      last.x === at.x &&
      last.z === at.z &&
      last.height === at.height;
    if (same) return;
    moving.current = at ? chosenAt(at, "pointer") : [];
    draw();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a turn, another symmetry, a place for the tile once it is loaded, or another height for it is the trigger to draw it again
  useEffect(() => {
    if (!chosen || !(pointer.current || spot)) return;
    moving.current = [];
    carry(pointer.current);
  }, [way, symmetry, spot, view, laid, edgesOfChosen]);
  const turnChosen = (by: TileWay) => setWay((way) => combined(way, by));
  const turn = (by: TileWay) =>
    editSelected((doc, world) => turnTiles(doc, selectedIds, by, world));

  const place = (point: MapPoint) => {
    if (!chosen || !size || !view || whyNot || locked) return;
    const at = goesTo(point);
    if (!at) return;
    setMark(null);
    const by = hold.current;
    withCopies(
      [chosen],
      (set, [tile]) => land({ set, tile, at, way, by }),
      chosenAt(at, crypto.randomUUID()),
    );
  };

  const held = (by: MapPoint, ids: ReadonlySet<string>) =>
    clampTileMove(tiles, ids, onGrid(by), library.sizeOf, world);

  const remove = () =>
    editSelected((doc, world) => deleteTiles(doc, selectedIds, world));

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
    // A box round nothing leaves a tile in hand.
    onSelect: (ids) => {
      if (ids.length > 0 || !chosen) select(ids);
    },
    onHover: carry,
    onPlace: place,
    onMark: (at) => {
      hold.current = { last: null, down: false };
      markAt(at);
    },
    onDrag: (by, ids) => {
      const to = by && held(by, ids);
      const lifted = to ? draggedTiles(doc, ids, to, world) : [];
      moving.current = lifted.flatMap((tile) => {
        const { id, x, z, height } = tile;
        const view = viewOf(tile);
        const size = library.sizeOf(tile);
        const copy = !ids.has(id);
        return view ? { key: id, x, z, height, size, view, copy } : [];
      });
      draw();
    },
    onMove: (by, ids) =>
      editSelected((doc, world) => moveTiles(doc, ids, held(by, ids), world)),
    onDelete: remove,
    onTurn: chosen ? turnChosen : turn,
    onEscape: () => {
      if (chosen) {
        choose(null);
        return true;
      }
      // What is selected or marked since a tile was put down took no press to get, so it
      // takes none to leave.
      if (hold.current.down || (selected.length === 0 && !opening))
        return false;
      select([]);
      setMark(null);
      return true;
    },
  });

  // The height that makes the selected tile meet the one beside it.
  const toMatch = useMemo(() => {
    const [one] = selected;
    if (!active || selected.length !== 1) return null;
    const copies = new Set(
      copiesWith(doc, one.id, {
        width: worldWidth,
        height: worldHeight,
        sizeOf,
        symmetry,
      }),
    );
    const numbers = new Set(
      tiles.flatMap(({ id }, n) => (copies.has(id) ? [n] : [])),
    );
    return heightToMatch(laid, tiles.indexOf(one), numbers);
  }, [
    active,
    selected,
    doc,
    tiles,
    laid,
    sizeOf,
    symmetry,
    worldWidth,
    worldHeight,
  ]);
  const setHeight = (height: number) => {
    const [one] = selected;
    if (one)
      editSelected((doc, world) => setTileHeight(doc, one.id, height, world));
  };

  return {
    folder,
    installed,
    maker,
    cut: {
      ...cut,
      setOn: (on) => {
        // One press cannot both place a tile, or mark a square, and choose a piece.
        if (on) {
          select([]);
          setMark(null);
        }
        cut.setOn(on);
      },
    },
    inProject: library.all,
    chosen,
    choose,
    opening,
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
    sizeOf: library.sizeOf,
    move: ({ x, z }) => {
      const [one] = selected;
      if (!one) return;
      const by = { x: (x ?? one.x) - one.x, z: (z ?? one.z) - one.z };
      const to = held(by, selectedIds);
      editSelected((doc, world) => moveTiles(doc, selectedIds, to, world));
    },
    setHeight,
    canMatchHeight: toMatch !== null,
    matchHeight: () => {
      if (toMatch !== null) setHeight(toMatch);
    },
    raise: (by) =>
      editSelected((doc, world) => raiseSome(doc, selectedIds, by, world)),
    turn,
    noTurn: (by) => {
      if (selected.some((tile) => library.sizeOf(tile).guessed)) return "size";
      return turnedTiles(selected, selectedIds, by, world) ? null : "room";
    },
    wrongLight: (tile) =>
      wrongLight(find(tile.set, tile.tile)?.tile, wayOf(tile)),
    restack: (to) =>
      editSelected((doc, world) => restackTiles(doc, selectedIds, to, world)),
    remove,
    canFill,
    fillsWith: filling.length,
    fill: () => {
      const edges = edgesOfChosen ?? undefined;
      if (chosen && canFill && !whyNot && !locked)
        withCopies(filling, (set, tiles) => {
          edit((doc, world) => fillMap(doc, { set, tiles, way, edges }, world));
          return undefined;
        });
    },
    busy,
    looks,
    joins,
    blend,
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

/** The marked square, drawn a height sample in from its sides, or it would go up and down
 *  the edge of a higher tile beside it. */
function round({ column, row }: Opening): GroundLines["lines"] {
  const [west, north] = [column * TILE_GRID, row * TILE_GRID];
  const [near, far] = [8, TILE_GRID - 8];
  const corner = (x: number, z: number) => ({ x: west + x, z: north + z });
  const corners = [
    corner(near, near),
    corner(far, near),
    corner(far, far),
    corner(near, far),
  ];
  return corners.map((from, n) => ({ from, to: corners[(n + 1) % 4] }));
}

/** Whether two such squares are one, as those of a square on an axis are. */
const sameSquare = (a: GroundLines["lines"], b: GroundLines["lines"]) =>
  a.every(({ from }) =>
    b.some((other) => other.from.x === from.x && other.from.z === from.z),
  );
