/** The edges of terrain tiles, by which their joins are judged (issue #6446). */

import { useEffect, useState } from "react";
import type { TileEdges } from "../../bindings";
import { type TileSource, tileEdges } from "../../tilePictures";
import { tileKey } from "../../useProjectTiles";

const NONE: ReadonlyMap<string, TileEdges> = new Map();

/**
 * The edges of `sources` by set and tile, without those that cannot be read. `ready` says
 * that they are all there. Until then they are what was read of the last list, so that the
 * joins on a map stay judged while one tile more is read.
 */
export function useTileEdges(sources: readonly TileSource[]): {
  edges: ReadonlyMap<string, TileEdges>;
  ready: boolean;
} {
  const [read, setRead] = useState({ of: sources, edges: NONE });
  useEffect(() => {
    if (sources.length === 0) return;
    let live = true;
    void Promise.all(
      sources.map(async (source): Promise<[string, TileEdges] | null> => {
        const key = tileKey(source.set, source.tile.id);
        try {
          return [key, await tileEdges(source)];
        } catch {
          // The tray and the problems list say what is wrong with a tile.
          return null;
        }
      }),
    ).then((found) => {
      if (live)
        setRead({
          of: sources,
          edges: new Map(found.filter((one) => one !== null)),
        });
    });
    return () => {
      live = false;
    };
  }, [sources]);
  if (sources.length === 0) return { edges: NONE, ready: true };
  return {
    edges: read.edges,
    ready: read.of === sources && read.edges !== NONE,
  };
}
