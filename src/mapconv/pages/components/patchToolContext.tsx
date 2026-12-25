/**
 * What the Patches tool's panel needs from the Compile page beyond the map document
 * (issue #6655). The page owns it, because the 3D view reads the same selection.
 */

import { createContext, useContext } from "react";

import type { PatchChange } from "../../patchEdits";
import type { TileWay } from "../../tileTurn";
import type { PatchFault } from "../../usePatchArt";

export interface PatchToolState {
  /** The id of the selected patch, which the document may no longer have. */
  selected: string | null;
  /** Drop the selection. */
  drop: () => void;
  /** Select a patch and turn the camera to it. */
  pick: (id: string) => void;
  /** Ask for a picture and put it on the map. */
  add: () => void;
  adding: boolean;
  /** Why the last picture was not added. */
  error: string | null;
  /** Why no picture can be added now. */
  whyNot: string | null;
  /** Ask for a heightmap for the selected patch. */
  addHeights: () => void;
  /** Take its heightmap off the selected patch. */
  removeHeights: () => void;
  /** Why no heightmap can be added now. */
  noHeights: string | null;
  faults: readonly PatchFault[];
  /** The longest side that a patch can be given, in elmos. */
  largest: number;
  /** Change the selected patch. */
  edit: (change: PatchChange) => void;
  /** Turn the selected patch by quarters, or mirror it. */
  turn: (way: TileWay) => void;
  /** Whether there is a patch over this one to move it past, or under it for -1. */
  canReorder: (id: string, by: 1 | -1) => boolean;
  /** Move a patch one place up, or down for -1. */
  reorder: (id: string, by: 1 | -1) => void;
  remove: () => void;
}

const NONE: PatchToolState = {
  selected: null,
  drop: () => {},
  pick: () => {},
  add: () => {},
  adding: false,
  error: null,
  whyNot: null,
  addHeights: () => {},
  removeHeights: () => {},
  noHeights: null,
  faults: [],
  largest: 0,
  edit: () => {},
  turn: () => {},
  canReorder: () => false,
  reorder: () => {},
  remove: () => {},
};

const Context = createContext<PatchToolState>(NONE);

export const PatchToolProvider = Context.Provider;

export function usePatchTool(): PatchToolState {
  return useContext(Context);
}
