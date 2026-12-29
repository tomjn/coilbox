/**
 * A project's own copies of the terrain tiles placed in it, from `.tiles` in its folder
 * (issue #6445).
 */

import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import {
  type DamagedTile,
  mcProjectTiles,
  type TileInfo,
  type TilePart,
  type TileSet,
} from "./bindings";
import type { PlacedTile } from "./mapDoc";
import { setName, tileName } from "./ownTiles/names";
import type { OwnTile, TileSize } from "./tileEdits";
import { TILE_GRID } from "./tileGround";
import { forgetViews } from "./tilePictures";
import { sides, wayOf } from "./tileTurn";

/** What is known of a set beside its tiles. */
export type KnownSet = Pick<TileSet, "name" | "settings">;

interface Library {
  folder: string;
  /** By set and tile, as `tileKey` writes them. */
  tiles: Map<string, OwnTile & { set: string }>;
  damaged: Map<string, DamagedTile>;
  /** The sets that could be read, by id. */
  known: Map<string, KnownSet>;
  /** Why nothing of a set can be used, by its id. */
  sets: Map<string, string>;
  /** Why none could be read. */
  error: string | null;
}

export const tileKey = (set: string, tile: string) => `${set}/${tile}`;

const inProject = (set: string, pictures: Record<string, string> = {}) =>
  Object.fromEntries(
    Object.entries(pictures).map(([name, path]) => [
      name,
      `.tiles/${set}/${path}`,
    ]),
  );

/** The most pixels a tile's picture has, and so elmos, as in `check_size` in
 *  `tile_set.rs`. */
const TOO_MANY_PIXELS = 1_073_741_824;

/** The size written on a placed tile, or undefined where no tile can have it. The file
 *  can have been edited by hand, and the view draws an outline as long as this says. */
function storedSize({
  sizeX,
  sizeZ,
}: PlacedTile): [number, number] | undefined {
  if (!sizeX || !sizeZ) return undefined;
  const whole = [sizeX, sizeZ].every(
    (side) => side > 0 && side % TILE_GRID === 0,
  );
  return whole && sizeX * sizeZ < TOO_MANY_PIXELS ? [sizeX, sizeZ] : undefined;
}

async function read(folder: string): Promise<Library> {
  const out: Library = {
    folder,
    tiles: new Map(),
    damaged: new Map(),
    known: new Map(),
    sets: new Map(),
    error: null,
  };
  try {
    for (const own of (await mcProjectTiles({ folder })).sets) {
      if (!own.set) {
        out.sets.set(own.id, own.error);
        continue;
      }
      const { name, settings } = own.set;
      out.known.set(own.id, { name, settings });
      const markPictures = inProject(own.id, own.set.markPictures);
      for (const tile of own.set.tiles)
        out.tiles.set(tileKey(own.id, tile.id), {
          set: own.id,
          tile,
          markPictures,
        });
      for (const [id, damaged] of Object.entries(own.damaged))
        out.damaged.set(tileKey(own.id, id), damaged);
    }
  } catch (e) {
    out.error = errorText(e);
  }
  return out;
}

/** A tile and its set, by the names that the tray has for them. */
export interface TileNames {
  tile: string;
  set: string;
}

/** What to say of a placed tile that cannot be used because of one of its files. */
export function damagedTile(
  { tile, set }: TileNames,
  part: TilePart,
  missing = false,
): string {
  if (part === "picture")
    return missing
      ? t`The tile ${tile} from ${set} is missing its picture. Delete it or place it again.`
      : t`The picture of the tile ${tile} from ${set} is damaged. Delete it or place it again.`;
  if (part === "distribution")
    return missing
      ? t`The tile ${tile} from ${set} is missing its ground detail. Delete it or place it again.`
      : t`The ground detail of the tile ${tile} from ${set} is damaged. Delete it or place it again.`;
  return missing
    ? t`The tile ${tile} from ${set} is missing its heights. Delete it or place it again.`
    : t`The heights of the tile ${tile} from ${set} are damaged. Delete it or place it again.`;
}

/** The same for any other reason. */
export const unusableTile = ({ tile, set }: TileNames, why: string) =>
  t`The tile ${tile} from ${set} cannot be used: ${why}`;

export interface ProjectTiles {
  /** Whether the project's copies have been read. */
  ready: boolean;
  /** Whether they are still to be read, or to be read again. */
  reading: boolean;
  /** Moves when a tile is added or the copies are read again. */
  version: number;
  /** Moves when a tile with features is added, which can have brought definitions of them. */
  brought: number;
  find: (set: string, tile: string) => OwnTile | undefined;
  /** What a placed tile covers as it lies. One whose size cannot be told is a square of the
   *  grid, and says so. */
  sizeOf: (placed: PlacedTile) => TileSize;
  nameOf: (set: string, tile: string) => TileNames;
  /** The project's copy of a set, or undefined where it has none that can be read. */
  setOf: (set: string) => KnownSet | undefined;
  /** What is wrong with a placed tile that cannot be used, or null. */
  faultOf: (placed: PlacedTile) => string | null;
  /** Every tile that can be used. */
  all: { set: string; tile: TileInfo }[];
  /** Take in a tile that was copied into the project. */
  add: (copied: {
    set: string;
    tile: TileInfo;
    markPictures: Record<string, string>;
  }) => void;
}

/** Reads the copies in `folder`, again when `revision` changes. */
export function useProjectTiles(
  folder: string,
  revision: string,
): ProjectTiles {
  const library = useRef<Library | null>(null);
  const [version, setVersion] = useState(0);
  const [brought, setBrought] = useState(0);
  const now = `${folder}|${revision}`;
  const [done, setDone] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the trigger to read again
  useEffect(() => {
    if (library.current?.folder !== folder) library.current = null;
    setVersion((v) => v + 1);
    if (!folder) return;
    let live = true;
    void read(folder).then((found) => {
      if (!live) return;
      forgetViews(folder);
      library.current = found;
      setVersion((v) => v + 1);
      setDone(now);
    });
    return () => {
      live = false;
    };
  }, [folder, revision]);

  const reading = folder !== "" && done !== now;

  // The pictures are large, and the next project has no use for them.
  useEffect(() => {
    if (folder) return () => forgetViews(folder);
  }, [folder]);

  // They read the ref, so a tile that has just been copied is found at once.
  const find = useCallback(
    (set: string, tile: string) =>
      library.current?.tiles.get(tileKey(set, tile)),
    [],
  );
  const sizeOf = useCallback((placed: PlacedTile): TileSize => {
    const key = tileKey(placed.set, placed.tile);
    const own = library.current?.tiles.get(key)?.tile;
    if (own) return sides(own, wayOf(placed));
    const size = library.current?.damaged.get(key)?.size ?? storedSize(placed);
    if (!size) return { sizeX: TILE_GRID, sizeZ: TILE_GRID, guessed: true };
    return sides({ sizeX: size[0], sizeZ: size[1] }, wayOf(placed));
  }, []);
  const nameOf = useCallback((set: string, tile: string): TileNames => {
    const now = library.current;
    const key = tileKey(set, tile);
    return {
      tile: tileName(
        set,
        now?.tiles.get(key)?.tile.name ?? now?.damaged.get(key)?.name ?? tile,
      ),
      set: setName(set, now?.known.get(set)?.name),
    };
  }, []);
  const setOf = useCallback(
    (set: string) => library.current?.known.get(set),
    [],
  );
  const faultOf = useCallback(
    (placed: PlacedTile) => {
      const now = library.current;
      const key = tileKey(placed.set, placed.tile);
      if (!now || now.tiles.has(key)) return null;
      const names = nameOf(placed.set, placed.tile);
      const damaged = now.damaged.get(key);
      if (damaged?.part)
        return damagedTile(names, damaged.part, damaged.missing);
      const why = now.error ?? damaged?.why ?? now.sets.get(placed.set);
      if (why) return unusableTile(names, why);
      const { tile, set } = names;
      return t`The project has no copy of the tile ${tile} from ${set}. Delete it or place it again.`;
    },
    [nameOf],
  );
  const add = useCallback<ProjectTiles["add"]>(
    ({ set, tile, markPictures }) => {
      const now = library.current;
      if (!now) return;
      const key = tileKey(set, tile.id);
      now.damaged.delete(key);
      now.tiles.set(key, {
        set,
        tile,
        markPictures: inProject(set, markPictures),
      });
      setVersion((v) => v + 1);
      if (tile.features.length > 0) setBrought((v) => v + 1);
    },
    [],
  );
  return useMemo(() => {
    const now = library.current;
    const own = [...(now?.tiles.values() ?? [])];
    return {
      ready: now !== null,
      reading,
      version,
      brought,
      find,
      sizeOf,
      nameOf,
      setOf,
      faultOf,
      add,
      all: own.map(({ set, tile }) => ({ set, tile })),
    };
  }, [reading, version, brought, find, sizeOf, nameOf, setOf, faultOf, add]);
}
