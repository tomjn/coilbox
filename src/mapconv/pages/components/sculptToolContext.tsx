/**
 * What the Sculpt tool's panel needs from the Compile page beyond the map document (issue
 * #7354). The page owns it, because the brush on the 3D view reads the same settings.
 */

import { createContext, useContext } from "react";

import type { ShapeChoice } from "../../brushStamps";
import { FIRST_ANGLE, FIRST_STEP } from "../../decks";
import type { Landform } from "../../mapDoc";
import type { DecksState } from "../../useDecks";
import type { MaterialsState } from "../../useMaterials";
import type { WeatherState } from "../../useWeather";
import type { SculptWay } from "./useSculptBrush";

/** Paint as well: whether it is on, and its material. */
export interface PaintAsWell {
  on: boolean;
  setOn: (on: boolean) => void;
  /** The id of the material, which the Paint tool has too. */
  material: string;
  setMaterial: (id: string) => void;
  /** The ids that can be chosen, or null for all. */
  only: readonly string[] | null;
  pictures: MaterialsState["pictures"];
}

export interface SculptToolState {
  /** What the brush does to the ground. */
  way: SculptWay;
  setWay: (way: SculptWay) => void;
  shape: ShapeChoice;
  /** Whether Deck is among the shapes. */
  hasDeck: boolean;
  setShape: (shape: ShapeChoice) => void;
  /** In elmos. */
  radius: number;
  setRadius: (radius: number) => void;
  /** From 1 to 100. */
  strength: number;
  setStrength: (strength: number) => void;
  /** The material that a stroke lays down as well. */
  paint: PaintAsWell;
  /** The height that Level goes to, or null while none is set. */
  levelHeight: number | null;
  setLevelHeight: (height: number | null) => void;
  /** Weather the whole map. */
  weather: Pick<
    WeatherState,
    | "busy"
    | "error"
    | "isHeld"
    | "asked"
    | "preview"
    | "show"
    | "keep"
    | "cancel"
  > & {
    /** From 1 to 100. */
    strength: number;
    setStrength: (strength: number) => void;
  };
  /** Turn the whole map into decks. */
  decks: DecksState;
  /** Whether both are off, because another preview is on the view or is being made. */
  wholeMapOff?: boolean;
  /** The end of the range that held the last stroke back. */
  reached: "min" | "max" | null;
  /** What lies over some of the ground of the last stroke. */
  covered: Landform["kind"] | null;
  /** The map has no heightmap. */
  flat: boolean;
  /** Take away all that was sculpted. */
  clear: () => void;
  /** Why the ground cannot be sculpted now. */
  whyNot: string | null;
  /** Why the last stroke was not kept. */
  error: string | null;
}

/** What is kept of the brush between projects. */
export interface SavedBrush extends ShapeChoice {
  /** Whether the author has picked the shape. Absent where only its size or strength was set,
   *  and in what was saved before there was a Deck. */
  isPicked?: boolean;
  radius: number;
  strength: number;
}

export const FIRST_BRUSH: SavedBrush = {
  shape: "round",
  angle: 0,
  angleWay: "fixed",
  radius: 128,
  strength: 50,
};

const NONE: SculptToolState = {
  way: "raise",
  setWay: () => {},
  shape: FIRST_BRUSH,
  hasDeck: false,
  setShape: () => {},
  radius: FIRST_BRUSH.radius,
  setRadius: () => {},
  strength: FIRST_BRUSH.strength,
  setStrength: () => {},
  paint: {
    on: false,
    setOn: () => {},
    material: "",
    setMaterial: () => {},
    only: null,
    pictures: new Map(),
  },
  levelHeight: null,
  setLevelHeight: () => {},
  weather: {
    ...{ busy: false, error: null, isHeld: false },
    ...{ asked: false, preview: null },
    ...{ show: () => {}, keep: () => {}, cancel: () => {} },
    ...{ strength: 100, setStrength: () => {} },
  },
  decks: {
    ...{ canHave: false, isTurned: false, isHeld: false },
    ...{ step: FIRST_STEP, setStep: () => {} },
    ...{ angle: FIRST_ANGLE, setAngle: () => {} },
    ...{ addRamps: true, setAddRamps: () => {} },
    ...{ cutOff: 0, cutOffEdges: [] },
    ...{ asked: false, busy: false, error: null, preview: null },
    ...{ sloped: 0, rampsOff: 0, isDrier: false },
    ...{ show: () => {}, keep: () => {}, cancel: () => {} },
  },
  reached: null,
  covered: null,
  flat: false,
  clear: () => {},
  whyNot: null,
  error: null,
};

const Context = createContext<SculptToolState>(NONE);

export const SculptToolProvider = Context.Provider;

export const useSculptTool = (): SculptToolState => useContext(Context);
