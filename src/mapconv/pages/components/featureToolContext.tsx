/**
 * What the Features tool's panel needs from the Compile page beyond the map
 * document: which features are selected, the type a click places and the angle
 * it faces, the types the chosen game offers, the features the project's own
 * files place that the author could take, and the scatter brush's settings. The page owns all of it, because
 * the 3D view reads the same selection and choice.
 */

import { createContext, useContext } from "react";

import type { FeatureType } from "@/content/bindings";
import type { FeatureModelSource } from "@/lib/mapFeatures/featurePictures";
import type { MapFeature } from "../../mapDoc";
import type { ScatterSettings } from "../../scatter";

/** Whether a drag places one feature by hand or scatters many. */
export type FeatureMode = "place" | "scatter";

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
  /** The types to choose from, and whether they are still being read. */
  types: FeatureType[];
  typesLoading: boolean;
  /** The game the types come from, and where its pictures are read from. */
  gameName: string;
  source: FeatureModelSource | null;
  /** What the project's own files place, which the author can take. */
  offer: MapFeature[];
  mode: FeatureMode;
  setMode: (mode: FeatureMode) => void;
  scatter: ScatterSettings;
  setScatter: (change: Partial<ScatterSettings>) => void;
  /** Whether the brush adds nothing because a rule needs heights the page does
   *  not have. */
  scatterNeedsHeights: boolean;
}

const NONE: FeatureToolState = {
  selected: [],
  select: () => {},
  chosen: "",
  choose: () => {},
  randomAngle: false,
  setRandomAngle: () => {},
  angle: 0,
  setAngle: () => {},
  types: [],
  typesLoading: false,
  gameName: "",
  source: null,
  offer: [],
  mode: "place",
  setMode: () => {},
  scatter: DEFAULT_SCATTER,
  setScatter: () => {},
  scatterNeedsHeights: false,
};

const Context = createContext<FeatureToolState>(NONE);

export const FeatureToolProvider = Context.Provider;

export function useFeatureTool(): FeatureToolState {
  return useContext(Context);
}
