/**
 * The ground of a map with its terrain tiles, for the 3D view and for what measures the
 * map before it is compiled (issue #6445).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import { mcWriteTileHeights, type Squares } from "./bindings";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import type { Landform, MapPatch, PlacedTile } from "./mapDoc";
import type { Heights } from "./playability";
import type { JoinFloor } from "./seaFloor";
import type { BlendWidth } from "./tileBlend";
import {
  type SquareOwners,
  squareOwners,
  TILE_GRID,
  type TileArea,
} from "./tileGround";
import { type LaidTile, squaresAlong, TileHeights } from "./tileHeights";
import {
  squarePixels,
  stepFor,
  TileDamaged,
  type TileImage,
  type TileView,
  tileView,
  turnedView,
} from "./tilePictures";
import { sides, wayOf } from "./tileTurn";
import {
  damagedTile,
  type ProjectTiles,
  tileKey,
  unusableTile,
} from "./useProjectTiles";

/** What the view paints on its ground. */
export interface GroundArt {
  owners: SquareOwners;
  /** How far joins are blended, in elmos. */
  blend: BlendWidth;
  /** The tiles the owners number, each with its picture, how far above the water its base
   *  stands and how far it did in its set. */
  tiles: (TileArea & {
    image: TileImage;
    height: number;
    baseHeight: number;
    /** Whether a sea is painted on its ground. */
    hasSea: boolean;
  })[];
  /** The bare floor that Compile paints, or null where it paints none. */
  floor: JoinFloor | null;
}

/** A placed tile that is not on the ground, and what to say about it. */
export interface TileFault {
  placed: PlacedTile;
  why: string;
}

const NONE: PlacedTile[] = [];

export function useTileGround({
  folder,
  tiles = NONE,
  library,
  blend,
  author,
  worldWidth,
  worldHeight,
  seaColour = null,
}: {
  folder: string;
  tiles?: PlacedTile[];
  library: ProjectTiles;
  blend: BlendWidth;
  /** The colour that the sea floor is painted in, or null where it is not. */
  seaColour?: JoinFloor["colour"] | null;
  /** The author's own ground, on the range the form has now. */
  author: Heights | null;
  worldWidth: number;
  worldHeight: number;
}): {
  /** The heights with the tiles. Null with no tiles, or no author's heights. */
  heights: Heights | null;
  /** The same once they have sat still. */
  settled: Heights | null;
  art: GroundArt | null;
  faults: TileFault[];
  /** Whether a tile is still being loaded, and so is not on the ground. */
  reading: boolean;
  /** The elmos to a pixel that a tile is loaded with for this map. */
  step: number;
  /** The view of a placed tile as it lies, once it is loaded. */
  viewOf: (placed: PlacedTile) => TileView | undefined;
} {
  const across = squaresAlong(worldWidth);
  const down = squaresAlong(worldHeight);
  const step = stepFor(TILE_GRID, squarePixels(across, down));

  // What is loaded, and what would not. Emptied when the copies are read again.
  const [views, setViews] = useState<{
    of: string;
    loaded: ReadonlyMap<string, TileView | string>;
  }>({ of: "", loaded: new Map() });
  const of = `${folder}|${step}`;
  const loaded = views.of === of ? views.loaded : null;
  const { version, find, nameOf, faultOf, ready } = library;
  /** What the last ones were loaded for. */
  const [seen, setSeen] = useState<{
    of: string;
    tiles: PlacedTile[];
    version: number;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version says what `find` answers has changed
  useEffect(() => {
    if (!ready || across === 0) return;
    let live = true;
    const keys = new Set(tiles.map((one) => tileKey(one.set, one.tile)));
    void Promise.all(
      [...keys].map(
        async (key): Promise<[string, TileView | string] | null> => {
          const [set, id] = key.split("/");
          const own = find(set, id);
          if (!own) return null;
          try {
            return [key, await tileView({ folder, set, tile: own.tile }, step)];
          } catch (e) {
            const names = nameOf(set, id);
            return [
              key,
              e instanceof TileDamaged
                ? damagedTile(names, e.part)
                : unusableTile(names, errorText(e)),
            ];
          }
        },
      ),
    ).then((found) => {
      if (!live) return;
      const next = new Map(found.filter((one) => one !== null));
      setViews((last) =>
        last.of === of &&
        last.loaded.size === next.size &&
        [...next].every(([key, view]) => last.loaded.get(key) === view)
          ? last
          : { of, loaded: next },
      );
      setSeen({ of, tiles, version });
    });
    return () => {
      live = false;
    };
  }, [folder, tiles, ready, version, find, nameOf, step, across, of]);

  const laid = useMemo(() => {
    const out: (LaidTile & GroundArt["tiles"][number])[] = [];
    for (const placed of tiles) {
      const { set, tile, x, z, height } = placed;
      const own = find(set, tile);
      const view = loaded?.get(tileKey(set, tile));
      if (!own || !view || typeof view === "string") continue;
      const { baseHeight, sea } = own.tile;
      out.push({
        ...{ x, z, height, baseHeight },
        ...sides(own.tile, wayOf(placed)),
        ...turnedView(view, wayOf(placed)),
        hasSea: sea !== undefined,
        sea: sea === undefined ? undefined : height - baseHeight,
      });
    }
    return out;
  }, [tiles, find, loaded]);

  const engine = useRef<{
    author: Heights;
    blend: BlendWidth;
    heights: TileHeights;
  } | null>(null);
  const heights = useMemo(() => {
    if (!author || tiles.length === 0) {
      engine.current = null;
      return null;
    }
    if (engine.current?.author !== author || engine.current.blend !== blend)
      engine.current = {
        author,
        blend,
        heights: new TileHeights(author, blend, engine.current?.heights),
      };
    return engine.current.heights.update(laid);
  }, [author, blend, laid, tiles.length]);

  const [settled, setSettled] = useState<Heights | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(heights), HEIGHTS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [heights]);

  const joinFloor = useMemo(
    () => (seaColour && heights ? { colour: seaColour, heights } : null),
    [seaColour, heights],
  );
  const any = tiles.length > 0 && across > 0;
  const art = useMemo(
    () =>
      any
        ? {
            owners: squareOwners(across, down, laid),
            tiles: laid,
            blend,
            floor: joinFloor,
          }
        : null,
    [any, across, down, laid, blend, joinFloor],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the version says what `faultOf` answers has changed
  const faults = useMemo(
    () =>
      tiles.flatMap((placed) => {
        const view = loaded?.get(tileKey(placed.set, placed.tile));
        const why = faultOf(placed) ?? (typeof view === "string" ? view : null);
        return why === null ? [] : [{ placed, why }];
      }),
    [tiles, faultOf, loaded, version],
  );
  const viewOf = useCallback(
    (placed: PlacedTile) => {
      const view = loaded?.get(tileKey(placed.set, placed.tile));
      return !view || typeof view === "string"
        ? undefined
        : turnedView(view, wayOf(placed));
    },
    [loaded],
  );
  return {
    heights,
    settled: tiles.length > 0 ? settled : null,
    art,
    faults,
    reading:
      any &&
      (library.reading ||
        seen?.of !== of ||
        seen.tiles !== tiles ||
        seen.version !== version),
    step,
    viewOf,
  };
}

/**
 * Keeps `coilbox-tiles-view.png` as the heights with all that is laid on the ground, for what
 * reads them from a file. Written once the ground has sat still.
 */
export function useTileHeightFile({
  folder,
  tiles = NONE,
  patches,
  strokes,
  landforms,
  blend,
  heightmap,
  level,
  revision,
  worldWidth,
  worldHeight,
  minHeight,
  maxHeight,
  noclamp,
  settled,
}: {
  folder: string;
  tiles?: PlacedTile[];
  /** The patches, where any has heights. */
  patches?: MapPatch[];
  /** What was sculpted, where anything was. */
  strokes?: Squares;
  /** The ramps and paths, where there are any. */
  landforms?: Landform[];
  blend: BlendWidth;
  /** The author's own, or the one converted from it. */
  heightmap: string | undefined;
  /** Whether the map has none, and so is level. */
  level?: boolean;
  revision: string;
  worldWidth: number;
  worldHeight: number;
  minHeight: number;
  maxHeight: number;
  noclamp: boolean;
  /** The heights the file is to hold, or null while there are none. */
  settled: Heights | null;
}): {
  folder: string;
  path: string;
  revision: string;
  minHeight: number;
  maxHeight: number;
  /** The tiles and the blending that the file was written with. */
  tiles: PlacedTile[];
  blend: BlendWidth;
} | null {
  const [file, setFile] = useState<{
    folder: string;
    path: string;
    revision: string;
    minHeight: number;
    maxHeight: number;
    tiles: PlacedTile[];
    blend: BlendWidth;
  } | null>(null);
  const now = {
    ...{ tiles, patches, strokes, landforms, blend },
    ...{ minHeight, maxHeight, noclamp },
  };
  const latest = useRef(now);
  latest.current = now;
  const written = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the settled heights say that what they are made from has changed
  useEffect(() => {
    if (!settled || !(heightmap || level) || !folder) return;
    const { tiles, patches, strokes, landforms, blend, ...own } =
      latest.current;
    let live = true;
    mcWriteTileHeights({
      tiles: {
        folder,
        tiles,
        blend,
        ...((patches || strokes || landforms) && {
          patches: {
            folder,
            patches: patches ?? [],
            ...(strokes && { strokes: { heights: strokes } }),
            ...(landforms && { landforms }),
          },
        }),
      },
      ...(heightmap && { heightmap }),
      width: worldWidth,
      height: worldHeight,
      ...own,
    })
      .then((made) => {
        if (!live) return;
        written.current += 1;
        const revision = String(written.current);
        setFile({ folder, ...made, revision, tiles, blend });
      })
      // The problems list names a tile that cannot be read, and Compile says the rest.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [settled, folder, heightmap, level, revision, worldWidth, worldHeight]);
  const any = tiles.length > 0 || !!(patches || strokes || landforms);
  return any && file?.folder === folder ? file : null;
}
