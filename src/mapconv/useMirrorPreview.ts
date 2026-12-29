/**
 * The ground of a map's Make symmetric preview with its tiles, its patches and what was
 * sculpted, as Keep would leave them (issue #6643). Only the 3D view has it. What measures
 * the map and what is written to files go by the map as it is.
 */

import type { Texture } from "three";
import type { MapDoc, MapPatch } from "./mapDoc";
import type { Heights } from "./playability";
import type { JoinFloor } from "./seaFloor";
import { DEFAULT_BLEND } from "./tileBlend";
import { usePatchArt } from "./usePatchArt";
import { type Sculpted, usePatchHeights } from "./usePatchHeights";
import type { ProjectTiles } from "./useProjectTiles";
import { type GroundArt, useTileGround } from "./useTileGround";

const NO_PATCHES: MapPatch[] = [];

export function useMirrorPreview({
  folder,
  revision,
  doc,
  library,
  author,
  sculpted,
  worldWidth,
  worldHeight,
  seaColour,
  drawn,
}: {
  folder: string;
  /** Moves when the project's files may have changed. */
  revision: string;
  /** The document once it is mirrored, or null while there is no preview. */
  doc: MapDoc | null;
  library: ProjectTiles;
  /** The author's own ground once it is mirrored. */
  author: Heights | null;
  /** What was sculpted, once it is mirrored. */
  sculpted: Sculpted;
  worldWidth: number;
  worldHeight: number;
  /** As {@link useTileGround} has it. */
  seaColour: JoinFloor["colour"] | undefined;
  /** Called when the patches are drawn again. */
  drawn: () => void;
}): {
  /** Null where nothing but the author's own files makes the ground. */
  heights: Heights | null;
  art: GroundArt | null;
  patches: Texture | null;
} {
  const ground = useTileGround({
    folder,
    tiles: doc?.tiles,
    library,
    blend: doc?.tileBlend ?? DEFAULT_BLEND,
    author,
    worldWidth,
    worldHeight,
    seaColour,
  });
  const patches = doc?.patches ?? NO_PATCHES;
  const art = usePatchArt({
    folder,
    patches,
    revision,
    worldWidth,
    worldHeight,
    drawn,
  });
  const raised = usePatchHeights({
    folder,
    revision,
    patches,
    pictures: art.pictures,
    ground: doc?.tiles?.length ? ground.heights : author,
    sculpted,
    landforms: doc?.landforms,
  });
  return {
    heights: raised.heights ?? ground.heights,
    art: ground.art,
    patches: art.texture,
  };
}
