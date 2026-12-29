/**
 * What the Ramp tool's panel needs from the Compile page beyond the map document (issue
 * #7356). The page owns it, because the 3D view reads the same selection.
 */

import { createContext, useContext } from "react";
import type { RampChange } from "../../landformEdits";
import { type LandformMaterialsState, NO_MATERIALS } from "./LandformMaterials";

export interface RampToolState {
  /** The id of the selected ramp or path, which the document may no longer have. */
  selected: string | null;
  /** Drop the selection. */
  drop: () => void;
  /** Select one and turn the camera to it. */
  pick: (id: string) => void;
  /** Why no ramp can be made now. */
  whyNot: string | null;
  /** The end of the map's range that the selected ramp goes past, where the ground stops. */
  past: "min" | "max" | null;
  /** Change the selected ramp. */
  edit: (change: RampChange) => void;
  /** What the selected one is made of. */
  materials: LandformMaterialsState;
  /** Whether there is another over this one to move it past, or under it for -1. */
  canReorder: (id: string, by: 1 | -1) => boolean;
  reorder: (id: string, by: 1 | -1) => void;
  remove: () => void;
}

const NONE: RampToolState = {
  selected: null,
  drop: () => {},
  pick: () => {},
  whyNot: null,
  past: null,
  edit: () => {},
  materials: NO_MATERIALS,
  canReorder: () => false,
  reorder: () => {},
  remove: () => {},
};

const Context = createContext<RampToolState>(NONE);

export const RampToolProvider = Context.Provider;

export const useRampTool = (): RampToolState => useContext(Context);
