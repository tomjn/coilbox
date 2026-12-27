/**
 * What the Points tool's panel needs from the Compile page beyond the map
 * document: which overlay and point are selected, whether a new overlay is being
 * named, the value of the next point, and the overlay files already in the map's
 * folder. `usePointToolState` owns all of it, because the 3D view reads the same
 * state.
 */

import { createContext, useContext } from "react";

import type { FeatureModelSource } from "@/lib/mapFeatures/featurePictures";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import type { OverlayFile } from "../../bindings";
import type { PointOverlay } from "../../mapDoc";
import type { FileRecord } from "../../overlayRecords";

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

/** The state, with what the picker of a kind's feature needs from the page. */
export interface PointToolContext extends PointToolState {
  /** The types that can be picked, which `useCompileFeatures` reads. */
  types: readonly PickerFeature[];
  typesLoading: boolean;
  /** Where the pictures in the picker are read from. */
  source: FeatureModelSource | null;
  /** The game the types come from. */
  gameName: string;
  /** The project's folder, which holds the pictures of the kinds. */
  folder: string;
  /** The folder the map compiles into, which `files` were read from. */
  outDir: string;
  /** What is known of the files there. */
  records: FileRecord[];
  /** Write this overlay over `file`, which has its key. Only for a yes that was
   *  just given to that file as it is here. */
  replaceFile: (overlay: PointOverlay, file: OverlayFile) => Promise<void>;
  /** Call when an overlay takes the key of `file`. With `fileId`, that overlay took
   *  its points in. Without, the author agreed to have it replaced at a later write. */
  noteFile: (file: OverlayFile, fileId?: string) => void;
  /** Whether nothing may be written into the folder now. */
  writeBusy: boolean;
  /** Why the last write of the overlays failed. */
  writeError: string | null;
}

const NONE: PointToolContext = {
  types: [],
  typesLoading: false,
  source: null,
  gameName: "",
  folder: "",
  outDir: "",
  records: [],
  replaceFile: async () => {},
  noteFile: () => {},
  writeBusy: false,
  writeError: null,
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

const Context = createContext<PointToolContext>(NONE);

export const PointToolProvider = Context.Provider;

export function usePointTool(): PointToolContext {
  return useContext(Context);
}
