/**
 * What the Sculpt tool's panel needs from the Compile page beyond the map document (issue
 * #7354). The page owns it, because the brush on the 3D view reads the same settings.
 */

import { createContext, useContext } from "react";

export interface SculptToolState {
  /** What the brush does to the ground. */
  way: "raise" | "lower";
  setWay: (way: "raise" | "lower") => void;
  /** In elmos. */
  radius: number;
  setRadius: (radius: number) => void;
  /** From 1 to 100. */
  strength: number;
  setStrength: (strength: number) => void;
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
  strength: 50,
  setStrength: () => {},
  clear: () => {},
  whyNot: null,
  error: null,
};

const Context = createContext<SculptToolState>(NONE);

export const SculptToolProvider = Context.Provider;

export const useSculptTool = (): SculptToolState => useContext(Context);
