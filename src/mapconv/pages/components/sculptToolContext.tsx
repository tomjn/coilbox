/**
 * What the Sculpt tool's panel needs from the Compile page beyond the map document (issue
 * #7354). The page owns it, because the brush on the 3D view reads the same settings.
 */

import { createContext, useContext } from "react";

import type { Landform } from "../../mapDoc";
import type { SculptWay } from "./useSculptBrush";

export interface SculptToolState {
  /** What the brush does to the ground. */
  way: SculptWay;
  setWay: (way: SculptWay) => void;
  /** In elmos. */
  radius: number;
  setRadius: (radius: number) => void;
  /** From 1 to 100. */
  strength: number;
  setStrength: (strength: number) => void;
  /** The height that Level goes to, or null while none is set. */
  levelHeight: number | null;
  setLevelHeight: (height: number | null) => void;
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

const NONE: SculptToolState = {
  way: "raise",
  setWay: () => {},
  radius: 128,
  setRadius: () => {},
  strength: 30,
  setStrength: () => {},
  levelHeight: null,
  setLevelHeight: () => {},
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
