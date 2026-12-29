/**
 * What the Metal tool's panel needs from the Compile page beyond the map
 * document: which spot is selected, the amount a new spot is given, where the
 * start positions are, the spots the project could take as its own, and how to
 * turn the camera to a spot. The page owns all of it, because the 3D view reads
 * the same selection and amount.
 */

import { createContext, useContext } from "react";

import type { MapPoint, MetalSpot } from "../../mapDoc";
import type { ExtractorChoice } from "./useExtractorChoice";

export interface MetalToolState {
  /** The index in the document's `metalSpots` of the selected spot. */
  selected: number | null;
  select: (index: number | null) => void;
  /** The text of the amount a new spot is given. Empty when the field was cleared. */
  amount: string;
  setAmount: (text: string) => void;
  /** How many clicks on the ground found no amount, so the panel can ask. */
  askedForAmount: number;
  /** Where each team starts, for the distance from a spot. */
  starts: MapPoint[];
  /** The spots the metal map holds, as `findSpots` reports them. */
  measured: MetalSpot[];
  /** The spots in `mapconfig/map_metal_layout.lua`, if the project has one. */
  layout: MetalSpot[];
  /** Why the layout file could not be read. */
  layoutError: string | null;
  /** Why the layout file was not written, when the author's is in the way. */
  layoutKept: string | null;
  /** The spots of that file of the author's. */
  authorSpots: MetalSpot[];
  /** The project's folder, which holds the marks' pictures. */
  folder: string;
  /** The name of the picture a new spot is given, or null for none. */
  newMark: string | null;
  setNewMark: (name: string | null) => void;
  /** Turn the camera to the spot at this index. */
  focusOn: (index: number) => void;
  /** The extractor incomes are shown for, and the choices of it. */
  extractor: ExtractorChoice | null;
}

const NONE: MetalToolState = {
  selected: null,
  select: () => {},
  amount: "",
  setAmount: () => {},
  askedForAmount: 0,
  starts: [],
  measured: [],
  layout: [],
  layoutError: null,
  layoutKept: null,
  authorSpots: [],
  folder: "",
  newMark: null,
  setNewMark: () => {},
  focusOn: () => {},
  extractor: null,
};

const Context = createContext<MetalToolState>(NONE);

export const MetalToolProvider = Context.Provider;

export function useMetalTool(): MetalToolState {
  return useContext(Context);
}
