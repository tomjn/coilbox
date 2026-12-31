/**
 * What the Features tool's panel needs from the Compile page beyond the map
 * document: which features are selected, the type a click places and the angle
 * it faces, the types the chosen game offers, the features the project's own
 * files place that the author could take, and the scatter brush's settings. The page owns all of it, because
 * the 3D view reads the same selection and choice.
 */

import { createContext, useContext } from "react";

import type { FeatureModelSource } from "@/lib/mapFeatures/featurePictures";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import type { CustomFeature } from "../../bindings";
import type { MapFeature } from "../../mapDoc";
import type { ScatterSettings } from "../../scatter";
import {
  type Channel,
  DEFAULT_CHANNELS,
  type ImageChannel,
  type ImageChannels,
} from "../../scatterImage";
import type { FeatureImportState } from "./useFeatureImport";
import type { VentMarkState } from "./useVentMark";

/** Whether the author places features by hand, scatters them with the brush,
 *  or scatters them from an image. */
export type FeatureMode = "place" | "scatter" | "image";

/** What the Scatter mode starts with. */
export const DEFAULT_SCATTER: ScatterSettings = {
  types: [],
  radius: 256,
  spacing: 64,
  maxSlope: null,
  keepDry: true,
  metalDistance: 0,
  startDistance: 0,
};

/** What "From image" holds (issue #6085). */
export interface ImageScatterState {
  /** The picked image's path, or "" for none. */
  path: string;
  setPath: (path: string) => void;
  channels: ImageChannels;
  setChannel: (channel: Channel, change: Partial<ImageChannel>) => void;
  vents: boolean;
  setVents: (on: boolean) => void;
  /** Whether the image has pixels that would mark vents. */
  canMarkVents: boolean;
  reading: boolean;
  error: string | null;
  /** The features Apply would add. */
  placed: MapFeature[];
  apply: () => void;
}

export interface FeatureToolState {
  /** The indices in the document's `features` of the selected features. */
  selected: number[];
  select: (indices: number[]) => void;
  /** The type a click on the ground places, or "" for none. */
  chosen: string;
  choose: (name: string) => void;
  /** Give each new feature an angle of its own, drawn at random. */
  randomAngle: boolean;
  setRandomAngle: (on: boolean) => void;
  /** The angle in degrees the next feature faces, with the switch off. */
  angle: number;
  setAngle: (degrees: number) => void;
  /** The name of the picture a new vent is given, or null for none. */
  newMark: string | null;
  setNewMark: (name: string | null) => void;
  /** The types to choose from, and whether they are still being read. */
  types: PickerFeature[];
  typesLoading: boolean;
  /** The game the types come from, and where its pictures are read from. */
  gameName: string;
  source: FeatureModelSource | null;
  /** What the project's own files place, which the author can take. */
  offer: MapFeature[];
  /** How many a list of the author's own places, which the offer leaves out. */
  authorsOwn: number;
  /** Protects the ground under the selected features and their copies. */
  protect: () => void;
  /** Whether that is being done, or cannot be yet. */
  protectBusy: boolean;
  /** Why it has no use to do that. */
  whyNotProtect: string | null;
  /** What was not protected the last time, and why. */
  protectError: string | null;
  mode: FeatureMode;
  setMode: (mode: FeatureMode) => void;
  scatter: ScatterSettings;
  setScatter: (change: Partial<ScatterSettings>) => void;
  /** Whether the brush adds nothing because a rule needs heights the page does
   *  not have. */
  scatterNeedsHeights: boolean;
  image: ImageScatterState;
  /** Reading another tool's files (issue #6086). */
  importer: FeatureImportState;
  /** The map's own features, for "Add your own" and Edit (issue #6088). */
  custom: {
    folder: string;
    features: CustomFeature[];
    errors: string[];
    gameNames: string[];
    filesChanged: () => void;
  };
  /** The picked vent mark, as read for the 3D view (issue #6087). */
  ventMark: VentMarkState;
}

const NONE: FeatureToolState = {
  custom: {
    folder: "",
    features: [],
    errors: [],
    gameNames: [],
    filesChanged: () => {},
  },
  ventMark: { picture: null, error: null },
  selected: [],
  select: () => {},
  chosen: "",
  choose: () => {},
  randomAngle: false,
  setRandomAngle: () => {},
  angle: 0,
  setAngle: () => {},
  newMark: null,
  setNewMark: () => {},
  types: [],
  typesLoading: false,
  gameName: "",
  source: null,
  offer: [],
  authorsOwn: 0,
  protect: () => {},
  protectBusy: false,
  whyNotProtect: null,
  protectError: null,
  mode: "place",
  setMode: () => {},
  scatter: DEFAULT_SCATTER,
  setScatter: () => {},
  scatterNeedsHeights: false,
  image: {
    path: "",
    setPath: () => {},
    channels: DEFAULT_CHANNELS,
    setChannel: () => {},
    vents: false,
    setVents: () => {},
    canMarkVents: false,
    reading: false,
    error: null,
    placed: [],
    apply: () => {},
  },
  importer: {
    source: "featureMap",
    setSource: () => {},
    path: "",
    setPath: () => {},
    listPath: "",
    setListPath: () => {},
    ready: false,
    busy: false,
    error: null,
    report: null,
    run: () => {},
    saveGrass: () => {},
  },
};

const Context = createContext<FeatureToolState>(NONE);

export const FeatureToolProvider = Context.Provider;

export function useFeatureTool(): FeatureToolState {
  return useContext(Context);
}
