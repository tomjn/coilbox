/**
 * What the Path tool's panel needs from the Compile page beyond the map document (issue
 * #7357). The page owns it, because the 3D view reads the same selection.
 */

import { createContext, useContext } from "react";
import type { PathChange } from "../../landformEdits";
import type { Path } from "../../mapDoc";
import { NO_MATERIALS } from "./LandformMaterials";
import type { RampToolState } from "./rampToolContext";

export interface PathToolState extends Omit<RampToolState, "edit"> {
  /** The number of the chosen point of the selected path. */
  point: number | null;
  /** Whether a click adds a point at the end of the selected path or of a new one. */
  adding: boolean;
  setAdding: (on: boolean) => void;
  /** Change the selected path. */
  edit: (change: PathChange) => void;
  /** Change the chosen point. */
  editPoint: (change: Partial<Path["points"][number]>) => void;
  /** Delete the chosen point, or with none what is selected. */
  remove: () => void;
}

const NONE: PathToolState = {
  selected: null,
  point: null,
  drop: () => {},
  pick: () => {},
  whyNot: null,
  past: null,
  adding: false,
  setAdding: () => {},
  edit: () => {},
  editPoint: () => {},
  materials: NO_MATERIALS,
  canReorder: () => false,
  reorder: () => {},
  remove: () => {},
};

const Context = createContext<PathToolState>(NONE);

export const PathToolProvider = Context.Provider;

export const usePathTool = (): PathToolState => useContext(Context);
