/**
 * What the Points tool's panel needs from the Compile page beyond the map
 * document: which overlay and point are selected, whether a new overlay is being
 * named, the value of the next point, and the overlay files already in the map's
 * folder. `usePointToolState` owns all of it, because the 3D view reads the same
 * state.
 */

import { createContext, useContext } from "react";

import type { OverlayFile } from "../../bindings";

export interface PointToolState {
  /** The index of the selected overlay. Null only when there is none. */
  overlay: number | null;
  /** Select this overlay, which drops the selected point. */
  selectOverlay: (index: number) => void;
  /** The index of the selected point in that overlay. */
  point: number | null;
  selectPoint: (index: number | null) => void;
  /** Select a point and turn the camera to it. */
  pickPoint: (index: number) => void;
  /** Whether the key of a new overlay is being typed. */
  adding: boolean;
  setAdding: (on: boolean) => void;
  /** Goes up each time the key field of a new overlay is to take the focus. */
  askedForKey: number;
  nextValue: number | undefined;
  setNextValue: (value: number | undefined) => void;
  /** Call when an overlay's key changes from `from` to `to`, or with no `from`
   *  for a new overlay, so that what is kept by key stays with its overlay. */
  carryOver: (from: string | undefined, to: string) => void;
  /** The files in the map's folder, or null while they are not known. */
  files: OverlayFile[] | null;
  /** Why they could not be read. */
  filesError: string | null;
}

const NONE: PointToolState = {
  overlay: null,
  selectOverlay: () => {},
  point: null,
  selectPoint: () => {},
  pickPoint: () => {},
  adding: false,
  setAdding: () => {},
  askedForKey: 0,
  nextValue: undefined,
  setNextValue: () => {},
  carryOver: () => {},
  files: [],
  filesError: null,
};

const Context = createContext<PointToolState>(NONE);

export const PointToolProvider = Context.Provider;

export function usePointTool(): PointToolState {
  return useContext(Context);
}
